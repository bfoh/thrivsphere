import { inArray } from "drizzle-orm";
import { aiTasks } from "@/db/schema";
import { ForbiddenError, can, type Actor } from "@/lib/authz";
import type { Db } from "./context";
import { OPEN_STATES } from "./rules";
import { readSettings, saveSettings } from "./settings";

/**
 * The staff's stop switch. While it is on, nothing starts, every tool call is refused, and every
 * task that is looked at is ended. Nothing is deleted.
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

/** Let AI employees take tasks again. Tasks that were stopped stay stopped. */
export async function startAgain(deps: Pick<Deps, "db" | "now">, actor: Actor): Promise<void> {
  if (!can(actor, "aiteam:manage")) throw new ForbiddenError();
  await saveSettings(deps.db, { stoppedAt: null, stoppedBy: null, stopReason: null }, deps.now());
}
