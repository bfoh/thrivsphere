import { and, eq, inArray, isNull } from "drizzle-orm";
import { aiRequests, aiTasks } from "@/db/schema";
import { ForbiddenError, can, type Actor } from "@/lib/authz";
import type { Db } from "./context";
import { cancelApproved } from "./media/posting";
import { STOP_ASKED } from "./requests";
import { OPEN_STATES, isFinished } from "./rules";
import { readSettings, saveSettings } from "./settings";

/**
 * The staff's stop switch. While it is on, nothing starts, every tool call is refused, and every
 * task that is looked at is ended. Nothing is deleted.
 *
 * And stopping one task, which leaves everything else as it is.
 */

type Deps = {
  db: Db;
  now: () => Date;
  /** Looks at one task, which ends it now that the switch is on. */
  advance: (taskId: string) => Promise<unknown>;
};

export const STOP_REASON_MAX = 500;

/** Stop every AI employee now. Never waits for a reason. Returns how many tasks were in progress. */
export async function stopAll(deps: Deps, actor: Actor): Promise<{ interrupted: number }> {
  if (!can(actor, "aiteam:stop")) throw new ForbiddenError();
  // The switch goes on first: from this moment nothing new can start, whatever happens below.
  // Pressed again while it is on, it keeps who stopped it first.
  if (!(await readSettings(deps.db)).stoppedAt) await saveSettings(deps.db, { stoppedAt: deps.now(), stoppedBy: actor.userId, stopReason: null }, deps.now());
  // Approved videos that have not gone out are withdrawn. A fault here must not keep the tasks below running;
  // the scheduled job withdraws them too, and nothing is sent while the switch is on.
  await cancelApproved(deps.db, deps.now()).catch((err) => console.error("[ai-team] could not withdraw approved posts", { err }));

  const open = await deps.db.select({ id: aiTasks.id }).from(aiTasks).where(inArray(aiTasks.state, OPEN_STATES));
  // Each task has its own lease, so they are ended together: a person is waiting on this.
  // A task another call is working on stops itself at its next step; the scheduled job catches the rest.
  await Promise.all(open.map((task) => deps.advance(task.id).catch((err) => console.error("[ai-team] could not stop a task", { taskId: task.id, err }))));
  return { interrupted: open.length };
}

/** Say why, after the fact. */
export async function saveStopReason(deps: Pick<Deps, "db" | "now">, actor: Actor, reason: string): Promise<void> {
  if (!can(actor, "aiteam:stop")) throw new ForbiddenError();
  if (!(await readSettings(deps.db)).stoppedAt) return;
  await saveSettings(deps.db, { stopReason: reason.trim().slice(0, STOP_REASON_MAX) || null }, deps.now());
}

/** Let AI employees take tasks again. Tasks that were stopped stay stopped, and posts that were withdrawn stay withdrawn. */
export async function startAgain(deps: Pick<Deps, "db" | "now">, actor: Actor): Promise<void> {
  if (!can(actor, "aiteam:manage")) throw new ForbiddenError();
  // Before the switch goes off, so that no post approved before the stop can go out after it.
  await cancelApproved(deps.db, deps.now());
  await saveSettings(deps.db, { stoppedAt: null, stoppedBy: null, stopReason: null }, deps.now());
}

export type StoppedOne = { ok: true; ended: boolean } | { ok: false; message: string };

/**
 * A word to stop one task that has not reached it is withdrawn. Called when the task has ended
 * some other way: because everything was stopped, because it finished, because a question went
 * unanswered. What stopped a task is then always what its record says.
 */
export const withdrawLateStop = (db: Db, taskId: string, at: Date) =>
  db
    .update(aiRequests)
    .set({ state: "cancelled", deliveredAt: at })
    .where(and(eq(aiRequests.taskId, taskId), eq(aiRequests.trigger, STOP_ASKED), eq(aiRequests.state, "answered"), isNull(aiRequests.deliveredAt)));

/**
 * Stop one task. Open to anyone who may stop them all, and never waits for a reason.
 *
 * The person's word is stored first, the way every answer to a task is: answered, and not yet
 * delivered. Then the task is looked at. If nothing else is working on it, it ends here. If
 * another call is working on it at this moment, that call finds the word at its next step and
 * ends the task itself, so `ended` is false and the task stops within moments.
 *
 * Other tasks carry on, the AI employee stays switched on, and nothing is deleted. What the task
 * had spent still counts.
 */
export async function stopTask(deps: Deps, actor: Actor, taskId: string): Promise<StoppedOne> {
  if (!can(actor, "aiteam:stop")) throw new ForbiddenError();
  const state = async () => (await deps.db.select({ employeeId: aiTasks.employeeId, state: aiTasks.state }).from(aiTasks).where(eq(aiTasks.id, taskId)).limit(1))[0];
  const task = await state();
  if (!task) return { ok: false, message: "That task could not be found." };
  if (isFinished(task.state)) return { ok: false, message: "That task has already ended." };

  // Pressed twice, or by two people: one word is enough.
  const [onItsWay] = await deps.db
    .select({ id: aiRequests.id })
    .from(aiRequests)
    .where(and(eq(aiRequests.taskId, taskId), eq(aiRequests.trigger, STOP_ASKED), eq(aiRequests.state, "answered"), isNull(aiRequests.deliveredAt)))
    .limit(1);
  if (!onItsWay) {
    const now = deps.now();
    await deps.db.insert(aiRequests).values({
      taskId,
      employeeId: task.employeeId,
      kind: "blocked",
      raisedBy: "system",
      trigger: STOP_ASKED,
      ask: "A person stopped this task.",
      options: [{ label: "Stop the task", means: "stop" }],
      recommended: 0,
      ifNoAnswer: "stop_task",
      answerBy: now,
      state: "answered",
      answer: { choice: 0 },
      answeredBy: actor.userId,
      answeredAt: now,
      createdAt: now,
    });
  }
  // The word is stored, so the task stops even if this look at it fails: the scheduled job looks again.
  await deps.advance(taskId).catch((err) => console.error("[ai-team] could not stop a task", { taskId, err }));
  const after = await state();
  const ended = !after || isFinished(after.state);
  // The task may have ended some other way in the moment between the check above and the word being stored.
  // A word that reached the task is marked as delivered and is left alone here; one that did not is withdrawn.
  if (ended) await withdrawLateStop(deps.db, taskId, deps.now());
  return { ok: true, ended };
}
