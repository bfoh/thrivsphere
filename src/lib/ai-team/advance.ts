import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { aiEmployeeVersions, aiEmployees, aiMediaPosts, aiRequests, aiTaskContent, aiTaskSteps, aiTasks } from "@/db/schema";
import { briefForModel } from "./brief";
import { settleVideo } from "./media/posts";
import { computerOf, filesForTask, guideNames, releaseTaskFiles, studioAssets } from "./media/studio";
import { RESEARCH, TASK_LIMITS, TIMING, VIDEO } from "./config";
import type { AiTeamCtx, Employee, Task, Version } from "./context";
import { ASK, STOP_ASKED, answerForModel, answerMeans, raiseSystemRequest, type SystemRequest } from "./requests";
import { OPEN_STATES, briefText, canMove, haltReason, isFinished, mayStart, mayUse, retention, sessionBudgetCents, type EndState, type Reason, type TaskState } from "./rules";
import { RuntimeError, type Cost, type NormalisedEvent, type SessionFile, type ToolCall, type ToolResult } from "./runtime/types";
import { readSettings } from "./settings";
import { withdrawLateStop } from "./stop";
import { recordSessionCost, spendFor } from "./spend";
import { askPerson } from "./tools/ask-person";
import { finishLines, remoteTools, standingInstructions } from "./tools/registry";
import { runTool, toolSeconds } from "./tools/run";
import { submitResult } from "./tools/submit-result";
import type { ToolDef } from "./tools/types";
import { settleTestRun } from "./training/tests";
import { refusedWords } from "./words";

/**
 * Move one task forward. This is the only code that changes a task's state.
 *
 * It is called from several places that know nothing of each other: the action that gives a
 * task, the provider's webhook, a person's answer, and the scheduled job. So it is written to be
 * called at any time, any number of times, by several callers at once:
 *
 *  - One caller at a time holds a lease on the task. Anyone else returns at once.
 *  - Every step either changes nothing or records what it did before moving on, so a call that
 *    is cut short can be picked up by the next one.
 *  - A tool is never run twice. A tool call with a recorded result has that result sent again. A
 *    call that was started and never finished is left until its time limit has passed, then
 *    recorded as failed.
 *  - A session is opened before its brief is sent, so a lost answer leaves at worst an empty
 *    session that has cost nothing.
 */

export type AdvanceResult = {
  /**
   * off: the feature is switched off. missing: no such task. finished: it had already ended.
   * busy: another caller holds it. retry: the provider did not answer; it is looked at again later.
   */
  did: "off" | "missing" | "finished" | "busy" | "retry" | "advanced";
  state?: TaskState;
};

/**
 * What a step asks for next. again: the loop at once. poll: another look after the short pause,
 * because something has just happened. idle: another look after a pause that lengthens while
 * nothing does. rest: nothing more in this call.
 */
type Next = "again" | "poll" | "idle" | "rest";

class LeaseLost extends Error {}

type Loaded = { task: Task; employee: Employee; version: Version };
type RequestRow = typeof aiRequests.$inferSelect;
type Change = PgUpdateSetSource<typeof aiTasks>;

type Run = {
  ctx: AiTeamCtx;
  taskId: string;
  leaseId: string;
  /** False when called from the scheduled job, which has many tasks to get through. */
  poll: boolean;
  /** The task's state as this call last read or wrote it. */
  state: TaskState;
  /** When the route this call runs in began, by the server's own clock. */
  began: number;
};

/** Why a task ended, in the fixed words the log keeps. */
const ENDED: Record<EndState, string> = {
  done: "Finished. The result was checked.",
  not_confirmed: "Ended. The result could not be checked.",
  failed: "Did not finish.",
  declined: "The model declined the task.",
  stopped: "Stopped.",
};

// The lease is judged by the database's clock, which every instance shares.
const leaseFor = (seconds: number) => sql`now() + make_interval(secs => ${seconds})`;
const held = (run: Pick<Run, "taskId" | "leaseId">) => and(eq(aiTasks.id, run.taskId), eq(aiTasks.leaseId, run.leaseId));

export async function advanceTask(ctx: AiTeamCtx, taskId: string, options: { poll?: boolean; /** When the route making this call began, if it has done other work first. */ began?: number } = {}): Promise<AdvanceResult> {
  if (!ctx.enabled()) return { did: "off" };

  const leaseId = randomUUID();
  const [mine] = await ctx.db
    .update(aiTasks)
    .set({ leaseId, leaseUntil: leaseFor(TIMING.leaseSeconds) })
    .where(and(eq(aiTasks.id, taskId), inArray(aiTasks.state, OPEN_STATES), or(isNull(aiTasks.leaseUntil), lt(aiTasks.leaseUntil, sql`now()`))))
    .returning({ state: aiTasks.state });
  if (!mine) {
    const [task] = await ctx.db.select({ state: aiTasks.state }).from(aiTasks).where(eq(aiTasks.id, taskId)).limit(1);
    if (!task) return { did: "missing" };
    return { did: isFinished(task.state) ? "finished" : "busy", state: task.state };
  }

  const run: Run = { ctx, taskId, leaseId, poll: options.poll ?? true, state: mine.state, began: options.began ?? Date.now() };
  try {
    return { did: "advanced", state: await loop(run) };
  } catch (err) {
    if (err instanceof LeaseLost) return { did: "busy" };
    if (!(err instanceof RuntimeError)) throw err;
    console.error("[ai-team] the provider call failed", { taskId, permanent: err.permanent, what: err.message });
    if (!err.permanent) return { did: "retry" };
    // The request itself was refused, and would be again: the task cannot go on.
    const loaded = await load(run);
    if (loaded && !isFinished(loaded.task.state)) await finish(run, loaded, "failed", "provider_error");
    return { did: "advanced", state: "failed" };
  } finally {
    await ctx.db.update(aiTasks).set({ leaseId: null, leaseUntil: null, updatedAt: ctx.now() }).where(held(run));
  }
}

async function loop(run: Run): Promise<TaskState> {
  const { ctx } = run;
  const { began } = run;
  let wait: number = ctx.pace.pollMs;
  let polls = 0;

  for (let pass = 0; ; pass++) {
    // What a pass needs to know, read together. The first pass holds the lease it has just taken; later ones renew it.
    const [loaded, settings, answer] = await Promise.all([load(run), readSettings(ctx.db), nextAnswer(run), pass > 0 ? renew(run, TIMING.leaseSeconds) : null]);
    if (!loaded) throw new LeaseLost();
    const { task, employee } = loaded;
    if (isFinished(task.state)) return task.state;

    // The stop switch, and an AI employee that has been paused or switched off, end the task here.
    const halt = haltReason(settings.stoppedAt !== null, employee.status);
    if (halt) return finish(run, loaded, "stopped", halt);

    // A request nobody answered in time: its stated default applies. Deadlines are days long, so once a call is enough.
    if (pass === 0 && (await expireOverdue(run))) return finish(run, loaded, "stopped", "no_answer");

    if (answer) {
      await deliver(run, loaded, answer);
      if (isFinished(run.state)) return run.state;
      continue;
    }

    let next: Next = "rest";
    if (task.state === "queued") next = await start(run, loaded);
    else if (task.state === "working") next = await work(run, loaded);

    if (next === "rest") return run.state;
    const spent = Date.now() - began;
    if (next === "again") {
      if (spent > ctx.pace.budgetMs) return run.state;
      continue;
    }
    // The session is running. Look again shortly, for as long as this call may stay.
    if (next === "poll") wait = ctx.pace.pollMs;
    if (!run.poll || polls >= ctx.pace.maxPolls || spent + wait > ctx.pace.budgetMs) return run.state;
    polls++;
    await ctx.sleep(wait);
    wait = Math.min(wait * 2, ctx.pace.pollMaxMs);
  }
}

async function load(run: Run): Promise<Loaded | null> {
  const [row] = await run.ctx.db
    .select({ task: aiTasks, employee: aiEmployees, version: aiEmployeeVersions })
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiTasks.versionId))
    .where(eq(aiTasks.id, run.taskId))
    .limit(1);
  if (row) run.state = row.task.state;
  return row ?? null;
}

/**
 * Every write to the task goes through here, so it happens only while this call holds the lease
 * (and, when `from` is given, only while the task is still in that state). Losing the lease means
 * another caller has the task. Returns the task as it now stands.
 */
async function patch(run: Run, change: Change, from?: TaskState): Promise<Task> {
  const [row] = await run.ctx.db
    .update(aiTasks)
    .set(change)
    .where(and(held(run), from ? eq(aiTasks.state, from) : undefined))
    .returning();
  if (!row) throw new LeaseLost();
  run.state = row.state;
  return row;
}

/** Hold the task for as long as the next step may take. */
const renew = (run: Run, seconds: number) => patch(run, { leaseUntil: leaseFor(seconds) });

function move(run: Run, from: TaskState, to: TaskState, reason: Reason | null, change: Change = {}): Promise<Task> {
  if (!canMove(from, to)) throw new Error(`A task cannot go from ${from} to ${to}.`);
  return patch(run, { ...change, state: to, stateReason: reason, updatedAt: run.ctx.now() }, from);
}

async function note(run: Run, kind: string, detail: string, outcome: string | null = null) {
  await run.ctx.db.insert(aiTaskSteps).values({ taskId: run.taskId, at: run.ctx.now(), kind, outcome, detail });
}

/** What was sent or received. Short-lived: the scheduled job deletes it after `purge_after`. */
async function keep(run: Run, items: { stepId: string; kind: string; body: string }[]) {
  if (!items.length) return;
  const at = run.ctx.now();
  const purgeAfter = retention(at).contentPurgeAfter;
  await run.ctx.db.insert(aiTaskContent).values(items.map((item) => ({ taskId: run.taskId, stepId: item.stepId, kind: item.kind, body: item.body.slice(0, 100_000), purgeAfter, createdAt: at })));
}

/** A cost never goes down: a figure the provider reports late or low does not undo what was recorded. */
const costSoFar = (task: Task, latest: Cost): Cost => ({ costMicroUsd: Math.max(task.costMicroUsd, latest.costMicroUsd), activeSeconds: latest.activeSeconds });

/** Marks this task's overdue requests as expired. True when one of them says the task stops if nobody answers. */
async function expireOverdue({ ctx, taskId }: Run): Promise<boolean> {
  const overdue = await ctx.db
    .update(aiRequests)
    .set({ state: "expired" })
    .where(and(eq(aiRequests.taskId, taskId), eq(aiRequests.state, "open"), lte(aiRequests.answerBy, ctx.now())))
    .returning({ ifNoAnswer: aiRequests.ifNoAnswer });
  return overdue.some((r) => r.ifNoAnswer === "stop_task");
}

/** The oldest answer a person has given that has not been acted on yet. */
async function nextAnswer({ ctx, taskId }: Run): Promise<RequestRow | undefined> {
  const [request] = await ctx.db
    .select()
    .from(aiRequests)
    .where(and(eq(aiRequests.taskId, taskId), eq(aiRequests.state, "answered"), isNull(aiRequests.deliveredAt)))
    // A person's word to stop comes before any other answer: there is no use in carrying on first.
    .orderBy(sql`(${aiRequests.trigger} = ${STOP_ASKED}) desc`, asc(aiRequests.answeredAt))
    .limit(1);
  return request;
}

/** How long a video's task that no video points to is left alone before it is withdrawn. */
const WITHDRAW_AFTER_MS = 60_000;

/** queued: check the limits, publish the version if it is new, open the session, send the brief. */
async function start(run: Run, loaded: Loaded): Promise<Next> {
  const { ctx } = run;
  const { task, employee, version } = loaded;

  if (!task.sessionId) {
    // A video's task that no video points to was given by a call that was cut off before it could
    // link the two. It has nothing to make. It is withdrawn before anything is spent, as if it
    // had never been given, so it does not use up one of the week's tasks either. Not in its
    // first minute: the call that gave it may still be about to link it.
    if (mayUse(version, VIDEO.tool)) {
      const [video] = await ctx.db.select({ id: aiMediaPosts.id }).from(aiMediaPosts).where(eq(aiMediaPosts.videoTaskId, task.id)).limit(1);
      if (!video) {
        if (ctx.now().getTime() - task.createdAt.getTime() < WITHDRAW_AFTER_MS) return "rest";
        const [gone] = await ctx.db.delete(aiTasks).where(and(held(run), eq(aiTasks.state, "queued"), isNull(aiTasks.sessionId))).returning({ id: aiTasks.id });
        if (gone) await ctx.audit({ aiEmployeeId: employee.id, action: "update", entity: "ai_tasks", entityId: task.id, detail: "withdrew a video's task that no video pointed to, before it started" });
        return "rest";
      }
    }

    const spend = await spendFor(ctx.db, ctx.now(), task, employee);
    const allowed = mayStart({ taskBudgetCents: task.budgetCents, ...spend });
    if (!allowed.ok) return end(run, loaded, "failed", allowed.reason);

    // An AI employee that works on a computer needs the studio kit and its guides to be at the
    // provider, and a place to keep what it makes. Without them the task ends before anything is spent.
    const computer = computerOf(version.tools, ctx.tools);
    const studio = computer ? await studioAssets(ctx.db, guideNames(version.tools, ctx.tools)) : null;
    if (computer && (!studio?.ok || !ctx.media)) {
      console.error("[ai-team] the studio is not set up", { missing: studio && !studio.ok ? studio.missing : ["file storage"] });
      return end(run, loaded, "failed", "studio_not_ready");
    }

    if (!employee.remoteAgentId || version.remoteAgentVersion === null) {
      await publish(run, loaded, studio?.ok ? { computer: "studio", skills: studio.guideIds } : {});
      // The next pass reads what was stored, whichever caller stored it.
      return "again";
    }

    let files: SessionFile[] | undefined;
    if (studio?.ok && ctx.media) {
      const given = await filesForTask({ db: ctx.db, runtime: ctx.runtime, store: ctx.media.store }, task.id, studio.kitFileId);
      if (!given.ok) return end(run, loaded, "failed", given.why);
      files = given.files;
    }

    // Opening a session spends nothing. The brief is sent as a step of its own, below.
    const { sessionId } = await ctx.runtime.startTask({ agentId: employee.remoteAgentId, agentVersion: version.remoteAgentVersion, budgetCents: sessionBudgetCents(task.budgetCents, version.tools), taskId: task.id, files });
    const opened = await patch(run, { sessionId, runtime: ctx.runtime.name });
    await Promise.all([note(run, "state", "Session opened."), recordSessionCost(ctx.db, ctx.now(), opened, version.model, { costMicroUsd: 0, activeSeconds: 0 })]);
    return "again";
  }

  // The session exists. Send the brief unless an earlier call already did.
  const progress = await ctx.runtime.readProgress(task.sessionId, null);
  if (progress.status === "gone") return end(run, loaded, "failed", "session_gone");
  if (!progress.started) await ctx.runtime.sendMessage(task.sessionId, firstMessage(ctx, loaded));
  await move(run, "queued", "working", null, { startedAt: ctx.now(), lastEventAt: ctx.now() });
  await note(run, "state", "Started.");
  return "again";
}

/** What the AI employee is first told: the brief, today's date, what counts as finishing, and the limits. All written by code. */
function firstMessage(ctx: AiTeamCtx, { task, version }: Loaded): string {
  const limits = [`At most ${TASK_LIMITS.toolCalls} steps in all.`];
  if (mayUse(version, RESEARCH.tool)) limits.push(`At most ${RESEARCH.callsPerTask} research questions.`);
  return briefText({ title: task.title, brief: briefForModel(task.brief) }, { today: ctx.now().toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" }), results: finishLines(version.tools, ctx.tools), limits });
}

/**
 * Make or update the provider's record for this AI employee and version.
 *
 * Two tasks can get here at once, each holding its own lease. So each write claims only what is
 * still unset, and a record made by the caller that lost is put out of use: the provider's records
 * cannot be deleted.
 */
async function publish({ ctx }: Run, { employee, version }: Loaded, studio: { computer?: "studio"; skills?: string[] } = {}) {
  const published = await ctx.runtime.publishVersion({
    ...studio,
    agentId: employee.remoteAgentId,
    // The provider's record cannot be deleted, so it carries no name.
    label: `ai-employee-${employee.id.slice(0, 8)}`,
    // What a person wrote for it, then what code adds: how to use what it holds, and what it has been taught.
    instructions: standingInstructions(version, ctx.tools),
    model: version.model,
    effort: version.effort,
    tools: remoteTools(version.tools, ctx.tools),
  });
  if (!employee.remoteAgentId) {
    const [claimed] = await ctx.db
      .update(aiEmployees)
      .set({ remoteAgentId: published.agentId, updatedAt: ctx.now() })
      .where(and(eq(aiEmployees.id, employee.id), isNull(aiEmployees.remoteAgentId)))
      .returning({ id: aiEmployees.id });
    if (!claimed) {
      await ctx.runtime.retire(published.agentId).catch((err) => console.error("[ai-team] could not retire a duplicate record", { err }));
      return;
    }
  }
  await ctx.db
    .update(aiEmployeeVersions)
    .set({ remoteAgentVersion: published.agentVersion })
    .where(and(eq(aiEmployeeVersions.id, version.id), isNull(aiEmployeeVersions.remoteAgentVersion)));
}

/** working: read what has happened, record it once, and act on where the session stands. */
async function work(run: Run, loaded: Loaded): Promise<Next> {
  const { ctx } = run;
  const sessionId = loaded.task.sessionId;
  if (!sessionId) throw new Error("A working task has no session.");

  const progress = await ctx.runtime.readProgress(sessionId, loaded.task.eventCursor);
  if (progress.status === "gone") return end(run, loaded, "failed", "session_gone");

  const fresh = await record(run, progress.events);
  const cost = costSoFar(loaded.task, progress.cost);
  const task = await patch(run, { eventCursor: progress.cursor, ...cost, ...(fresh || progress.active || progress.status !== "running" ? { lastEventAt: ctx.now() } : {}) });
  if (cost.costMicroUsd !== loaded.task.costMicroUsd || cost.activeSeconds !== loaded.task.activeSeconds) await recordSessionCost(ctx.db, ctx.now(), task, loaded.version.model, cost);
  const current: Loaded = { ...loaded, task };

  switch (progress.status) {
    case "running":
      // A test run asks nobody anything: one that has shown nothing for half an hour is ended.
      if (task.dryRun && task.lastEventAt && ctx.now().getTime() - task.lastEventAt.getTime() > TIMING.stalledMinutes * 60_000) return end(run, current, "failed", "test_stalled");
      return fresh ? "poll" : "idle";
    case "waiting_for_tools":
      return runTools(run, current, progress.pendingToolCalls);
    case "finished":
      return verify(run, current);
    case "budget_reached":
      // A test run asks nobody anything: reaching its limit is how that test ends.
      if (task.dryRun) return end(run, current, "failed", "test_over_budget");
      await raiseSystemRequest(ctx.db, ctx.now(), task, { trigger: "budget_reached", limitCents: task.budgetCents, moreCents: loaded.version.taskBudgetCents });
      await move(run, "working", "waiting", "budget_reached");
      await note(run, "request", "Reached its spending limit. Waiting for a person.");
      return "rest";
    case "declined":
      return end(run, current, "declined", "model_declined");
    case "failed":
      return end(run, current, "failed", "provider_error");
  }
}

/** One row per event, however often it is read. Returns how many were new. */
async function record(run: Run, events: NormalisedEvent[]): Promise<number> {
  if (!events.length) return 0;
  const { ctx } = run;
  const rows = await ctx.db
    .insert(aiTaskSteps)
    .values(
      events.map((event) => ({
        taskId: run.taskId,
        at: event.at ?? ctx.now(),
        kind: event.kind,
        outcome: event.kind === "error" ? event.code.slice(0, 80) : null,
        detail: event.kind === "message" ? "The AI employee wrote a message." : "The provider reported an error.",
        remoteEventId: event.id,
      }))
    )
    .onConflictDoNothing()
    .returning({ id: aiTaskSteps.id, remoteEventId: aiTaskSteps.remoteEventId });
  if (!rows.length) return 0;
  const byId = new Map(events.map((event) => [event.id, event]));
  await keep(
    run,
    rows.flatMap((row) => {
      const event = row.remoteEventId ? byId.get(row.remoteEventId) : undefined;
      return event ? [{ stepId: row.id, kind: event.kind, body: event.text }] : [];
    })
  );
  return rows.length;
}

const LOST = "That step did not finish in time. Nothing can be said about what it did. Do not repeat it; say what you were trying to do.";

/** Run the tool calls the session is waiting on, in order, each at most once, then send the results. */
async function runTools(run: Run, loaded: Loaded, calls: ToolCall[]): Promise<Next> {
  const { ctx } = run;
  const { employee, version } = loaded;
  let { task } = loaded;
  const results: ToolResult[] = [];
  /** Why the results are held back, when they are: the task waits for a person, and the model hears nothing until then. */
  let hold: "asked_person" | "tool_refused" | null = null;

  /** Write how a call ended and what the model is told about it, and line that up to be sent. */
  const close = async (stepId: string, call: ToolCall, outcome: string, code: string, text: string) => {
    await Promise.all([ctx.db.update(aiTaskSteps).set({ outcome, detail: code, deadline: null }).where(eq(aiTaskSteps.id, stepId)), keep(run, [{ stepId, kind: "tool_result", body: text }])]);
    results.push({ toolUseId: call.id, text, isError: outcome !== "ok" });
  };

  /** Whether a question from this task is in the inbox, unanswered. */
  const asking = async () => {
    const [open] = await ctx.db
      .select({ id: aiRequests.id })
      .from(aiRequests)
      .where(and(eq(aiRequests.taskId, task.id), eq(aiRequests.state, "open"), eq(aiRequests.trigger, ASK)))
      .limit(1);
    return !!open;
  };
  /** Leave a call open: its result is a person's answer, which has not come yet. */
  const leaveOpen = (stepId: string) => ctx.db.update(aiTaskSteps).set({ outcome: "waiting", detail: "asked", deadline: null }).where(eq(aiTaskSteps.id, stepId));

  for (const call of calls) {
    const [seen] = await ctx.db
      .select()
      .from(aiTaskSteps)
      .where(and(eq(aiTaskSteps.taskId, task.id), eq(aiTaskSteps.remoteEventId, call.id)))
      .limit(1);

    if (seen?.outcome === "waiting") {
      // A question a person has not answered yet.
      hold ??= "asked_person";
      continue;
    }

    if (seen && seen.outcome !== "started") {
      // Already run. Send the same result again; never run it again.
      const [said] = await ctx.db
        .select({ body: aiTaskContent.body })
        .from(aiTaskContent)
        .where(and(eq(aiTaskContent.taskId, task.id), eq(aiTaskContent.stepId, seen.id), eq(aiTaskContent.kind, "tool_result")))
        .limit(1);
      results.push({ toolUseId: call.id, text: said?.body ?? "That step was already carried out.", isError: seen.outcome !== "ok" });
      continue;
    }

    if (seen) {
      // Started by an earlier call that never finished. Until its time limit passes, leave it.
      if (seen.deadline && seen.deadline > ctx.now()) return "rest";
      if (seen.tool === askPerson.key && (await asking())) {
        // Its question reached the inbox before the call was cut off. The question stands, and the call waits for the answer.
        await leaveOpen(seen.id);
        hold = "asked_person";
        continue;
      }
      await close(seen.id, call, "failed", "timeout", LOST);
      await repeated(run, task, ctx.tools.find((t) => t.key === seen.tool), "failed");
      continue;
    }

    if (task.toolCalls >= TASK_LIMITS.toolCalls) return overLimit(run, { ...loaded, task }, "tool_limit");

    const tool = ctx.tools.find((t) => t.key === call.name);
    // A step that could outlast this call is left for the next one. A call cut off part-way could
    // not record what the step did or what it spent.
    if (Date.now() - run.began + toolSeconds(tool) * 1000 > ctx.pace.routeMs) return "rest";
    const seconds = toolSeconds(tool) + TIMING.toolGraceSeconds;
    await renew(run, seconds);
    const [started] = await ctx.db
      .insert(aiTaskSteps)
      // The tool's name is ours, not the model's: a name we do not know is recorded as such.
      .values({ taskId: task.id, at: ctx.now(), kind: "tool", tool: tool?.key ?? "unknown", outcome: "started", remoteEventId: call.id, deadline: new Date(ctx.now().getTime() + seconds * 1000) })
      .onConflictDoNothing()
      .returning({ id: aiTaskSteps.id });
    if (!started) return "rest";
    await keep(run, [{ stepId: started.id, kind: "tool_input", body: JSON.stringify(call.input ?? null) }]);

    // What this task's own computer has made, for the one ability that fetches it. A task without a computer has none.
    const sessionId = task.sessionId;
    const outputs = tool?.computer && sessionId ? { list: () => ctx.runtime.listOutputs(sessionId), fetch: (file: { id: string }, maxBytes: number) => ctx.runtime.downloadOutput(file.id, maxBytes) } : undefined;
    let out = await runTool({ db: ctx.db, now: ctx.now, task, employee, version, research: ctx.research, fetchPage: ctx.fetchPage, outputs, store: ctx.media?.store, pause: ctx.sleep, tools: ctx.tools, audit: ctx.audit }, call);
    // The question is in the inbox although the call then went wrong (its record could not be
    // written, or it ran out of time). A person will answer it, so the call waits like any other.
    if (out.outcome === "failed" && tool?.key === askPerson.key && (await asking())) out = { outcome: "waiting", code: "asked", text: "" };
    if (out.outcome === "waiting") {
      // It asked a person. This call has no result until they answer, so the step stays open.
      await leaveOpen(started.id);
      task = await patch(run, { toolCalls: task.toolCalls + 1 });
      hold = "asked_person";
      continue;
    }
    await close(started.id, call, out.outcome, out.code, out.text);
    task = await patch(run, { toolCalls: task.toolCalls + 1, refusals: task.refusals + (out.outcome === "refused" ? 1 : 0), resultRef: out.resultRef ?? task.resultRef });

    if (task.refusals >= TASK_LIMITS.refusals) return overLimit(run, { ...loaded, task }, "too_many_refusals");
    if (out.outcome !== "ok" && (await repeated(run, task, tool, out.outcome))) hold ??= "tool_refused";
  }

  if (!hold) {
    // What is in the inbox decides, not what this call remembers: the question that holds the
    // task may have been raised by a call that was cut off before it set the task waiting.
    const [open] = await ctx.db
      .select({ trigger: aiRequests.trigger })
      .from(aiRequests)
      .where(and(eq(aiRequests.taskId, task.id), eq(aiRequests.state, "open"), inArray(aiRequests.trigger, HOLDING)))
      .limit(1);
    if (open) hold = open.trigger === ASK ? "asked_person" : "tool_refused";
  }

  if (hold) {
    // The session is left waiting on these calls. What has been run is stored, and all of it is sent once a person has answered.
    await move(run, "working", "waiting", hold);
    await note(run, "request", hold === "asked_person" ? "Asked a person. Waiting for the answer." : "Refused three times. Waiting for a person.");
    return "rest";
  }

  await ctx.runtime.sendToolResults(task.sessionId!, results);
  return "poll";
}

/** The questions that hold a task with its steps' results unsent: one an AI employee asked, and "it keeps being refused". */
const HOLDING = [ASK, "tool_refused"];

/**
 * One ability keeps going wrong in a task: say so in the inbox, once. Refused three times, the
 * task waits for a person to say whether it should keep trying; returns true when it now waits.
 * Failing twice is the system's fault, not the AI employee's: the developer is told and the task
 * carries on. A test run asks nobody anything.
 */
async function repeated({ ctx }: Run, task: Task, tool: ToolDef | undefined, outcome: "refused" | "failed"): Promise<boolean> {
  if (!tool || task.dryRun) return false;
  const same = await ctx.db
    .select({ detail: aiTaskSteps.detail })
    .from(aiTaskSteps)
    .where(and(eq(aiTaskSteps.taskId, task.id), eq(aiTaskSteps.tool, tool.key), eq(aiTaskSteps.outcome, outcome)));
  if (outcome === "failed") {
    if (same.length === TASK_LIMITS.sameToolFailures) await raiseSystemRequest(ctx.db, ctx.now(), task, { trigger: "tool_failed", tool: tool.label });
    return false;
  }
  if (same.length !== TASK_LIMITS.sameToolRefusals) return false;
  return raiseSystemRequest(ctx.db, ctx.now(), task, { trigger: "tool_refused", tool: tool.label, reasons: same.map((step) => refusedWords(step.detail)) });
}

/** A limit on one task was reached: end it and tell a person. A test run tells nobody: how it ended is its test's outcome. */
async function overLimit(run: Run, loaded: Loaded, limit: "tool_limit" | "too_many_refusals"): Promise<Next> {
  if (!loaded.task.dryRun) await raiseSystemRequest(run.ctx.db, run.ctx.now(), loaded.task, { trigger: limit });
  return end(run, loaded, "failed", limit);
}

/**
 * The session has ended its turn. The AI employee saying it finished is not proof: the task is
 * `done` only when the system finds what was filed. Otherwise it is `not_confirmed`.
 */
async function verify(run: Run, loaded: Loaded): Promise<Next> {
  const { ctx } = run;
  const { task } = loaded;
  if (task.resultRef) {
    const found = await ctx.verify(task.resultRef);
    if (!found) return end(run, loaded, "not_confirmed", "result_not_found");
    return end(run, loaded, "done", "verified", { verifiedAt: ctx.now(), verifiedDetail: found.slice(0, 500) });
  }
  const [said] = await ctx.db
    .select({ id: aiTaskSteps.id })
    .from(aiTaskSteps)
    .where(and(eq(aiTaskSteps.taskId, task.id), eq(aiTaskSteps.tool, submitResult.key), eq(aiTaskSteps.outcome, "ok")))
    .limit(1);
  return end(run, loaded, "not_confirmed", said ? "nothing_to_check" : "no_result");
}

/** Act on what a person answered. Each answer is delivered once. */
async function deliver(run: Run, loaded: Loaded, request: RequestRow): Promise<void> {
  const { ctx } = run;
  const { task, employee, version } = loaded;
  // Marked last, in every branch. A call cut off before that acts on the answer again, and each
  // branch does nothing the second time. Marked first, a cut would leave the task waiting on an
  // answer that nothing would ever look at again.
  const delivered = () => ctx.db.update(aiRequests).set({ deliveredAt: ctx.now() }).where(eq(aiRequests.id, request.id));
  const stop = answerMeans(request) === "stop";
  const ended = async (to: EndState, reason: Reason) => {
    await finish(run, loaded, to, reason);
    await delivered();
  };
  // A person stopped this one task. Whatever it was doing or waiting for, it ends here, and any
  // other answer still on its way to it has nothing left to reach.
  if (request.trigger === STOP_ASKED) {
    await finish(run, loaded, "stopped", "stopped_by_person");
    await ctx.db
      .update(aiRequests)
      .set({ deliveredAt: ctx.now() })
      .where(and(eq(aiRequests.taskId, task.id), eq(aiRequests.state, "answered"), isNull(aiRequests.deliveredAt)));
    return;
  }
  const carryOn = async (said: string) => {
    if (task.state !== "waiting") return;
    // Two questions can hold one task. It waits until both have been answered.
    const [other] = await ctx.db
      .select({ id: aiRequests.id })
      .from(aiRequests)
      .where(and(eq(aiRequests.taskId, task.id), eq(aiRequests.state, "open"), inArray(aiRequests.trigger, HOLDING)))
      .limit(1);
    if (other) return;
    await move(run, "waiting", "working", null, { lastEventAt: ctx.now() });
    await note(run, "request", said);
  };

  // A question the AI employee asked. The answer is the result of the call it is waiting on: it is
  // stored against that step, and goes back with the rest once the task is working again.
  if (request.raisedBy === "ai_employee") {
    if (stop) return ended("stopped", "stopped_by_person");
    // The call that has waited longest. A task has one question open at a time, so it is this question's.
    const [asked] = await ctx.db
      .select({ id: aiTaskSteps.id })
      .from(aiTaskSteps)
      .where(and(eq(aiTaskSteps.taskId, task.id), eq(aiTaskSteps.tool, askPerson.key), eq(aiTaskSteps.outcome, "waiting")))
      .orderBy(asc(aiTaskSteps.seq))
      .limit(1);
    // No open step means an earlier call was cut off after it stored the answer: only the rest is left to do.
    if (asked) {
      await keep(run, [{ stepId: asked.id, kind: "tool_result", body: answerForModel(request) }]);
      await ctx.db.update(aiTaskSteps).set({ outcome: "ok", detail: "answered" }).where(eq(aiTaskSteps.id, asked.id));
    }
    await carryOn("A person answered. Carrying on.");
    await delivered();
    return;
  }

  // One ability was refused three times, and a person was asked whether it should keep trying.
  if (request.trigger === "tool_refused") {
    if (stop) return ended("stopped", "stopped_by_person");
    await carryOn("A person said to keep trying. Carrying on.");
    await delivered();
    return;
  }

  if (request.trigger === "budget_reached" && task.state === "waiting") {
    if (stop || !task.sessionId) return ended("stopped", "stopped_by_person");
    // Carrying on is new spending, so the month's limits are checked again.
    const extra = version.taskBudgetCents;
    const allowed = mayStart({ taskBudgetCents: extra, ...(await spendFor(ctx.db, ctx.now(), task, employee)) });
    if (!allowed.ok) return ended("failed", allowed.reason);
    const budgetCents = task.budgetCents + extra;
    await ctx.runtime.raiseBudget(task.sessionId, sessionBudgetCents(budgetCents, version.tools));
    await ctx.runtime.sendMessage(task.sessionId, "Your spending limit for this task has been raised. Carry on from where you stopped.");
    // The new limit is stored in the write that sets the task working. A call cut off before it
    // raises the limit to the same figure again, never higher.
    await move(run, "waiting", "working", null, { budgetCents, lastEventAt: ctx.now() });
    await note(run, "request", "A person raised the limit. Carrying on.");
    await delivered();
    return;
  }

  if (request.trigger === "stalled") {
    if (stop) return ended("stopped", "stopped_by_person");
    // Keep waiting: the half hour starts again.
    await patch(run, { lastEventAt: ctx.now() });
  }
  await delivered();
}

/** End a task. Interrupts the session where it is being stopped, and sets when its copies are deleted. */
async function finish(run: Run, loaded: Loaded, to: EndState, reason: Reason, change: Change = {}): Promise<EndState> {
  const { ctx } = run;
  const { task, employee, version } = loaded;
  const at = ctx.now();
  let cost: Cost = { costMicroUsd: task.costMicroUsd, activeSeconds: task.activeSeconds };

  if (task.sessionId) {
    // Not every ending needs the session interrupted, but interrupting one that has ended is harmless.
    if (to === "stopped" || to === "failed") await ctx.runtime.stop(task.sessionId).catch(() => {});
    const latest = await ctx.runtime.readCost(task.sessionId).catch(() => null);
    if (latest) cost = costSoFar(task, latest);
  }

  const due = retention(at);
  const ended = await move(run, task.state, to, reason, { ...change, ...cost, finishedAt: at, remoteDeleteAfter: task.sessionId ? due.remoteDeleteAfter : null });
  await Promise.all([
    ctx.db.update(aiTaskContent).set({ purgeAfter: due.contentPurgeAfter }).where(eq(aiTaskContent.taskId, task.id)),
    // Questions about a task that has ended no longer need an answer. Notices that it ended stay.
    ctx.db
      .update(aiRequests)
      .set({ state: "cancelled" })
      .where(and(eq(aiRequests.taskId, task.id), eq(aiRequests.state, "open"), sql`jsonb_array_length(${aiRequests.options}) > 0`)),
    // A person's word to stop this task that was not what ended it came too late. It is withdrawn, so it is not kept as a record that the task was stopped.
    reason === "stopped_by_person" ? null : withdrawLateStop(ctx.db, task.id, at),
    recordSessionCost(ctx.db, at, ended, version.model, cost),
    note(run, "state", ENDED[to], reason),
    ctx.audit({ aiEmployeeId: employee.id, action: "update", entity: "ai_tasks", entityId: task.id, detail: `task ${to}: ${reason}` }),
  ]);
  // A task that made a video: the provider's copies of the voice and the script are deleted, and the
  // video's own record is brought up to date. Neither can undo the ending; the scheduled job does both again.
  if (computerOf(version.tools, ctx.tools)) {
    await releaseTaskFiles({ db: ctx.db, runtime: ctx.runtime }, task.id).catch((err) => console.error("[ai-team] could not delete a video task's files at the provider", { err }));
    const [video] = await ctx.db.select({ id: aiMediaPosts.id }).from(aiMediaPosts).where(eq(aiMediaPosts.videoTaskId, task.id)).limit(1);
    if (video) await settleVideo({ db: ctx.db, now: ctx.now }, video.id).catch((err) => console.error("[ai-team] could not settle a video", { err }));
  }
  if (ended.dryRun) {
    // A test run puts nothing in the inbox itself. Its outcome is judged, and its version settled.
    await settleTestRun(ctx, ended);
  } else {
    const tell = endNotice(to, reason);
    if (tell) await raiseSystemRequest(ctx.db, at, ended, tell);
  }
  return to;
}

/** What a person is told when a task ends in a way they would not otherwise hear of. */
function endNotice(to: EndState, reason: Reason): SystemRequest | null {
  if (to === "declined") return { trigger: "declined" };
  if (to !== "not_confirmed") return null;
  if (reason === "result_not_found") return { trigger: "not_verified", said: true };
  // Ending with nothing to check is how a task with nothing to file is meant to end.
  return reason === "no_result" ? { trigger: "not_verified", said: false } : null;
}

/** End a task as a step of the loop: there is nothing more to do in this call. */
const end = (...args: Parameters<typeof finish>): Promise<Next> => finish(...args).then(() => "rest");
