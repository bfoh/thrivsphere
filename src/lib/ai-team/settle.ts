import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { aiNotes, aiTaskContent, aiTasks, aiWebhookEvents } from "@/db/schema";
import { advanceTask } from "./advance";
import { RETENTION, SETTLE, TIMING } from "./config";
import type { AiTeamCtx, Notice } from "./context";
import { startDueDuties } from "./duties";
import { finishVideos } from "./media/mix";
import { clearOldFiles, settleVideos } from "./media/posts";
import { releaseLeftovers } from "./media/studio";
import { raiseSystemRequest } from "./requests";
import { DAY_MS, OPEN_STATES, monthKey } from "./rules";
import { readSettings, saveSettings } from "./settings";
import { teamSpend } from "./spend";
import { settleLeftovers } from "./training/tests";

/**
 * The scheduled job, every five minutes. It is the net under everything else: a webhook that
 * never arrived, a call that was cut short, a request nobody answered. Each part is safe to
 * repeat, and a part that fails does not stop the others.
 */

export type SettleResult =
  | { skipped: "off" }
  | { advanced: number; stalled: number; duties: number; videosMixed: number; sessionsDeleted: number; orphansDeleted: number; contentDeleted: number; warned: Notice["level"] | null };

const MINUTE = 60_000;

export async function settle(ctx: AiTeamCtx): Promise<SettleResult> {
  if (!ctx.enabled()) return { skipped: "off" };
  const { db } = ctx;
  const now = ctx.now();
  const began = Date.now();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const attempt = async <T>(what: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      console.error(`[ai-team] scheduled job: ${what} failed`, { err });
      return fallback;
    }
  };
  const settings = await readSettings(db);

  // A task that is working and has shown nothing for half an hour: ask a person to look.
  const stalled = await attempt("stalled check", 0, async () => {
    const quiet = await db
      .select({ id: aiTasks.id, employeeId: aiTasks.employeeId })
      .from(aiTasks)
      // A test run asks nobody anything. One that goes quiet is ended when it is next looked at.
      .where(and(eq(aiTasks.state, "working"), eq(aiTasks.dryRun, false), lt(aiTasks.lastEventAt, ago(TIMING.stalledMinutes * MINUTE))));
    let raised = 0;
    for (const task of quiet) if (await raiseSystemRequest(db, now, task, { trigger: "stalled" })) raised++;
    return raised;
  });

  // Regular duties that are due: each is given as an ordinary task, in the name of the person who
  // set it, and with every check a task given by hand has. One that cannot start says why, and
  // either way it moves on to its next date, so it is safe to come back to.
  const dutyTasks = await attempt("starting regular duties", [] as string[], () => startDueDuties({ db, now: ctx.now, runtimeName: ctx.runtime.name }, now));

  // Every unfinished task nobody has touched for two minutes and nobody is working on now. This
  // is also where a request's deadline is applied, and where tasks end once the stop switch is on.
  // Then the tasks regular duties have just been given: nobody is at a page to start those. If
  // this run is out of time first, they wait for the next one, as any other task does.
  const advanced = await attempt("advancing tasks", 0, async () => {
    const waiting = await db
      .select({ id: aiTasks.id })
      .from(aiTasks)
      .where(and(inArray(aiTasks.state, OPEN_STATES), lt(aiTasks.updatedAt, ago(TIMING.untouchedMinutes * MINUTE)), or(isNull(aiTasks.leaseUntil), lt(aiTasks.leaseUntil, sql`now()`))))
      .orderBy(asc(aiTasks.updatedAt))
      .limit(SETTLE.maxTasks);
    let moved = 0;
    for (const id of [...waiting.map((task) => task.id), ...dutyTasks]) {
      if (Date.now() - began > ctx.pace.budgetMs) break;
      const result = await attempt("advancing a task", null, () => advanceTask(ctx, id, { poll: false, began }));
      if (result?.did === "advanced") moved++;
    }
    return moved;
  });

  // Saved tests that a cut-off call left unsettled: a run never judged, a version never settled,
  // a person's decision about a failed test never acted on.
  await attempt("settling saved tests", 0, () => settleLeftovers({ db, now: ctx.now }, ago(TIMING.untouchedMinutes * MINUTE)));

  // Videos. One whose task ended with nobody there to bring it up to date. The provider's copies
  // of a finished task's files. Our own final sound mix of each file that was handed in with its
  // music. And stored files past their date. Each on its own, so one failing leaves the others.
  const media = ctx.media;
  const videosMixed = !media
    ? 0
    : await (async () => {
        const deps = { db, now: ctx.now, store: media.store };
        await attempt("settling videos", 0, () => settleVideos(deps, ago(TIMING.untouchedMinutes * MINUTE)));
        await attempt("deleting a video task's files at the provider", 0, () => releaseLeftovers({ db, runtime: ctx.runtime }));
        // A mix can take two minutes. None is started once this run's time is up, so the clearing-out below is never cut short.
        const mixed = await attempt("the final sound mix", 0, () => finishVideos(deps, began + ctx.pace.budgetMs));
        await attempt("deleting old video files", 0, () => clearOldFiles(deps));
        return mixed;
      })();

  // The provider's copy of a finished task's session, past its date.
  const sessionsDeleted = await attempt("deleting sessions", 0, async () => {
    const due = await db
      .select({ id: aiTasks.id, sessionId: aiTasks.sessionId })
      .from(aiTasks)
      .where(and(isNotNull(aiTasks.sessionId), isNull(aiTasks.remoteDeletedAt), lte(aiTasks.remoteDeleteAfter, now)))
      .limit(SETTLE.maxSessions);
    let deleted = 0;
    for (const task of due) {
      const ok = await attempt("deleting a session", false, async () => {
        await ctx.runtime.deleteSession(task.sessionId!);
        await db.update(aiTasks).set({ remoteDeletedAt: now }).where(eq(aiTasks.id, task.id));
        return true;
      });
      if (ok) deleted++;
    }
    return deleted;
  });

  // What was sent to and received from the model, past its date.
  const contentDeleted = await attempt("deleting content", 0, async () => (await db.delete(aiTaskContent).where(lte(aiTaskContent.purgeAfter, now)).returning({ id: aiTaskContent.id })).length);

  // Once a day: sessions at the provider that belong to no task and are more than a day old (a
  // start whose answer was lost; they hold nothing and have spent nothing), and old webhook ids.
  // A run that fails is not counted, so the next one tries again.
  const housekeepingDue = !settings.housekeptAt || settings.housekeptAt <= ago(SETTLE.housekeepingHours * 3_600_000);
  const orphansDeleted = !housekeepingDue
    ? 0
    : await attempt("the daily clear-out", 0, async () => {
        await db.delete(aiWebhookEvents).where(lt(aiWebhookEvents.receivedAt, ago(RETENTION.webhookDays * DAY_MS)));
        // Working notes past their date.
        await db.delete(aiNotes).where(lte(aiNotes.expiresAt, now));
        const old = await ctx.runtime.listSessions(ago(DAY_MS));
        const ids = old.map((s) => s.sessionId);
        const owned = ids.length ? await db.select({ sessionId: aiTasks.sessionId }).from(aiTasks).where(inArray(aiTasks.sessionId, ids)) : [];
        const known = new Set(owned.map((r) => r.sessionId));
        let deleted = 0;
        for (const id of ids) {
          if (known.has(id)) continue;
          if (await attempt("deleting an unowned session", false, () => ctx.runtime.deleteSession(id).then(() => true))) deleted++;
        }
        await saveSettings(db, { housekeptAt: now }, now);
        return deleted;
      });

  // The team's spending this month: told once at 80% of the limit, and once at all of it.
  const warned = await attempt<Notice["level"] | null>("spending warning", null, async () => {
    const spend = await teamSpend(db, now, settings);
    if (spend.level === "ok") return null;
    const month = monthKey(now);
    if (settings.warnedMonth === month && (settings.warnedLevel === spend.level || settings.warnedLevel === "stop")) return null;
    await saveSettings(db, { warnedMonth: month, warnedLevel: spend.level }, now);
    await ctx.notify({ kind: "spend", level: spend.level, spentMicroUsd: spend.spentMicroUsd, capCents: spend.capCents });
    return spend.level;
  });

  return { advanced, stalled, duties: dutyTasks.length, videosMixed, sessionsDeleted, orphansDeleted, contentDeleted, warned };
}
