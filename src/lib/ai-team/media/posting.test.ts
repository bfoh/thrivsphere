import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { ForbiddenError, type Actor } from "@/lib/authz";
import { startAgain, stopAll } from "../stop";
import { aiWorld } from "../testing/setup";
import { approvePosting, cancelPosting, markHandedOver, outputsOf, overWeeklyCap, postLink, postsNeedingSomeone, sendDue, sendOne, setWeeklyCap, settleUnsure, tryPostingAgain, type ApproveInput, type PostedNotice, type PostingDeps } from "./posting";
import { PostError, type Adapter, type Outgoing, type SendingPlatform } from "./platforms/types";
import { clearOldFiles } from "./posts";
import { scriptHash } from "./script";
import { TEST_CAPTIONS, TEST_SCRIPT, cutOffDb } from "./testing";

const DAY = 86_400_000;
const FILM = Buffer.from("a finished film");
const FILM_SHA = createHash("sha256").update(FILM).digest("hex");

describe("posting a finished video", () => {
  let w: Awaited<ReturnType<typeof aiWorld>>;
  let deps: PostingDeps;
  let dana: Actor;
  let notices: PostedNotice[];
  let sent: { platform: string; out: Outgoing }[];
  /** What each platform does next. By default it posts. */
  let next: Partial<Record<SendingPlatform, Adapter["send"]>>;

  const adapter = (platform: SendingPlatform): Adapter => ({
    account: `${platform}-account`,
    send: async (out, tools) => {
      if (next[platform]) return next[platform]!(out, tools);
      sent.push({ platform, out });
      return { remoteId: `${platform}-1`, url: `https://example.test/${platform}` };
    },
  });

  /** A video that has been made and mixed, as the page would show it. */
  const video = async (film = FILM) => {
    const s = w.schema;
    const hired = await w.hire();
    const task = await w.give(hired);
    const script = { ...TEST_SCRIPT, scenes: TEST_SCRIPT.scenes.map((x, i) => ({ ...x, id: `s${i + 1}` })) } as never;
    const [post] = await w.db.insert(s.aiMediaPosts).values({ title: "The small print", script, scriptHash: scriptHash(script), state: "ready", captions: TEST_CAPTIONS, videoTaskId: task.id }).returning();
    const sha256 = createHash("sha256").update(film).digest("hex");
    const path = `ai-media/${post.id}/final.mp4`;
    await w.store.put(path, film, "video/mp4");
    const [file] = await w.db
      .insert(s.aiMediaFiles)
      .values({ postId: post.id, taskId: task.id, shape: "9x16", blobPath: `ai-media/${post.id}/made.mp4`, sha256: "made", bytes: 1, millis: 31_000, width: 1080, height: 1920, scorePath: `ai-media/${post.id}/score.wav`, finalPath: path, finalSha256: sha256, finalBytes: film.length, checks: { format: [], score: true }, deleteAfter: new Date(w.clock.now.getTime() + 30 * DAY) })
      .returning();
    return { post, file, path, sha256 };
  };
  const words = (platform: string) => ({ platform, caption: platform === "youtube" ? TEST_CAPTIONS.youtube : TEST_CAPTIONS.instagram, title: platform === "youtube" ? TEST_CAPTIONS.youtubeTitle : undefined });
  const ask = (v: { post: { id: string }; sha256: string }, platforms: string[], o: Partial<ApproveInput> = {}): ApproveInput => ({ postId: v.post.id, fileSha: v.sha256, platforms: platforms.map(words), visibility: "private", sendAt: null, ...o });
  const approve = async (...args: Parameters<typeof ask>) => {
    const out = await approvePosting(deps, dana, ask(...args));
    assert.ok(out.ok, out.ok ? "" : [out.message, ...(out.problems ?? [])].join(" "));
    return out.ids!;
  };
  const says = async (input: ApproveInput, message: RegExp) => {
    const out = await approvePosting(deps, dana, input);
    assert.ok(!out.ok);
    assert.match([out.message, ...(out.problems ?? [])].join(" "), message);
  };
  const row = async (id: string) => (await w.db.select().from(w.schema.aiMediaOutputs).where(eq(w.schema.aiMediaOutputs.id, id)))[0];
  const count = async () => (await w.db.select().from(w.schema.aiMediaOutputs)).length;
  const later = (ms: number) => new Date(w.clock.now.getTime() + ms);

  beforeEach(async () => {
    w = await aiWorld();
    dana = await w.staff("dana", "founder");
    [notices, sent, next] = [[], [], {}];
    deps = {
      db: w.db,
      now: w.ctx.now,
      store: w.store,
      platforms: { on: ["instagram", "facebook", "youtube", "tiktok"], adapters: { instagram: adapter("instagram"), facebook: adapter("facebook"), youtube: adapter("youtube") } },
      http: async () => assert.fail("no test reaches a platform"),
      sleep: async () => {},
      notify: async (n) => void notices.push(n),
    };
  });

  it("sends exactly what was approved, once, records who approved it and tells staff", async () => {
    const v = await video();
    const ids = await approve(v, ["instagram", "youtube"]);
    assert.deepEqual(await Promise.all([sendDue(deps), sendDue(deps)]).then((runs) => runs.reduce((n, r) => n + r.sent, 0)), 2);
    assert.equal((await sendDue(deps)).sent, 0);
    assert.deepEqual(sent.map((s) => s.platform).sort(), ["instagram", "youtube"]);
    const yt = sent.find((s) => s.platform === "youtube")!.out;
    assert.deepEqual([yt.title, yt.caption, yt.visibility, yt.aiLabel, yt.bytes.equals(FILM)], [TEST_CAPTIONS.youtubeTitle, TEST_CAPTIONS.youtube, "private", true, true]);
    const done = await row(ids[0]);
    assert.deepEqual([done.state, done.approvedBy, done.fileSha256, done.remoteUrl], ["sent", dana.userId, FILM_SHA, `https://example.test/${done.platform}`]);
    assert.deepEqual(notices.map((n) => [n.outcome, n.approvedBy]), [["sent", "dana"], ["sent", "dana"]]);
    const audits = (await w.db.select().from(w.schema.auditLog)).filter((a) => a.entity === "ai_media_outputs");
    assert.deepEqual(audits.map((a) => [a.actorId, a.approvedBy]), [[null, dana.userId], [null, dana.userId]]);
    // The file is kept 90 days from the day it was posted, and the record outlives it.
    w.pass(89 * 24 * 60);
    assert.equal(await clearOldFiles(deps), 0);
    w.pass(2 * 24 * 60);
    assert.equal(await clearOldFiles(deps), 1);
    assert.deepEqual([(await row(ids[0])).state, (await row(ids[0])).fileId], ["sent", null]);
  });

  it("lets an admin approve a post, in their own name, but not change the weekly limit", async () => {
    const v = await video();
    const lou = await w.staff("lou", "admin");
    const out = await approvePosting(deps, lou, ask(v, ["facebook"]));
    assert.ok(out.ok);
    assert.equal((await sendDue(deps)).sent, 1);
    const [done] = await w.db.select().from(w.schema.aiMediaOutputs);
    assert.deepEqual([done.state, done.approvedBy], ["sent", lou.userId]);
    await assert.rejects(setWeeklyCap(deps, lou, "5"), ForbiddenError);
  });

  it("lets nobody else approve, and does nothing while posting is off", async () => {
    const v = await video();
    for (const role of ["supervisor", "practitioner", "client"] as const) {
      const other = await w.staff(role, role);
      await assert.rejects(approvePosting(deps, other, ask(v, ["instagram"])), ForbiddenError);
      await assert.rejects(tryPostingAgain(deps, other, v.post.id), ForbiddenError);
      await assert.rejects(markHandedOver(deps, other, v.post.id, ""), ForbiddenError);
      await assert.rejects(settleUnsure(deps, other, v.post.id, true, ""), ForbiddenError);
      await assert.rejects(setWeeklyCap(deps, other, "5"), ForbiddenError);
    }
    deps.platforms = { on: [], adapters: {} };
    await says(ask(v, ["instagram"]), /not switched on/);
    await says(ask(v, ["tiktok"]), /not switched on/);
    deps.platforms = { on: ["facebook"], adapters: {} };
    await says(ask(v, ["facebook"]), /not connected yet/);
    assert.equal(await count(), 0);
  });

  it("approves nothing when the video, the words or the time are not right", async () => {
    const v = await video();
    await says(ask(v, []), /at least one place/);
    await says(ask(v, ["instagram"], { fileSha: "another" }), /changed since you opened/);
    await says(ask(v, ["youtube"], { visibility: "" }), /who can see it/);
    await says(ask(v, ["instagram"], { sendAt: later(-3_600_000) }), /has passed/);
    await says(ask(v, ["instagram"], { sendAt: later(40 * DAY) }), /within the next 28 days/);
    // One platform's words breaking a rule holds back every platform ticked.
    await says(ask(v, ["instagram"], { platforms: [words("instagram"), { platform: "facebook", caption: "We guarantee you will feel better." }] }), /Facebook: it/);
    await says(ask(v, ["instagram"], { platforms: [{ platform: "instagram", caption: "  " }] }), /Instagram: write something/);
    await w.store.put(v.path, Buffer.from("another film"), "video/mp4");
    await says(ask(v, ["instagram"]), /not the one that was checked/);
    await w.db.update(w.schema.aiMediaFiles).set({ finalPath: null, finalSha256: null });
    await says(ask(v, ["instagram"]), /final sound mix has not been done/);
    assert.equal(await count(), 0);
  });

  it("does not send when the file, the words, the account or the setting is not what was approved", async () => {
    const s = w.schema;
    const breaks: [RegExp, (v: Awaited<ReturnType<typeof video>>, id: string) => Promise<unknown> | unknown][] = [
      [/stored file is not the one/, (v) => w.store.put(v.path, Buffer.from("swapped"), "video/mp4")],
      [/not what was approved/, (_v, id) => w.db.update(s.aiMediaOutputs).set({ caption: "Other words" }).where(eq(s.aiMediaOutputs.id, id))],
      [/not what was approved/, (_v, id) => w.db.update(s.aiMediaOutputs).set({ aiLabel: false }).where(eq(s.aiMediaOutputs.id, id))],
      [/account is not the one/, () => (deps.platforms.adapters.instagram = { ...adapter("instagram"), account: "someone else" })],
      [/switched off/, () => (deps.platforms = { on: [], adapters: {} })],
      [/no longer stored/, (v) => w.store.remove(v.path)],
      [/within 6 hours/, () => w.pass(7 * 60)],
    ];
    await setWeeklyCap(deps, dana, "14");
    const platforms = deps.platforms;
    for (const [i, [why, change]] of breaks.entries()) {
      deps.platforms = { on: platforms.on, adapters: { ...platforms.adapters, instagram: adapter("instagram") } };
      const v = await video(Buffer.from(`film ${i}`));
      const [id] = await approve(v, ["instagram"]);
      await change(v, id);
      assert.equal(await sendOne(deps, id), "failed");
      assert.match((await row(id)).error ?? "", why);
    }
    assert.equal(sent.length, 0);
  });

  it("waits for its time, and can be called back until then by anyone who may stop the team", async () => {
    const v = await video();
    const [id] = await approve(v, ["facebook"], { sendAt: later(2 * 3_600_000) });
    assert.equal((await sendDue(deps)).sent, 0);
    const admin = await w.staff("ada", "admin");
    assert.ok((await cancelPosting(deps, admin, id)).ok);
    w.pass(121);
    assert.equal((await sendDue(deps)).sent, 0);
    assert.ok(!(await cancelPosting(deps, admin, id)).ok);
    // Approved again, it goes at its time.
    await approve(v, ["facebook"], { sendAt: later(3_600_000) });
    w.pass(61);
    assert.equal((await sendDue(deps)).sent, 1);
  });

  it("Stop all calls back every approved post, and starting again does not bring one back", async () => {
    const v = await video();
    const ids = await approve(v, ["instagram", "tiktok"], { sendAt: later(3_600_000) });
    await stopAll({ db: w.db, now: w.ctx.now, advance: async () => {} }, dana);
    for (const id of ids) assert.equal((await row(id)).state, "cancelled");
    await says(ask(v, ["instagram"]), /stopped/);
    await startAgain({ db: w.db, now: w.ctx.now }, dana);
    w.pass(120);
    assert.equal((await sendDue(deps)).sent, 0);
    assert.equal(sent.length, 0);
  });

  it("holds back a post that is part of the way there when everything is stopped", async () => {
    const v = await video();
    const [id] = await approve(v, ["instagram"]);
    next.instagram = async (_out, tools) => {
      await stopAll({ db: w.db, now: w.ctx.now, advance: async () => {} }, dana);
      assert.equal(await tools.goOn(), false);
      throw new PostError("stopped", "stopped");
    };
    assert.equal(await sendOne(deps, id), "cancelled");
    assert.equal(notices.length, 0);
  });

  it("holds back a post on its way when everything was stopped, even once the team is started again", async () => {
    const v = await video();
    const [id] = await approve(v, ["instagram"]);
    next.instagram = async (_out, tools) => {
      assert.equal(await tools.goOn(), true);
      await stopAll({ db: w.db, now: w.ctx.now, advance: async () => {} }, dana);
      await startAgain({ db: w.db, now: w.ctx.now }, dana);
      assert.equal(await tools.goOn(), false);
      throw new PostError("stopped", "stopped");
    };
    assert.equal(await sendOne(deps, id), "cancelled");
  });

  it("never records a post that is out as one that failed", async () => {
    // The platform has it, and then the database cannot be reached: once, and every time.
    for (const [faults, state] of [[1, "sent"], [3, "sending"]] as const) {
      const v = await video(Buffer.from(`film ${faults}`));
      const [id] = await approve(v, ["instagram"]);
      const { db, cutBefore } = cutOffDb(w.db);
      next.instagram = async () => {
        for (let i = 0; i < faults; i++) cutBefore("update", w.schema.aiMediaOutputs);
        return { remoteId: "out", url: null };
      };
      assert.equal(await sendOne({ ...deps, db }, id), state);
      assert.equal((await row(id)).state, state);
      assert.ok(!(await tryPostingAgain(deps, dana, id)).ok);
      if (state !== "sending") continue;
      w.pass(16);
      assert.equal((await sendDue(deps)).unsure, 1);
      assert.deepEqual(notices.map((n) => n.outcome), ["sent", "unsure"]);
    }
  });

  it("never sends again by itself: not after a failure, an unclear answer, a fault or a cut-off", async () => {
    const v = await video();
    await setWeeklyCap(deps, dana, "14");
    const [ig, fb, yt] = ["instagram", "facebook", "youtube"] as const;
    next = {
      [ig]: async () => Promise.reject(new PostError("not_posted", "Instagram said no. Nothing was posted.")),
      [fb]: async () => Promise.reject(new PostError("unsure", "Facebook gave no clear answer.")),
      [yt]: async () => Promise.reject(new TypeError("a fault")),
    };
    const ids = Object.fromEntries(await Promise.all((await approve(v, [ig, fb, yt])).map(async (id) => [(await row(id)).platform, id])));
    assert.deepEqual(await sendDue(deps), { sent: 0, failed: 1, unsure: 2, cancelled: 0 });
    next = {};
    w.pass(10);
    assert.deepEqual(await sendDue(deps), { sent: 0, failed: 0, unsure: 0, cancelled: 0 });
    // Not sure means nobody can approve it again until a person has looked.
    await says(ask(v, [fb]), /already on its way to Facebook, or waiting/);
    assert.equal((await postsNeedingSomeone(w.db, w.clock.now)).length, 3);
    assert.ok(!(await settleUnsure(deps, dana, ids[fb], true, "https://elsewhere.test/x")).ok);
    assert.ok((await settleUnsure(deps, dana, ids[fb], true, "https://www.facebook.com/reel/1")).ok);
    await says(ask(v, [fb]), /already been posted on Facebook/);
    assert.ok((await settleUnsure(deps, dana, ids[yt], false, "")).ok);
    assert.equal((await row(ids[yt])).state, "failed");
    // A person may try a failed one again: a fresh approval, and the old record is no longer shown.
    w.pass(1);
    assert.ok((await tryPostingAgain(deps, dana, ids[ig])).ok);
    assert.ok(!(await tryPostingAgain(deps, dana, ids[ig])).ok);
    assert.equal((await sendDue(deps)).sent, 1);
    assert.deepEqual((await outputsOf(w.db, v.post.id)).map((o) => [o.platform, o.state]).sort(), [[fb, "sent"], [ig, "sent"], [yt, "failed"]]);

    // A run that was cut off leaves the post in "sending": a quarter of an hour later a person is asked.
    const other = await video(Buffer.from("another film"));
    const [id] = await approve(other, [fb]);
    await w.db.update(w.schema.aiMediaOutputs).set({ state: "sending", startedAt: w.clock.now }).where(eq(w.schema.aiMediaOutputs.id, id));
    w.pass(14);
    assert.equal((await sendDue(deps)).unsure, 0);
    w.pass(2);
    assert.equal((await sendDue(deps)).unsure, 1);
    assert.equal((await row(id)).state, "unsure");
    assert.equal(sent.filter((s) => s.platform === fb).length, 0);
  });

  it("leaves TikTok to a person", async () => {
    const v = await video();
    const [id] = await approve(v, ["tiktok"]);
    assert.deepEqual(await sendDue(deps), { sent: 0, failed: 0, unsure: 0, cancelled: 0 });
    assert.equal(await sendOne(deps, id), null);
    assert.ok(!(await markHandedOver(deps, dana, id, "https://nottiktok.com/x")).ok);
    assert.ok((await markHandedOver(deps, dana, id, "https://www.tiktok.com/@a/video/1")).ok);
    assert.deepEqual([(await row(id)).state, (await row(id)).account], ["handed_over", null]);
    assert.ok(!(await markHandedOver(deps, dana, id, "")).ok);
  });

  it("keeps the file of a TikTok post until a person has dealt with it, and counts the day it was posted", async () => {
    const v = await video();
    await setWeeklyCap(deps, dana, "1");
    const [id] = await approve(v, ["tiktok"]);
    w.pass(60 * 24 * 60);
    assert.equal(await clearOldFiles(deps), 0);
    const other = await video(Buffer.from("another film"));
    await says(ask(other, ["tiktok"]), /more than 1 post on TikTok/);
    assert.ok((await markHandedOver(deps, dana, id, "")).ok);
    await says(ask(other, ["tiktok"]), /more than 1 post on TikTok/);
    assert.equal(await clearOldFiles(deps), 0);
    w.pass(8 * 24 * 60);
    await cancelPosting(deps, dana, (await approve(other, ["tiktok"]))[0]);
    w.pass(83 * 24 * 60);
    assert.equal(await clearOldFiles(deps), 2);
  });

  it("keeps to the founder's limit for any seven days, on each platform", async () => {
    assert.ok(!(await setWeeklyCap(deps, dana, "0")).ok);
    assert.ok(!(await setWeeklyCap(deps, dana, "15")).ok);
    assert.ok((await setWeeklyCap(deps, dana, "1")).ok);
    const [a, b] = [await video(), await video(Buffer.from("another film"))];
    await approve(a, ["instagram"], { sendAt: later(3 * DAY) });
    await says(ask(b, ["instagram"]), /more than 1 post on Instagram in seven days/);
    await says(ask(b, ["instagram"], { sendAt: later(9 * DAY) }), /more than 1 post/);
    await approve(b, ["facebook"]);
    await approve(b, ["instagram"], { sendAt: later(10 * DAY) });
  });

  it("does not go over the limit when two videos are approved at the same moment", async () => {
    await setWeeklyCap(deps, dana, "1");
    const both = [await video(), await video(Buffer.from("another film"))];
    const out = await Promise.all(both.map((v) => approvePosting(deps, dana, ask(v, ["instagram"]))));
    assert.ok(out.filter((o) => o.ok).length <= 1);
    assert.equal(await count(), out.filter((o) => o.ok).length);
  });

  it("counts any stretch of seven days, and knows a platform's own links", () => {
    const at = (d: number) => new Date(d * DAY);
    assert.equal(overWeeklyCap([at(0), at(6)], at(3), 2), true);
    assert.equal(overWeeklyCap([at(0), at(8)], at(4), 2), false);
    assert.equal(overWeeklyCap([at(0), at(1)], at(7), 2), false);
    assert.equal(postLink("youtube", "https://youtu.be/abc"), "https://youtu.be/abc");
    assert.equal(postLink("youtube", ""), null);
    for (const bad of ["javascript:alert(1)", "http://youtube.com/x", "https://youtube.com.elsewhere.test/x", "words"]) assert.equal(postLink("youtube", bad), false);
  });
});
