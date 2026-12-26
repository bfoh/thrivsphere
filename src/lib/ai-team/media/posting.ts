import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, lt, lte, sql } from "drizzle-orm";
import { aiMediaFiles, aiMediaOutputs, aiMediaPosts, auditLog, users } from "@/db/schema";
import { ForbiddenError, can, type Actor } from "@/lib/authz";
import { POSTING } from "../config";
import type { Db } from "../context";
import { nameOf } from "../person-name";
import { DAY_MS } from "../rules";
import { readSettings, saveSettings } from "../settings";
import { approvedKit } from "../tools/brand-kit";
import { captionProblemsFor, parseCaption, type CaptionKey } from "./captions";
import { PLATFORM_NAME, POST_PLATFORMS, PostError, VISIBILITIES, type Http, type PostPlatform, type Posted, type SendingPlatform, type Visibility } from "./platforms/types";
import type { Platforms } from "./platforms";
import { shownFile } from "./posts";
import type { FileStore } from "./store";
import { no, scriptFacts, type PostResult } from "./write";

/**
 * Posting a finished video.
 *
 *   approve ──▶ approved ──at its time──▶ sending ──▶ sent
 *                  │                         ├─▶ failed   (it is not out: a person may try again)
 *                  └─▶ cancelled             └─▶ unsure   (it may be out: a person looks and says)
 *
 * No AI employee has any part in this. The founder or an admin approves one exact file and exact words for
 * one platform; the row keeps a copy of all of it with one fingerprint over the whole. Just
 * before sending, the stored file is read and its fingerprint worked out again: if anything is
 * not what was approved, nothing goes out. A row leaves `approved` once, by a guarded change, so
 * two runs at the same moment cannot both send it, and no code moves one from `sending` back.
 *
 * TikTok is posted by hand: its row waits in `approved` until a person says they have posted it.
 */

export type Output = typeof aiMediaOutputs.$inferSelect;

export type PostedNotice = { postId: string; title: string; platform: PostPlatform; outcome: "sent" | "failed" | "unsure"; url: string | null; approvedBy: string | null };

export type PostingDeps = {
  db: Db;
  now: () => Date;
  store: FileStore;
  platforms: Platforms;
  http: Http;
  sleep: (ms: number) => Promise<void>;
  /** Tells staff what went out, or did not. */
  notify: (notice: PostedNotice) => Promise<void>;
};

const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const HELD = ["approved", "sending", "unsure"];
/** The states in which a post counts towards the week's limit: on its way, out, or possibly out. */
const COUNTS = [...HELD, "sent", "handed_over"];

/** One fingerprint over everything a person approves. */
export const approvalHash = (o: Pick<Output, "postId" | "platform" | "account" | "fileSha256" | "caption" | "title" | "visibility" | "aiLabel">) =>
  sha(JSON.stringify([o.postId, o.platform, o.account, o.fileSha256, o.caption, o.title, o.visibility, o.aiLabel]));

/** Whether one more post at `at` would put more than `cap` into some stretch of seven days. */
export function overWeeklyCap(times: Date[], at: Date, cap: number): boolean {
  const near = [...times, at].map((t) => t.getTime()).filter((t) => Math.abs(t - at.getTime()) < 7 * DAY_MS);
  return near.some((from) => from <= at.getTime() && near.filter((t) => t >= from && t < from + 7 * DAY_MS).length > cap);
}

export type ApproveInput = {
  postId: string;
  /** Of the file as the person watched it. */
  fileSha: string;
  /** The platforms ticked, each with the words as the person last read them. */
  platforms: { platform: string; caption: string; title?: string }[];
  visibility?: string;
  /** Null: now. */
  sendAt: Date | null;
};

/** When each post on a platform that counts towards the limit went out, or will. One that is still waiting past its time, as one for TikTok can be, goes out today at the earliest. */
async function countedPosts(db: Db, platform: PostPlatform, now: Date) {
  const rows = await db
    .select({ id: aiMediaOutputs.id, postId: aiMediaOutputs.postId, state: aiMediaOutputs.state, sha: aiMediaOutputs.fileSha256, sendAt: aiMediaOutputs.sendAt, sentAt: aiMediaOutputs.sentAt })
    .from(aiMediaOutputs)
    .where(and(eq(aiMediaOutputs.platform, platform), inArray(aiMediaOutputs.state, COUNTS)));
  return rows.map((r) => ({ ...r, at: r.sentAt ?? (r.state === "approved" && r.sendAt < now ? now : r.sendAt) }));
}

/** The words for one platform, checked against today's prices, published number and brand kit. */
async function wordsProblems(db: Db, platform: PostPlatform, caption: string, title: string | null): Promise<string[]> {
  const [facts, kit] = await Promise.all([scriptFacts(db), approvedKit(db)]);
  const all = { ...facts, hashtags: kit.hashtags };
  return [...(title === null ? [] : captionProblemsFor("youtubeTitle", title, all)), ...captionProblemsFor(platform as CaptionKey, caption, all)];
}

/**
 * Approve a finished video for the platforms ticked. Either every one of them is approved or none
 * is. Nothing is sent here.
 */
export async function approvePosting(deps: PostingDeps, actor: Actor, input: ApproveInput): Promise<PostResult & { ids?: string[] }> {
  if (!can(actor, "aiteam:publish")) throw new ForbiddenError();
  const { db } = deps;
  const now = deps.now();
  const settings = await readSettings(db);
  if (settings.stoppedAt) return no("All AI employees are stopped, so nothing can be posted.");

  const chosen = POST_PLATFORMS.flatMap((p) => input.platforms.filter((i) => i.platform === p).slice(0, 1).map((i) => ({ ...i, platform: p })));
  if (!chosen.length || chosen.length !== input.platforms.length) return no("Choose at least one place to post it.");
  for (const { platform } of chosen) {
    if (!deps.platforms.on.includes(platform)) return no(`Posting to ${PLATFORM_NAME[platform]} is not switched on.`);
    if (platform !== "tiktok" && !deps.platforms.adapters[platform]) return no(`${PLATFORM_NAME[platform]} is not connected yet. Tell the developer.`);
  }
  const visibility = VISIBILITIES.find((v) => v === input.visibility) ?? null;
  if (chosen.some((c) => c.platform === "youtube") && !visibility) return no("Choose who can see it on YouTube.");

  const sendAt = input.sendAt ?? now;
  if (sendAt.getTime() < now.getTime() - 60_000) return no("That time has passed. Choose a later one.");
  if (sendAt.getTime() > now.getTime() + POSTING.daysAhead * DAY_MS) return no(`Choose a time within the next ${POSTING.daysAhead} days.`);

  const [post] = await db.select().from(aiMediaPosts).where(eq(aiMediaPosts.id, input.postId)).limit(1);
  if (!post) return no("That video could not be found.");
  if (post.state !== "ready") return no("Only a finished video can be posted.");
  const file = await shownFile(db, post);
  if (!file?.finalPath || !file.finalSha256) return no("The final sound mix has not been done, so this is not the finished video yet.");
  if (file.finalSha256 !== input.fileSha) return no("The video has changed since you opened this page. Watch it again, then approve it.");
  const bytes = await deps.store.get(file.finalPath);
  if (!bytes || sha(bytes) !== file.finalSha256) return no("The stored file is not the one that was checked, so nothing was approved. Tell the developer.");

  const problems: string[] = [];
  const rows: (typeof aiMediaOutputs.$inferInsert)[] = [];
  for (const c of chosen) {
    const caption = parseCaption(c.platform, c.caption);
    const title = c.platform === "youtube" ? parseCaption("youtubeTitle", c.title ?? "") : null;
    if (!caption.ok || (title && !title.ok)) {
      if (title && !title.ok) problems.push(title.message);
      if (!caption.ok) problems.push(caption.message);
      continue;
    }
    problems.push(...(await wordsProblems(db, c.platform, caption.text, title?.text ?? null)));
    const what = {
      postId: post.id,
      platform: c.platform,
      account: c.platform === "tiktok" ? null : deps.platforms.adapters[c.platform]!.account,
      fileSha256: file.finalSha256,
      caption: caption.text,
      title: title?.text ?? null,
      visibility: c.platform === "youtube" ? visibility : null,
      // Every voice there is today is a ready-made AI voice, so every post is labelled.
      aiLabel: true,
    };
    rows.push({ ...what, fileId: file.id, approvedHash: approvalHash(what), approvedBy: actor.userId, approvedAt: now, sendAt, state: "approved", createdAt: now, updatedAt: now });
  }
  if (problems.length) return no("The words to post cannot be used as they stand.", problems);

  for (const { platform } of chosen) {
    const name = PLATFORM_NAME[platform];
    const earlier = await countedPosts(db, platform, now);
    const same = earlier.filter((e) => e.postId === post.id);
    if (same.some((e) => HELD.includes(e.state))) return no(`This video is already on its way to ${name}, or waiting for you to check whether it went.`);
    if (same.some((e) => e.sha === file.finalSha256)) return no(`This video has already been posted on ${name}.`);
    if (overWeeklyCap(earlier.map((e) => e.at), sendAt, settings.weeklyPostsCap)) return no(`That would be more than ${settings.weeklyPostsCap} ${settings.weeklyPostsCap === 1 ? "post" : "posts"} on ${name} in seven days, which is the limit you set. Choose another time, or change the limit on the Videos page.`);
  }

  // The file has to last until after the post goes out. Done first: a file kept too long is harmless.
  await keepUntil(db, file.id, new Date(sendAt.getTime() + 7 * DAY_MS));
  const made = await db.insert(aiMediaOutputs).values(rows).onConflictDoNothing().returning({ id: aiMediaOutputs.id });
  const ids = made.map((m) => m.id);
  const takeBack = () => db.delete(aiMediaOutputs).where(and(inArray(aiMediaOutputs.id, ids), eq(aiMediaOutputs.state, "approved")));
  if (made.length !== rows.length) {
    // Two approvals at the same moment. The other one stands, and this one takes back whatever it added.
    if (made.length) await takeBack();
    return no("It was approved a moment ago from another page. Open this page again to see it.");
  }
  // Stop all may have been pressed while this was working. What was just approved must not outlive it.
  if ((await readSettings(db)).stoppedAt) {
    await cancelApproved(db, deps.now());
    return no("All AI employees are stopped, so nothing can be posted.");
  }
  // Another video may have been approved at the same moment, each counting without the other. Whoever
  // sees both takes their own back: at worst both do, and a person approves one again.
  for (const { platform } of chosen) {
    const others = (await countedPosts(db, platform, now)).filter((o) => !ids.includes(o.id));
    if (!overWeeklyCap(others.map((o) => o.at), sendAt, settings.weeklyPostsCap)) continue;
    await takeBack();
    return no(`Another video was approved for ${PLATFORM_NAME[platform]} at the same moment, and both together would be over the limit you set. Open this page again and approve the one you want.`);
  }
  return { ok: true, id: post.id, ids };
}

const keepUntil = (db: Db, fileId: string, until: Date) =>
  db
    .update(aiMediaFiles)
    .set({ deleteAfter: until })
    .where(and(eq(aiMediaFiles.id, fileId), lt(aiMediaFiles.deleteAfter, until)));

/** A posted video's file is kept longer. Done before the post is recorded as out, so that a call cut off in between cannot lose it: a file kept too long is harmless. */
async function keepPosted(db: Db, outputId: string, now: Date) {
  const [row] = await db.select({ fileId: aiMediaOutputs.fileId }).from(aiMediaOutputs).where(eq(aiMediaOutputs.id, outputId)).limit(1);
  if (row?.fileId) await keepUntil(db, row.fileId, new Date(now.getTime() + POSTING.keepDays * DAY_MS));
}

const STOPPED_NOTE = "Everything was stopped before it went out.";
/** Left on a post that was already on its way when everything was stopped. It stays there after the team is started again, so the post is still held back. */
const STOPPED_ON_THE_WAY = "Everything was stopped while this was on its way. It is held back if it has not gone out yet.";

/**
 * Stop all: every post that has not started to go out is withdrawn, and one that is on its way is
 * marked, so that it goes no further. Starting again does not bring one back. The withdrawing comes
 * first: a post then either was withdrawn, or had already been taken and gets the mark.
 */
export async function cancelApproved(db: Db, at: Date): Promise<number> {
  const gone = await db.update(aiMediaOutputs).set({ state: "cancelled", error: STOPPED_NOTE, updatedAt: at }).where(eq(aiMediaOutputs.state, "approved")).returning({ id: aiMediaOutputs.id });
  await db.update(aiMediaOutputs).set({ error: STOPPED_ON_THE_WAY, updatedAt: at }).where(eq(aiMediaOutputs.state, "sending"));
  return gone.length;
}

/** Withdraw one post that has not started to go out. Open to anyone who may stop the AI team. */
export async function cancelPosting(deps: Pick<PostingDeps, "db" | "now">, actor: Actor, id: string): Promise<PostResult> {
  if (!can(actor, "aiteam:stop")) throw new ForbiddenError();
  const [gone] = await deps.db
    .update(aiMediaOutputs)
    .set({ state: "cancelled", error: null, updatedAt: deps.now() })
    .where(and(eq(aiMediaOutputs.id, id), eq(aiMediaOutputs.state, "approved")))
    .returning({ postId: aiMediaOutputs.postId });
  return gone ? { ok: true, id: gone.postId } : no("It is too late to cancel: it has already started to go out, or was cancelled.");
}

/** Try a post that failed again, now. It is approved afresh, with every check, by the person who presses the button. */
export async function tryPostingAgain(deps: PostingDeps, actor: Actor, id: string): ReturnType<typeof approvePosting> {
  if (!can(actor, "aiteam:publish")) throw new ForbiddenError();
  const [old] = await deps.db.select().from(aiMediaOutputs).where(eq(aiMediaOutputs.id, id)).limit(1);
  if (!old || old.state !== "failed") return no("That post is not one that can be tried again.");
  return approvePosting(deps, actor, { postId: old.postId, fileSha: old.fileSha256, platforms: [{ platform: old.platform, caption: old.caption, title: old.title ?? undefined }], visibility: old.visibility ?? undefined, sendAt: null });
}

const LINK_HOSTS: Record<PostPlatform, string[]> = { instagram: ["instagram.com"], facebook: ["facebook.com", "fb.watch"], youtube: ["youtube.com", "youtu.be"], tiktok: ["tiktok.com"] };

/** A link a person pastes: null when they left it empty, or false when it is not one of that platform's. */
export function postLink(platform: PostPlatform, given: string): string | null | false {
  const raw = given.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const own = LINK_HOSTS[platform].some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
    return url.protocol === "https:" && own && raw.length <= 500 ? url.toString() : false;
  } catch {
    return false;
  }
}

/** A person has posted the video on TikTok by hand. */
export async function markHandedOver(deps: Pick<PostingDeps, "db" | "now">, actor: Actor, id: string, link: string): Promise<PostResult> {
  if (!can(actor, "aiteam:publish")) throw new ForbiddenError();
  const url = postLink("tiktok", link);
  if (url === false) return no("That is not a link to TikTok. Paste the post's own link, or leave it empty.");
  const now = deps.now();
  await keepPosted(deps.db, id, now);
  const [done] = await deps.db
    .update(aiMediaOutputs)
    .set({ state: "handed_over", remoteUrl: url, sentAt: now, updatedAt: now })
    .where(and(eq(aiMediaOutputs.id, id), eq(aiMediaOutputs.platform, "tiktok"), eq(aiMediaOutputs.state, "approved")))
    .returning({ postId: aiMediaOutputs.postId });
  if (!done) return no("That post was already marked, or was cancelled.");
  return { ok: true, id: done.postId };
}

/** A person has looked at the platform and says whether a post the system was not sure of is there. */
export async function settleUnsure(deps: Pick<PostingDeps, "db" | "now">, actor: Actor, id: string, there: boolean, link: string): Promise<PostResult> {
  if (!can(actor, "aiteam:publish")) throw new ForbiddenError();
  const [row] = await deps.db.select().from(aiMediaOutputs).where(eq(aiMediaOutputs.id, id)).limit(1);
  if (!row) return no("That post could not be found.");
  const platform = row.platform as PostPlatform;
  const url = there ? postLink(platform, link) : null;
  if (url === false) return no(`That is not a link to ${PLATFORM_NAME[platform]}. Paste the post's own link, or leave it empty.`);
  const now = deps.now();
  if (there) await keepPosted(deps.db, id, now);
  const [done] = await deps.db
    .update(aiMediaOutputs)
    .set(there ? { state: "sent", remoteUrl: url ?? row.remoteUrl, sentAt: row.startedAt ?? now, error: null, updatedAt: now } : { state: "failed", error: `A person looked, and it was not on ${PLATFORM_NAME[platform]}.`, updatedAt: now })
    .where(and(eq(aiMediaOutputs.id, id), eq(aiMediaOutputs.state, "unsure")))
    .returning({ postId: aiMediaOutputs.postId });
  if (!done) return no("That post was already settled.");
  return { ok: true, id: done.postId };
}

/** Set how many videos may go out on each platform in any seven days. */
export async function setWeeklyCap(deps: Pick<PostingDeps, "db" | "now">, actor: Actor, given: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!can(actor, "aiteam:manage")) throw new ForbiddenError();
  const cap = /^\d{1,2}$/.test(given.trim()) ? Number(given) : NaN;
  if (!(cap >= 1 && cap <= POSTING.weeklyMost)) return { ok: false, message: `Give a whole number from 1 to ${POSTING.weeklyMost}.` };
  await saveSettings(deps.db, { weeklyPostsCap: cap }, deps.now());
  return { ok: true };
}

/** Send one approved post, if it is due and nothing else has taken it. Returns how it ended, or null when there was nothing to do. */
export async function sendOne(deps: PostingDeps, id: string): Promise<Output["state"] | null> {
  const { db } = deps;
  const began = Date.now();
  if ((await readSettings(db)).stoppedAt) return null;
  // Taken here, once. Whoever does not get the row back does nothing.
  const [row] = await db
    .update(aiMediaOutputs)
    .set({ state: "sending", startedAt: deps.now(), error: null, updatedAt: deps.now() })
    .where(and(eq(aiMediaOutputs.id, id), eq(aiMediaOutputs.state, "approved"), lte(aiMediaOutputs.sendAt, deps.now()), sql`${aiMediaOutputs.platform} <> 'tiktok'`))
    .returning();
  if (!row) return null;
  const platform = row.platform as SendingPlatform;
  const name = PLATFORM_NAME[platform];

  let posted: Posted;
  try {
    const stop = (why: string) => new PostError("not_posted", `${why} Nothing was posted.`);
    if (deps.now().getTime() - row.sendAt.getTime() > POSTING.lateHours * 3_600_000) throw stop(`It could not go out within ${POSTING.lateHours} hours of its time.`);
    if (!deps.platforms.on.includes(platform)) throw stop(`Posting to ${name} was switched off.`);
    const adapter = deps.platforms.adapters[platform];
    if (!adapter) throw stop(`${name} is not connected. Tell the developer.`);
    if (adapter.account !== row.account) throw stop(`The ${name} account is not the one it was approved for.`);
    if (approvalHash(row) !== row.approvedHash) throw stop("What is stored is not what was approved.");
    const [file] = row.fileId ? await db.select({ path: aiMediaFiles.finalPath }).from(aiMediaFiles).where(eq(aiMediaFiles.id, row.fileId)).limit(1) : [];
    const bytes = file?.path ? await deps.store.get(file.path) : null;
    if (!bytes) throw stop("The video file is no longer stored.");
    if (sha(bytes) !== row.fileSha256) throw stop("The stored file is not the one that was approved.");
    // A price or the published number can have changed since it was approved.
    const problems = await wordsProblems(db, platform, row.caption, row.title);
    if (problems.length) throw stop(`The words no longer pass the checks. ${problems[0]}`);

    posted = await adapter
      .send(
        { bytes, caption: row.caption, title: row.title, visibility: row.visibility as Visibility | null, aiLabel: row.aiLabel },
        { http: deps.http, sleep: deps.sleep, clock: Date.now, until: began + POSTING.sendMs, goOn: () => mayGoOn(db, id) }
      )
      .catch((err) => {
        if (err instanceof PostError) throw err;
        // A fault in our own code, at a point nobody can name from here: it may have gone.
        console.error("[ai-team] a post ended in a fault", { id, platform, what: err instanceof Error ? err.name : "error" });
        throw new PostError("unsure", "Something went wrong while it was being posted.");
      });
  } catch (err) {
    // A fault before the platform was asked anything is not a post.
    const problem = err instanceof PostError ? err : new PostError("not_posted", "Something went wrong before it was sent. Nothing was posted.");
    if (!(err instanceof PostError)) console.error("[ai-team] a post could not be prepared", { id, platform, err });
    if (problem.kind === "stopped") return finish(deps, row, { state: "cancelled", error: STOPPED_NOTE });
    return finish(deps, row, { state: problem.kind === "unsure" ? "unsure" : "failed", error: problem.message.slice(0, 500) });
  }

  // It is out. Nothing from here may say that it is not: a post recorded as failed can be sent again.
  const ending: Ending = { state: "sent", remoteId: posted.remoteId, remoteUrl: posted.url, sentAt: deps.now(), error: null };
  for (let tries = 1; ; tries++) {
    try {
      return await finish(deps, row, ending);
    } catch (err) {
      console.error("[ai-team] a post is out and could not be recorded", { id, platform, remoteId: posted.remoteId, tries, what: err instanceof Error ? err.name : "error" });
      // Left as it is, it is put in front of a person as one to check, and is never sent again by itself.
      if (tries === 3) return "sending";
      await deps.sleep(tries * 1_000);
    }
  }
}

/** Whether a post on its way may still be made public: nothing is stopped now, and nothing was stopped since it set off. */
async function mayGoOn(db: Db, id: string): Promise<boolean> {
  if ((await readSettings(db)).stoppedAt) return false;
  const [row] = await db.select({ state: aiMediaOutputs.state, error: aiMediaOutputs.error }).from(aiMediaOutputs).where(eq(aiMediaOutputs.id, id)).limit(1);
  return row?.state === "sending" && !row.error;
}

type Ending = { state: "sent" | "failed" | "unsure" | "cancelled" } & Partial<Pick<Output, "remoteId" | "remoteUrl" | "sentAt" | "error">>;

/** Record how a send ended, and tell staff. */
async function finish(deps: PostingDeps, row: Output, ending: Ending): Promise<Output["state"]> {
  const { db } = deps;
  const now = deps.now();
  if (ending.state === "sent") await keepPosted(db, row.id, now);
  const [kept] = await db
    .update(aiMediaOutputs)
    .set({ ...ending, updatedAt: now })
    .where(and(eq(aiMediaOutputs.id, row.id), eq(aiMediaOutputs.state, "sending")))
    .returning({ id: aiMediaOutputs.id });
  if (!kept) return (await db.select({ state: aiMediaOutputs.state }).from(aiMediaOutputs).where(eq(aiMediaOutputs.id, row.id)).limit(1))[0]?.state ?? ending.state;
  // From here the post's record is right. Nothing below may change how it ended.
  const after = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      console.error(`[ai-team] a post was recorded, but ${what} failed`, { id: row.id, err });
    }
  };
  const name = PLATFORM_NAME[row.platform as PostPlatform];
  const did = { sent: `posted a video to ${name}`, failed: `could not post a video to ${name}`, unsure: `could not tell whether a video was posted to ${name}`, cancelled: `held back a video from ${name}` }[ending.state];
  // The system did it, on a named person's approval: no one is shown as having pressed anything.
  await after("the audit row", () => db.insert(auditLog).values({ actorId: null, approvedBy: row.approvedBy, action: "update", entity: "ai_media_outputs", entityId: row.id, detail: did }));
  const { state } = ending;
  if (state !== "cancelled")
    await after("telling staff", async () => {
      const [post] = await db.select({ title: aiMediaPosts.title }).from(aiMediaPosts).where(eq(aiMediaPosts.id, row.postId)).limit(1);
      const [by] = row.approvedBy ? await db.select({ name: nameOf(users) }).from(users).where(eq(users.id, row.approvedBy)).limit(1) : [];
      await deps.notify({ postId: row.postId, title: post?.title ?? "A video", platform: row.platform as PostPlatform, outcome: state, url: ending.remoteUrl ?? null, approvedBy: by?.name ?? null });
    });
  return state;
}

export type SendRun = { sent: number; failed: number; unsure: number; cancelled: number };

/**
 * The scheduled job: what is due, one at a time, the longest due first. A new one is started only
 * early in the run, so that each has the time it needs. Before that, any send that was cut off is
 * put in front of a person; it is never sent again from here.
 */
export async function sendDue(deps: PostingDeps): Promise<SendRun> {
  const { db } = deps;
  const began = Date.now();
  const run: SendRun = { sent: 0, failed: 0, unsure: 0, cancelled: 0 };
  const count = (state: string | null) => {
    if (state && state in run) run[state as keyof SendRun]++;
  };

  const cutOff = await db
    .select()
    .from(aiMediaOutputs)
    .where(and(eq(aiMediaOutputs.state, "sending"), lt(aiMediaOutputs.startedAt, new Date(deps.now().getTime() - POSTING.cutOffMinutes * 60_000))));
  for (const row of cutOff) count(await finish(deps, row, { state: "unsure", error: "The system was cut off while it was posting this." }));

  if ((await readSettings(db)).stoppedAt) {
    run.cancelled += await cancelApproved(db, deps.now());
    return run;
  }
  const due = await db
    .select({ id: aiMediaOutputs.id })
    .from(aiMediaOutputs)
    .where(and(eq(aiMediaOutputs.state, "approved"), lte(aiMediaOutputs.sendAt, deps.now()), sql`${aiMediaOutputs.platform} <> 'tiktok'`))
    .orderBy(asc(aiMediaOutputs.sendAt), asc(aiMediaOutputs.createdAt))
    .limit(POSTING.perRun);
  for (const { id } of due) {
    if (Date.now() - began > POSTING.startWithinMs) break;
    count(await sendOne(deps, id));
  }
  return run;
}

/** Every post of one video, the newest first, leaving out a failed or cancelled one that a later one on the same platform has replaced. */
export async function outputsOf(db: Db, postId: string): Promise<Output[]> {
  const rows = await db.select().from(aiMediaOutputs).where(eq(aiMediaOutputs.postId, postId)).orderBy(desc(aiMediaOutputs.createdAt), asc(aiMediaOutputs.platform));
  return rows.filter((r) => !["failed", "cancelled"].includes(r.state) || !rows.some((o) => o.platform === r.platform && o.createdAt > r.createdAt));
}

/** Videos with a post that is waiting for a person: one to check, one that failed, or one to put on TikTok. */
export async function postsNeedingSomeone(db: Db, now: Date): Promise<{ postId: string; title: string; platform: PostPlatform; state: string }[]> {
  const rows = await db
    .select({ postId: aiMediaOutputs.postId, title: aiMediaPosts.title, platform: aiMediaOutputs.platform, state: aiMediaOutputs.state })
    .from(aiMediaOutputs)
    .innerJoin(aiMediaPosts, eq(aiMediaPosts.id, aiMediaOutputs.postId))
    .where(
      sql`${eq(aiMediaOutputs.state, "unsure")} or ${and(eq(aiMediaOutputs.state, "approved"), eq(aiMediaOutputs.platform, "tiktok"), lte(aiMediaOutputs.sendAt, now))} or ${and(eq(aiMediaOutputs.state, "failed"), gt(aiMediaOutputs.updatedAt, new Date(now.getTime() - 3 * DAY_MS)), sql`not exists (select 1 from ai_media_outputs later where later.post_id = ${aiMediaOutputs.postId} and later.platform = ${aiMediaOutputs.platform} and later.created_at > ${aiMediaOutputs.createdAt})`)}`
    )
    .orderBy(asc(aiMediaOutputs.sendAt))
    .limit(20);
  return rows.map((r) => ({ ...r, platform: r.platform as PostPlatform }));
}
