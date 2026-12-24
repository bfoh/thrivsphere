import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { VIDEO } from "../config";
import { verifyResult } from "../results";
import { settle } from "../settle";
import { aiWorld } from "../testing/setup";
import { MOTION_GUIDES, newestNamed } from "../tools/submit-video";
import { finishVideo, finishVideos } from "./mix";
import { ENDED_EARLY, NOT_MADE, approveScript, clearOldFiles, continueVideo, makeAgain, shownFile, writeScript, type PostDeps } from "./posts";
import { STUDIO } from "./studio";
import { TEST_SCRIPT, cutOffDb, testFilm, testScore } from "./testing";
import { RATE } from "./wav";

type World = Awaited<ReturnType<typeof aiWorld>>;

const SCRIPT = TEST_SCRIPT;
const DAY = 24 * 60;

/**
 * What an independent review of the first version found: calls cut off between two writes, two
 * callers at once, and limits that were only looked at after money had been spent. Each test
 * here sets up one of those and holds the code to what it should do.
 */
describe("a video when a call is cut off, or two act at once", () => {
  let w: World;
  let deps: PostDeps;
  let cutBefore: ReturnType<typeof cutOffDb>["cutBefore"];
  const assets = async () => {
    await w.db.insert(w.schema.aiMediaAssets).values([{ kind: "kit", name: STUDIO.kit, hash: "k1", remoteId: "file_kit" }, ...MOTION_GUIDES.map((name) => ({ kind: "guide", name, hash: "g1", remoteId: `skill_${name}` }))]);
  };
  const designer = async (o: { weeklyItemLimit?: number } = {}) => {
    const hired = await w.hire({ name: "Motion designer", tools: { submit_result: "auto", ask_person: "auto", get_script: "auto", submit_video: "auto" }, taskBudgetCents: 1000, monthlyBudgetCents: 5000 });
    if (o.weeklyItemLimit) await w.db.update(w.schema.aiEmployees).set({ weeklyItemLimit: o.weeklyItemLimit }).where(eq(w.schema.aiEmployees.id, hired.employee.id));
    return hired;
  };
  const post = async (id: string) => (await w.db.select().from(w.schema.aiMediaPosts).where(eq(w.schema.aiMediaPosts.id, id)))[0];
  const files = (postId: string) => w.db.select().from(w.schema.aiMediaFiles).where(eq(w.schema.aiMediaFiles.postId, postId));
  const tasks = () => w.db.select().from(w.schema.aiTasks);
  const voiceRows = async () => (await w.usage()).filter((u) => u.entity === "ai_media_posts");
  const written = async (by: string) => {
    const out = await writeScript(deps, by, SCRIPT);
    assert.ok(out.ok, out.ok ? "" : out.message);
    return out.id;
  };
  const approve = async (by: string, id: string) => approveScript(deps, by, id, (await post(id)).scriptHash);
  const approved = async (by: string) => {
    const id = await written(by);
    const out = await approve(by, id);
    assert.ok(out.ok, out.ok ? "" : out.message);
    return { postId: id, taskId: out.id };
  };
  const filmFor = async (postId: string, tone = 220) => testFilm({ seconds: (await post(postId)).narration!.timings.seconds, tone });
  const madeIt = { call: "submit_result", input: { summary: "Made the film." } } as const;

  beforeEach(async () => {
    w = await aiWorld();
    const faulty = cutOffDb(w.db);
    cutBefore = faulty.cutBefore;
    w.ctx.db = faulty.db;
    w.ctx.verify = (ref) => verifyResult(faulty.db, ref, w.store);
    deps = { db: faulty.db, now: w.ctx.now, store: w.store, voice: w.voice, runtimeName: "scripted" };
  });

  it("withdraws a task that was given but never linked to its video, before it starts or spends, and does not count it in the week", async () => {
    await assets();
    await designer({ weeklyItemLimit: 2 });
    const dana = await w.staff("dana", "founder");
    const id = await written(dana.userId);
    // Approval writes to the video twice (approved, then the voice) before the write that links the task.
    cutBefore("update", w.schema.aiMediaPosts, 2);
    await assert.rejects(() => approve(dana.userId, id), /cut off here/);
    assert.deepEqual([(await post(id)).state, (await post(id)).videoTaskId, !!(await post(id)).narration], ["voice", null, true]);
    assert.equal((await tasks()).length, 1, "the task was stored before the video was linked to it");

    // Nobody presses anything. The scheduled job comes to the task and finds no video pointing to it.
    w.pass(3);
    await settle(w.ctx);
    assert.deepEqual(await tasks(), []);
    assert.equal(w.runtime.sessions.size, 0, "no session was opened for it");

    // The person tries again, and the week still has room for a second video.
    const again = await continueVideo(deps, dana.userId, id);
    assert.ok(again.ok, again.ok ? "" : again.message);
    assert.equal((await post(id)).state, "making");
    const next = await approved(dana.userId);
    assert.equal((await post(next.postId)).state, "making");
  });

  it("removes a voice take it could not record, and puts every take that was paid for on the ledger", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    // No provider sends the same sound twice: this voice's second take differs from its first.
    let lines = 0;
    const speak = w.voice.speak.bind(w.voice);
    w.voice.speak = async (text: string) => {
      const sound = await speak(text);
      sound.samples[Math.round(0.3 * RATE)] += Math.floor(lines++ / SCRIPT.scenes.length);
      return sound;
    };
    const id = await written(dana.userId);
    cutBefore("update", w.schema.aiMediaPosts, 1); // after "approved", at the write that records the voice
    const first = await approve(dana.userId, id);
    assert.equal(first.ok, false);
    assert.deepEqual([(await post(id)).state, (await post(id)).narration, (await post(id)).note], ["voice", null, "voice_failed"]);
    assert.equal(w.store.files.size, 0, "the take nothing points to is not left in storage");
    assert.equal((await voiceRows()).length, 1, "it was paid for, and the ledger says so");

    const again = await continueVideo(deps, dana.userId, id);
    assert.ok(again.ok, again.ok ? "" : again.message);
    assert.deepEqual([...w.store.files.keys()], [(await post(id)).narration!.blobPath]);
    assert.equal(w.voice.said.length, SCRIPT.scenes.length * 2);
    assert.equal((await voiceRows()).length, 2);
  });

  it("keeps the stored take when two calls make the very same sound at once", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const id = await written(dana.userId);
    w.voice.failNext = true;
    assert.equal((await approve(dana.userId, id)).ok, false);
    assert.equal((await post(id)).state, "voice");
    const both = await Promise.all([continueVideo(deps, dana.userId, id), continueVideo(deps, dana.userId, id)]);
    assert.deepEqual(both.map((b) => b.ok), [true, true]);
    const video = await post(id);
    assert.ok(w.store.files.has(video.narration!.blobPath), "the take on record is in storage");
    // One task, linked to the video. The other call's task was withdrawn.
    assert.deepEqual((await tasks()).map((t) => t.id), [video.videoTaskId]);
  });

  it("gives no task for a voice that came out longer than a video may be, and says so", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    // A voice that reads slowly: the script's own estimate is well inside the limit.
    w.voice.speak = async (text: string) => {
      w.voice.said.push(text);
      const samples = new Int16Array(Math.round(30.5 * RATE));
      for (let i = RATE / 10; i < samples.length - RATE / 10; i++) samples[i] = Math.round(Math.sin((i * 2 * Math.PI * 220) / RATE) * 8000);
      return { samples, sampleRate: RATE };
    };
    const id = await written(dana.userId);
    const out = await approve(dana.userId, id);
    assert.deepEqual([out.ok, out.ok ? "" : out.message], [false, NOT_MADE.voice_too_long]);
    const video = await post(id);
    assert.ok(video.narration!.timings.seconds > 90);
    assert.deepEqual([video.state, video.note, video.videoTaskId], ["not_made", "voice_too_long", null]);
    assert.deepEqual(await tasks(), []);
    const again = await makeAgain(deps, dana.userId, id);
    assert.deepEqual([again.ok, again.ok ? "" : again.message], [false, NOT_MADE.voice_too_long]);
    assert.deepEqual(await tasks(), []);
  });

  it("approves nothing, and makes no voice, when the week's limit or a spending limit would stop the task", async () => {
    await assets();
    const hired = await designer({ weeklyItemLimit: 1 });
    const dana = await w.staff("dana", "founder");
    await approved(dana.userId);
    const said = w.voice.said.length;

    const second = await written(dana.userId);
    const out = await approve(dana.userId, second);
    assert.equal(out.ok, false);
    assert.match(out.ok ? "" : out.message, /has been given 1 tasks in the last seven days, which is its limit/);
    assert.deepEqual([(await post(second)).state, (await post(second)).approvedBy, (await post(second)).narration], ["script", null, null]);
    assert.equal(w.voice.said.length, said);

    // The same for money: nothing left of the month's limit for a task of that size.
    await w.db.update(w.schema.aiEmployees).set({ weeklyItemLimit: 5, monthlyBudgetCents: 1200 }).where(eq(w.schema.aiEmployees.id, hired.employee.id));
    const money = await approve(dana.userId, second);
    assert.equal(money.ok, false);
    assert.match(money.ok ? "" : money.message, /has not enough left of this month's spending limit/);
    assert.deepEqual([(await post(second)).state, (await post(second)).narration], ["script", null]);
    assert.equal(w.voice.said.length, said);
  });

  it("leaves no film in storage when the record of a hand-in cannot be written", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const seconds = (await post(postId)).narration!.timings.seconds;
    cutBefore("insert", w.schema.aiMediaFiles);
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(postId, 220) }, { writes: STUDIO.score, bytes: testScore(seconds) }, { call: "submit_video" }, { writes: STUDIO.film, bytes: await filmFor(postId, 440) }, { call: "submit_video" }, madeIt);
    assert.equal((await w.advance(taskId)).state, "done");
    const [kept] = await files(postId);
    assert.deepEqual([...w.store.files.keys()].sort(), [(await post(postId)).narration!.blobPath, kept.blobPath, kept.scorePath!].sort());
  });

  it("counts a video that was handed in before the task was cut short, says so, and mixes its sound", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const seconds = (await post(postId)).narration!.timings.seconds;
    // It hands the film in, and the money runs out before it can say that it has finished.
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(postId) }, { writes: STUDIO.score, bytes: testScore(seconds) }, { call: "submit_video", costCents: 2000 }, madeIt);
    assert.equal((await w.advance(taskId)).state, "waiting");
    const [request] = (await w.requests(taskId)).filter((r) => r.state === "open");
    const stop = request.options.findIndex((o: { means?: string }) => o.means !== "continue");
    assert.ok(await w.answer(request.id, stop, dana.userId));
    assert.equal((await w.advance(taskId)).state, "stopped");

    const video = await post(postId);
    const [file] = await files(postId);
    assert.deepEqual([video.state, video.note], ["ready", ENDED_EARLY]);
    assert.equal((await shownFile(w.db, video))?.id, file.id);
    // The scheduled job does its sound mix, as it does for any video that stands. Not once its time is up.
    const mix = { db: w.db, now: w.ctx.now, store: w.store };
    assert.equal(await finishVideos(mix, Date.now() - 1), 0);
    w.pass(10);
    const job = await settle(w.ctx);
    assert.ok(!("skipped" in job) && job.videosMixed === 1);
    assert.ok((await files(postId))[0].finalPath);
  });

  it("keeps the final mix when two calls mix the same video at once", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const seconds = (await post(postId)).narration!.timings.seconds;
    w.runtime.script({ writes: STUDIO.film, bytes: testFilm({ seconds }) }, { writes: STUDIO.score, bytes: testScore(seconds) }, { call: "submit_video" }, madeIt);
    assert.equal((await w.advance(taskId)).state, "done");
    const [file] = await files(postId);
    const mix = { db: w.db, now: w.ctx.now, store: w.store };
    const both = await Promise.all([finishVideo(mix, file.id), finishVideo(mix, file.id)]);
    assert.deepEqual(both, [{ done: true }, { done: true }]);
    const [after] = await files(postId);
    assert.ok(after.finalPath && w.store.files.has(after.finalPath), "the file the record names is in storage");
  });

  it("finishes a clear-out that was cut off part-way, the next time it runs", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(postId) }, { call: "submit_video" }, madeIt);
    assert.equal((await w.advance(taskId)).state, "done");
    w.pass((VIDEO.keepDays + 1) * DAY);
    // Cut off after the stored file is removed, at the write that tells the video it has no file.
    cutBefore("update", w.schema.aiMediaPosts);
    assert.equal(await clearOldFiles(deps), 0);
    assert.equal((await files(postId)).length, 1, "the record is still there, so the work is found again");
    assert.equal(await clearOldFiles(deps), 1);
    assert.deepEqual([(await post(postId)).state, (await post(postId)).note, (await files(postId)).length], ["not_made", "file_deleted", 0]);
  });

  it("clears the other old files when one of them cannot be removed", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const one = await approved(dana.userId);
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(one.postId, 220) }, { call: "submit_video" }, madeIt);
    assert.equal((await w.advance(one.taskId)).state, "done");
    w.pass(5);
    const two = await approved(dana.userId);
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(two.postId, 440) }, { call: "submit_video" }, madeIt);
    assert.equal((await w.advance(two.taskId)).state, "done");
    w.pass((VIDEO.keepDays + 1) * DAY);
    const [stuck] = await files(one.postId);
    const remove = w.store.remove.bind(w.store);
    w.store.remove = async (path: string) => {
      if (path === stuck.blobPath) throw new Error("storage refused");
      return remove(path);
    };
    await settle(w.ctx);
    assert.equal((await files(one.postId)).length, 1);
    assert.deepEqual([(await files(two.postId)).length, (await post(two.postId)).state], [0, "not_made"]);
  });

  it("does not start a new attempt while the provider still holds the last attempt's files, so their ids are never lost", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    w.runtime.script({ call: "submit_result", input: { summary: "Could not make it." } });
    // The tidy-up at the end of the task cannot reach the provider.
    const deleteFile = w.runtime.deleteFile.bind(w.runtime);
    w.runtime.deleteFile = async () => {
      throw new Error("the provider did not answer");
    };
    await w.advance(taskId);
    assert.equal((await post(postId)).state, "not_made");
    assert.equal((await post(postId)).sessionFiles?.length, 4);

    const tooSoon = await makeAgain(deps, dana.userId, postId);
    assert.deepEqual([tooSoon.ok, tooSoon.ok ? "" : tooSoon.message], [false, "The last attempt is still being tidied up. Try again in a few minutes."]);
    assert.equal((await tasks()).length, 1);

    // The provider answers again, and the scheduled job deletes them.
    w.runtime.deleteFile = deleteFile;
    w.pass(10);
    await settle(w.ctx);
    assert.equal((await post(postId)).sessionFiles, null);
    assert.equal(w.runtime.stored.size, 0);
    const again = await makeAgain(deps, dana.userId, postId);
    assert.ok(again.ok, again.ok ? "" : again.message);
    assert.equal((await post(postId)).state, "making");
  });
});

describe("the newest file of a name, among what a session made", () => {
  const file = (id: string, name: string, madeAt: number) => ({ id, name, bytes: 10, madeAt });

  it("goes by when each was made, whatever order the list is in", () => {
    const oldest = file("a", "9x16.mp4", 1000);
    const newest = file("b", "outputs/9x16.mp4", 3000);
    const other = file("c", "score.wav", 9000);
    for (const list of [[oldest, newest, other], [newest, other, oldest], [other, newest, oldest]]) assert.equal(newestNamed(list, "9x16.mp4")?.id, "b");
    assert.equal(newestNamed([oldest, other], "film.html"), null);
  });

  it("takes the last one listed where the provider gives no times", () => {
    assert.equal(newestNamed([file("a", "9x16.mp4", 0), file("b", "9x16.mp4", 0)], "9x16.mp4")?.id, "b");
  });
});
