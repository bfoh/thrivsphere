import { and, asc, desc, eq, inArray, isNull, lt, lte, ne } from "drizzle-orm";
import { aiEmployeeVersions, aiEmployees, aiMediaFiles, aiMediaPosts, aiTasks, aiUsage, pricePlans, type AiNarration } from "@/db/schema";
import { brand, team } from "@/data/site";
import { giveTask, limitProblem } from "../assign";
import { LEDGER_FEATURE, VIDEO } from "../config";
import type { Db } from "../context";
import { isFinished, mayUse, type TaskState } from "../rules";
import { readSettings } from "../settings";
import { FORMAT } from "./mp4";
import { NarrationError, narrate, type Voice } from "./narration";
import { parseScript, scriptHash, scriptProblems, type MediaScript, type ScriptFacts } from "./script";
import type { FileStore } from "./store";
import { guideNames, studioAssets } from "./studio";
import { TOOLS } from "../tools/registry";

/**
 * A video, from its script to a file a person can download.
 *
 *   script ──approve──▶ voice ──▶ making ──▶ ready
 *      │                  │          └─────▶ not_made ──make again──▶ making
 *      └─ refused         ├─ (the voice or the task could not start: tried again from here)
 *                         └─ not_made, for good, when the voice came out longer than a video may be
 *
 * Nothing is made, and nothing is spent, before a person approves the exact script. Approving
 * makes the voice (our own server asks the voice provider; no AI employee does) and then gives
 * the video's task to the AI employee who makes videos, in the approver's name. No AI employee
 * gives another a task.
 */

export type Post = typeof aiMediaPosts.$inferSelect;
export type MediaFile = typeof aiMediaFiles.$inferSelect;

export type PostDeps = { db: Db; now: () => Date; store: FileStore; voice: Voice | null; runtimeName: string };
export type PostResult = { ok: true; id: string } | { ok: false; message: string; problems?: string[] };

const no = (message: string, problems?: string[]): PostResult => ({ ok: false, message, problems });

/** A code kept in `note` for a video that could not go on, and what a person is told for each. */
export const NOT_MADE = {
  voice_failed: "The voice could not be made. Nothing else was started. Try again.",
  no_file: "The task ended without a video that passed the checks.",
  voice_too_long: `The voice for this script runs longer than ${FORMAT.mostSeconds} seconds, which is the longest a video may be. This script cannot be made into a video. Write a shorter one.`,
  file_deleted: "The video file was deleted when its time was up. It can be made again from the same script and voice.",
} as const;

/**
 * Kept in `note` of a video that is ready although its task did not end well: it reached its
 * spending limit, or was stopped, after it had handed in a video that passed the checks.
 */
export const ENDED_EARLY = "ended_early";

/**
 * The ways a task can end that leave a video it handed in standing: it finished and the system
 * confirmed the file, or it was cut short (a spending limit, a stop, a fault) after handing one
 * in. Not a task whose result the system looked at and could not confirm, nor one that declined.
 */
export const KEEPS_ITS_VIDEO: TaskState[] = ["done", "failed", "stopped"];

/** Why this take cannot be made into a video, if it cannot: a video has to be exactly as long as its voice, and has a longest length. */
export const voiceProblem = (narration: Pick<AiNarration, "timings">): keyof typeof NOT_MADE | null => (narration.timings.seconds > FORMAT.mostSeconds ? "voice_too_long" : null);

/** What the script checks need that only the system holds: the live prices, the published number, the team's names. */
export async function scriptFacts(db: Db): Promise<ScriptFacts> {
  const plans = await db.select({ amountPence: pricePlans.amountPence }).from(pricePlans).where(eq(pricePlans.active, true));
  // A full name, and its first two words: enough to catch a person being named without refusing an ordinary word that is also a first name.
  const people = team.flatMap((m) => [m.name, m.name.split(/\s+/).slice(0, 2).join(" ")]);
  return { pricesPence: [...new Set(plans.map((p) => p.amountPence))], phone: brand.phone, people: [...new Set(people)] };
}

/** The AI employee a video's task is given to: one that is switched on and holds the ability to hand a video in. The longest-serving, if there are several. */
export async function videoMaker(db: Db): Promise<{ id: string; name: string; taskBudgetCents: number; weeklyItemLimit: number; monthlyBudgetCents: number; guides: string[] } | null> {
  const rows = await db
    .select({
      id: aiEmployees.id,
      name: aiEmployees.name,
      weeklyItemLimit: aiEmployees.weeklyItemLimit,
      monthlyBudgetCents: aiEmployees.monthlyBudgetCents,
      tools: aiEmployeeVersions.tools,
      state: aiEmployeeVersions.state,
      taskBudgetCents: aiEmployeeVersions.taskBudgetCents,
    })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(eq(aiEmployees.status, "on"))
    .orderBy(asc(aiEmployees.createdAt));
  const found = rows.find((r) => r.state === "live" && mayUse(r, VIDEO.tool));
  if (!found) return null;
  const { id, name, taskBudgetCents, weeklyItemLimit, monthlyBudgetCents } = found;
  return { id, name, taskBudgetCents, weeklyItemLimit, monthlyBudgetCents, guides: guideNames(found.tools, TOOLS) };
}

const cleanBrief = (brief: string | undefined) => (brief ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 2000) || null;

/**
 * Write a new script, or change one that has not been approved yet. It is held to the script
 * checks first: one that breaks a rule is not stored, and the person is told each problem.
 */
export async function writeScript(deps: Pick<PostDeps, "db" | "now">, by: string, input: unknown, opts: { postId?: string; brief?: string; proposedByTask?: string } = {}): Promise<PostResult> {
  const parsed = parseScript(input);
  if (!parsed.ok) return no(parsed.message);
  const { script } = parsed;
  const problems = scriptProblems(script, await scriptFacts(deps.db));
  if (problems.length) return no("The script cannot be used as it stands.", problems);
  const now = deps.now();
  const values = { title: script.title, script, scriptHash: scriptHash(script), brief: cleanBrief(opts.brief), updatedAt: now };

  if (opts.postId) {
    // Only while it waits for approval. An approved script is fixed: the voice and the video are made from it.
    const [changed] = await deps.db
      .update(aiMediaPosts)
      .set(values)
      .where(and(eq(aiMediaPosts.id, opts.postId), eq(aiMediaPosts.state, "script")))
      .returning({ id: aiMediaPosts.id });
    return changed ? { ok: true, id: changed.id } : no("That script has already been approved or refused, so it can no longer be changed.");
  }
  const [made] = await deps.db
    .insert(aiMediaPosts)
    .values({ ...values, state: "script", createdBy: by, proposedByTask: opts.proposedByTask ?? null, createdAt: now })
    .returning({ id: aiMediaPosts.id });
  return { ok: true, id: made.id };
}

/** Refuse a script, with a reason in the person's own words. Nothing was made, so nothing is undone. */
export async function refuseScript(deps: Pick<PostDeps, "db" | "now">, postId: string, reason: string): Promise<PostResult> {
  const note = reason.replace(/\s+/g, " ").trim().slice(0, 500);
  if (note.length < 3) return no("Say why, in a few words.");
  const [refused] = await deps.db
    .update(aiMediaPosts)
    .set({ state: "refused", note, updatedAt: deps.now() })
    .where(and(eq(aiMediaPosts.id, postId), eq(aiMediaPosts.state, "script")))
    .returning({ id: aiMediaPosts.id });
  return refused ? { ok: true, id: refused.id } : no("That script has already been approved or refused.");
}

/**
 * Approve a script and start its video.
 *
 * `hash` is the fingerprint of the script as the person read it: if the script has changed since,
 * nothing is approved. Everything that could stop the video is checked before the approval is
 * stored, so that an approval is never left with nothing behind it for a reason known beforehand.
 */
export async function approveScript(deps: PostDeps, by: string, postId: string, hash: string): Promise<PostResult> {
  const [post] = await deps.db.select().from(aiMediaPosts).where(eq(aiMediaPosts.id, postId)).limit(1);
  if (!post) return no("That video could not be found.");
  if (post.state !== "script") return no("That script has already been approved or refused.");
  if (post.scriptHash !== hash || scriptHash(post.script) !== hash) return no("The script was changed after you opened it. Read it again, then approve it.");
  // The prices and the published number can have changed since it was written.
  const problems = scriptProblems(post.script, await scriptFacts(deps.db));
  if (problems.length) return no("The script no longer passes the checks, so it was not approved.", problems);
  const ready = await mayStartVideo(deps);
  if (!ready.ok) return no(ready.message);

  const [approved] = await deps.db
    .update(aiMediaPosts)
    .set({ state: "voice", approvedBy: by, approvedAt: deps.now(), approvedHash: hash, note: null, updatedAt: deps.now() })
    .where(and(eq(aiMediaPosts.id, postId), eq(aiMediaPosts.state, "script"), eq(aiMediaPosts.scriptHash, hash)))
    .returning({ id: aiMediaPosts.id });
  if (!approved) return no("That script has already been approved or refused.");
  return continueVideo(deps, by, postId);
}

export type VideoMaker = NonNullable<Awaited<ReturnType<typeof videoMaker>>>;

/** The spending limit a video's task is given: the AI employee's own for a task, and never more than a video's. */
export const videoTaskCents = (maker: Pick<VideoMaker, "taskBudgetCents">) => Math.min(maker.taskBudgetCents, VIDEO.taskCents);

/**
 * What has to be in place before a video can start: nothing stopped, a voice, an AI employee who
 * makes videos, that AI employee's kit and guides at the provider, and room for one more task
 * inside its limit for the week and the spending limits. Asked before a script is approved, so
 * that an approval never pays for a voice that nothing can use; and shown on the script's page,
 * so that a person is told before they press the button.
 */
export async function mayStartVideo(deps: Pick<PostDeps, "db" | "voice" | "now">): Promise<{ ok: true; maker: VideoMaker } | { ok: false; message: string }> {
  if ((await readSettings(deps.db)).stoppedAt) return { ok: false, message: "All AI employees are stopped, so nothing new can start." };
  if (!deps.voice) return { ok: false, message: "The voice is not set up yet, so a video cannot be made. Tell the developer." };
  const maker = await videoMaker(deps.db);
  if (!maker) return { ok: false, message: "No AI employee who makes videos is switched on. Hire a motion designer, or switch it on, then try again." };
  if (!(await studioAssets(deps.db, maker.guides)).ok) return { ok: false, message: "The computer a video is made on is not set up yet, so a video cannot be made. Tell the developer." };
  const limit = await limitProblem(deps.db, deps.now(), maker, videoTaskCents(maker));
  if (limit) return { ok: false, message: limit.message };
  return { ok: true, maker };
}

/**
 * Carry an approved video on from wherever it stopped: make the voice if there is none yet, then
 * give the video's task. Safe to call again: a voice that exists is never made twice, and a video
 * that already has a task is left alone.
 */
export async function continueVideo(deps: PostDeps, by: string, postId: string): Promise<PostResult> {
  const [post] = await deps.db.select().from(aiMediaPosts).where(eq(aiMediaPosts.id, postId)).limit(1);
  if (!post) return no("That video could not be found.");
  if (post.state === "making") return { ok: true, id: post.id };
  if (post.state !== "voice") return no("That video is not waiting to be made.");
  // Made from the script that was approved, and from no other.
  if (!post.approvedHash || scriptHash(post.script) !== post.approvedHash) return no("The script is not the one that was approved, so nothing was made. Tell the developer.");
  const ready = await mayStartVideo(deps);
  if (!ready.ok) return no(ready.message);

  let narration = post.narration;
  if (!narration) {
    try {
      narration = await makeVoice(deps, by, post, deps.voice!);
    } catch (err) {
      console.error("[ai-team] the voice could not be made", { postId, what: err instanceof NarrationError ? err.message : "error" });
      await deps.db.update(aiMediaPosts).set({ note: "voice_failed", updatedAt: deps.now() }).where(eq(aiMediaPosts.id, post.id));
      return no(`The script is approved. ${NOT_MADE.voice_failed}`);
    }
  }
  // The script is held to an estimate of its length. Only the take itself says how long the video has to be.
  const tooLong = voiceProblem(narration);
  if (tooLong) {
    await deps.db.update(aiMediaPosts).set({ state: "not_made", note: tooLong, updatedAt: deps.now() }).where(and(eq(aiMediaPosts.id, post.id), eq(aiMediaPosts.state, "voice")));
    return no(NOT_MADE[tooLong]);
  }
  return giveVideoTask(deps, by, { ...post, narration }, ready.maker);
}

/**
 * Ask the voice provider to read the script, join the scenes, and keep the take. The take is kept
 * before the video is given to anyone, and is never made again: no provider promises the same
 * sound twice, and everything after this is timed to it.
 */
async function makeVoice(deps: PostDeps, by: string, post: Post, voice: Voice): Promise<AiNarration> {
  const take = await narrate(post.script, voice);
  const now = deps.now();
  // The voice is paid for by the character, whatever becomes of the take. So it goes on the AI team's
  // ledger first, in the name of the person who approved the script: a call cut off after this has
  // still recorded what was spent.
  await deps.db.insert(aiUsage).values({
    feature: LEDGER_FEATURE,
    provider: take.timings.source,
    model: take.timings.voice,
    actorId: by,
    entity: "ai_media_posts",
    entityId: post.id,
    costMicroUsd: take.characters * VIDEO.voiceMicroUsdPerCharacter,
    outcome: "ok",
    createdAt: now,
  });
  const blobPath = `ai-media/${post.id}/narration-${take.sha256.slice(0, 16)}.wav`;
  await deps.store.put(blobPath, take.wav, "audio/wav");
  const narration: AiNarration = { source: take.timings.source, voice: take.timings.voice, blobPath, sha256: take.sha256, bytes: take.wav.length, characters: take.characters, timings: take.timings };
  const onRecord = async () => (await deps.db.select({ narration: aiMediaPosts.narration }).from(aiMediaPosts).where(eq(aiMediaPosts.id, post.id)).limit(1))[0]?.narration ?? null;
  let kept: { id: string } | undefined;
  try {
    [kept] = await deps.db
      .update(aiMediaPosts)
      .set({ narration, note: null, updatedAt: now })
      .where(and(eq(aiMediaPosts.id, post.id), isNull(aiMediaPosts.narration)))
      .returning({ id: aiMediaPosts.id });
  } catch (err) {
    // The take could not be recorded, so nothing points to the stored sound. It is removed unless a record names it after all.
    const stands = await onRecord().catch(() => null);
    if (stands?.blobPath !== blobPath) await deps.store.remove(blobPath).catch(() => {});
    throw err;
  }
  if (kept) return narration;
  // Another call made a take first, and that one stands. Ours is removed, unless it is the very
  // same sound and so the very same stored file: removing that would take the one on record.
  const stands = await onRecord();
  if (stands?.blobPath !== blobPath) await deps.store.remove(blobPath).catch(() => {});
  if (!stands) throw new NarrationError("The take could not be kept.");
  return stands;
}

/** The task's own words. The script itself reaches the AI employee through its script ability, not through the task. */
const videoRequest = (script: MediaScript) => `Make the video "${script.title}" from its approved script.\nCall get_script first: it gives the script, the voice's timings and where your files are.`;

/**
 * Take back a video's task that has not started and that no video points to. It was given a
 * moment ago and has nothing to make. If a call is cut off before this, the task's own start
 * finds that no video points to it and withdraws it then (advance.ts).
 */
export const withdraw = (db: Db, taskId: string) => db.delete(aiTasks).where(and(eq(aiTasks.id, taskId), eq(aiTasks.state, "queued"), isNull(aiTasks.sessionId)));

async function giveVideoTask(deps: PostDeps, by: string, post: Post, maker: { id: string; name: string; taskBudgetCents: number }): Promise<PostResult> {
  const given = await giveTask({ db: deps.db, now: deps.now, runtimeName: deps.runtimeName }, by, { employeeId: maker.id, brief: { request: videoRequest(post.script) }, budgetCents: videoTaskCents(maker), video: true });
  if (!given.ok) return no(`The voice is ready, but the video was not started. ${given.message}`);
  const [linked] = await deps.db
    .update(aiMediaPosts)
    .set({ state: "making", videoTaskId: given.taskId, note: null, updatedAt: deps.now() })
    // Never while the provider still holds the last attempt's files: their ids are kept with the video, and a new task would lose them.
    .where(and(eq(aiMediaPosts.id, post.id), inArray(aiMediaPosts.state, ["voice", "not_made", "ready"]), isNull(aiMediaPosts.sessionFiles)))
    .returning({ id: aiMediaPosts.id })
    .catch(async (err) => {
      await withdraw(deps.db, given.taskId).catch(() => {});
      throw err;
    });
  if (!linked) {
    // Another call started it first. The task just given has nothing to make: it is withdrawn before it starts.
    await withdraw(deps.db, given.taskId);
    return { ok: true, id: post.id };
  }
  return { ok: true, id: given.taskId };
}

/**
 * Have the video made again, from the same approved script and the same voice: after a task that
 * ended without a file, or when a person wants another attempt. It is a new task, with its own
 * spending limit, given by the person who asks.
 */
export async function makeAgain(deps: PostDeps, by: string, postId: string): Promise<PostResult> {
  const post = await settleVideo(deps, postId);
  if (!post) return no("That video could not be found.");
  if (post.state === "making") return no("It is being made now.");
  if (post.state !== "not_made" && post.state !== "ready") return no("That video is not one that can be made again.");
  if (!post.narration || !post.approvedHash || scriptHash(post.script) !== post.approvedHash) return no("The script is not the one that was approved, so nothing was made. Tell the developer.");
  const tooLong = voiceProblem(post.narration);
  if (tooLong) return no(NOT_MADE[tooLong]);
  // The provider's copies of the last attempt's files are deleted when its task ends, or by the scheduled job a few minutes later.
  if (post.sessionFiles?.length) return no("The last attempt is still being tidied up. Try again in a few minutes.");
  const ready = await mayStartVideo(deps);
  if (!ready.ok) return no(ready.message);
  return giveVideoTask(deps, by, post, ready.maker);
}

/** The newest file a video has, if any. */
export async function latestFile(db: Db, postId: string): Promise<MediaFile | null> {
  const [file] = await db.select().from(aiMediaFiles).where(eq(aiMediaFiles.postId, postId)).orderBy(desc(aiMediaFiles.createdAt)).limit(1);
  return file ?? null;
}

/**
 * The file a person is shown for a video: the newest one. While a new attempt is being made it
 * is the newest from an earlier attempt, because what the task in hand has handed in so far may
 * be replaced, and its task has not ended with a checked result.
 */
export async function shownFile(db: Db, post: Pick<Post, "id" | "state" | "videoTaskId">): Promise<MediaFile | null> {
  const making = post.state === "making" && post.videoTaskId ? post.videoTaskId : null;
  const [file] = await db
    .select()
    .from(aiMediaFiles)
    .where(making ? and(eq(aiMediaFiles.postId, post.id), ne(aiMediaFiles.taskId, making)) : eq(aiMediaFiles.postId, post.id))
    .orderBy(desc(aiMediaFiles.createdAt))
    .limit(1);
  return file ?? null;
}

/**
 * Bring a video's state up to date with its task, once the task has ended. A video is `ready`
 * when the task handed in a file that our own code fetched, checked and recorded, and then
 * either ended with that result confirmed or was cut short (it reached its spending limit, was
 * stopped, or failed). A video from a task that was cut short is `ready` with a note saying so,
 * so the page can say that this may not be the last version it meant to make. Anything else is
 * `not_made`: no file, or a result the system looked at and could not confirm.
 * Returns the video as it now stands.
 */
export async function settleVideo(deps: Pick<PostDeps, "db" | "now">, postId: string): Promise<Post | null> {
  const [post] = await deps.db.select().from(aiMediaPosts).where(eq(aiMediaPosts.id, postId)).limit(1);
  if (!post || post.state !== "making" || !post.videoTaskId) return post ?? null;
  const [task] = await deps.db.select({ state: aiTasks.state }).from(aiTasks).where(eq(aiTasks.id, post.videoTaskId)).limit(1);
  // A task that is gone can make nothing.
  if (task && !isFinished(task.state)) return post;
  const [file] = task && KEEPS_ITS_VIDEO.includes(task.state) ? await deps.db.select({ id: aiMediaFiles.id }).from(aiMediaFiles).where(and(eq(aiMediaFiles.postId, post.id), eq(aiMediaFiles.taskId, post.videoTaskId))).limit(1) : [];
  const [settled] = await deps.db
    .update(aiMediaPosts)
    .set(file ? { state: "ready", note: task?.state === "done" ? null : ENDED_EARLY, updatedAt: deps.now() } : { state: "not_made", note: "no_file", updatedAt: deps.now() })
    .where(and(eq(aiMediaPosts.id, post.id), eq(aiMediaPosts.state, "making"), eq(aiMediaPosts.videoTaskId, post.videoTaskId)))
    .returning();
  return settled ?? (await deps.db.select().from(aiMediaPosts).where(eq(aiMediaPosts.id, postId)).limit(1))[0] ?? null;
}

/** Every video that is being made and has not been looked at for a while: for the scheduled job. */
export async function settleVideos(deps: Pick<PostDeps, "db" | "now">, untouchedBefore: Date): Promise<number> {
  const making = await deps.db
    .select({ id: aiMediaPosts.id })
    .from(aiMediaPosts)
    .where(and(eq(aiMediaPosts.state, "making"), lt(aiMediaPosts.updatedAt, untouchedBefore)))
    .limit(50);
  let settled = 0;
  for (const { id } of making) {
    try {
      if ((await settleVideo(deps, id))?.state !== "making") settled++;
    } catch (err) {
      console.error("[ai-team] could not settle a video", { id, err });
    }
  }
  return settled;
}

/**
 * For the scheduled job: stored video files past their date are deleted, with their music and
 * their final mix, and the record of each goes with them. A video left with no file is marked
 * as not made, with the reason, so its page says what happened and offers to make it again.
 * The approved script and its voice are kept: they are what a new attempt is made from.
 */
export async function clearOldFiles(deps: Pick<PostDeps, "db" | "now" | "store">): Promise<number> {
  const now = deps.now();
  // The longest overdue first, so one that cannot be cleared does not keep the rest waiting for ever.
  const due = await deps.db.select().from(aiMediaFiles).where(lte(aiMediaFiles.deleteAfter, now)).orderBy(asc(aiMediaFiles.deleteAfter)).limit(20);
  let cleared = 0;
  for (const file of due) {
    try {
      // The stored bytes first: a record with nothing behind it is harmless, bytes with no record would never be found again.
      for (const path of [file.blobPath, file.scorePath, file.finalPath]) if (path) await deps.store.remove(path);
      // Then the video, if this was its last file. The record goes last: while it is there, a call that was cut off is done again.
      const [other] = await deps.db.select({ id: aiMediaFiles.id }).from(aiMediaFiles).where(and(eq(aiMediaFiles.postId, file.postId), ne(aiMediaFiles.id, file.id))).limit(1);
      if (!other) await deps.db.update(aiMediaPosts).set({ state: "not_made", note: "file_deleted", updatedAt: now }).where(and(eq(aiMediaPosts.id, file.postId), eq(aiMediaPosts.state, "ready")));
      await deps.db.delete(aiMediaFiles).where(eq(aiMediaFiles.id, file.id));
      cleared++;
    } catch (err) {
      console.error("[ai-team] could not clear an old video file", { id: file.id, err });
    }
  }
  return cleared;
}
