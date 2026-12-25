import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { briefKind, giveTask } from "../assign";
import { VIDEO } from "../config";
import { addDuty } from "../duties";
import { verifyResult } from "../results";
import { versionProblems } from "../rules";
import { settle } from "../settle";
import { aiWorld } from "../testing/setup";
import { toolFacts, TOOLS } from "../tools/registry";
import { MOTION_GUIDES } from "../tools/submit-video";
import { saveTaskAsTest } from "../training/cases";
import { finishVideo, finishVideos } from "./mix";
import { formatProblems, readMp4 } from "./mp4";
import { approveScript, continueVideo, handedInBy, makeAgain, refuseScript, settleVideo, shownFile, writeScript, type PostDeps } from "./posts";
import { scriptHash } from "./script";
import { GIVEN, STUDIO } from "./studio";
import { TEST_SCRIPT, testFilm, testScore } from "./testing";

type World = Awaited<ReturnType<typeof aiWorld>>;

const SCRIPT = TEST_SCRIPT;

describe("a video, from its script to a file a person can download", () => {
  let w: World;
  let deps: PostDeps;
  const assets = async () => {
    await w.db.insert(w.schema.aiMediaAssets).values([{ kind: "kit", name: STUDIO.kit, hash: "k1", remoteId: "file_kit" }, ...MOTION_GUIDES.map((name) => ({ kind: "guide", name, hash: "g1", remoteId: `skill_${name}` }))]);
  };
  const designer = (o: { status?: "on" | "paused" } = {}) =>
    w.hire({ name: "Motion designer", status: o.status, tools: { submit_result: "auto", ask_person: "auto", get_script: "auto", submit_video: "auto" }, taskBudgetCents: 1000, monthlyBudgetCents: 5000 });
  const post = async (id: string) => (await w.db.select().from(w.schema.aiMediaPosts).where(eq(w.schema.aiMediaPosts.id, id)))[0];
  const files = (postId: string) => w.db.select().from(w.schema.aiMediaFiles).where(eq(w.schema.aiMediaFiles.postId, postId));
  /** Writes the script and approves it, as a person does on the Videos page. Returns the video's id and its task's. */
  const approved = async (by: string) => {
    const written = await writeScript(deps, by, SCRIPT);
    assert.ok(written.ok, written.ok ? "" : written.message);
    const out = await approveScript(deps, by, written.id, (await post(written.id)).scriptHash);
    assert.ok(out.ok, out.ok ? "" : out.message);
    return { postId: written.id, taskId: out.id };
  };
  const filmFor = async (postId: string) => testFilm({ seconds: (await post(postId)).narration!.timings.seconds });
  const toolResults = async (taskId: string) => (await w.content(taskId)).filter((c) => c.kind === "tool_result").map((c) => c.body);

  beforeEach(async () => {
    w = await aiWorld();
    w.ctx.verify = (ref) => verifyResult(w.db, ref, w.store);
    deps = { db: w.db, now: w.ctx.now, store: w.store, voice: w.voice, runtimeName: "scripted" };
  });

  it("stores no script that breaks a rule, and says what is wrong", async () => {
    const dana = await w.staff("dana", "founder");
    const out = await writeScript(deps, dana.userId, { ...SCRIPT, scenes: [{ ...SCRIPT.scenes[0], say: "We guarantee you will feel better for just £3 a session, with results in a week or your money back." }, ...SCRIPT.scenes.slice(1)] });
    assert.equal(out.ok, false);
    assert.ok(!out.ok && out.problems && out.problems.length >= 2, JSON.stringify(out));
    assert.equal((await w.db.select().from(w.schema.aiMediaPosts)).length, 0);
  });

  it("makes nothing until a person approves the exact script they read", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const written = await writeScript(deps, dana.userId, SCRIPT, { brief: "A short film about the free chat." });
    assert.ok(written.ok);
    const read = (await post(written.id)).scriptHash;
    assert.equal((await post(written.id)).state, "script");
    assert.deepEqual(w.voice.said, []);

    // It is changed after she opened it: her approval is of the script she read, so nothing is approved.
    const changed = await writeScript(deps, dana.userId, { ...SCRIPT, title: "The smaller print" }, { postId: written.id });
    assert.ok(changed.ok);
    const stale = await approveScript(deps, dana.userId, written.id, read);
    assert.deepEqual(stale, { ok: false, message: "The script was changed after you opened it. Read it again, then approve it.", problems: undefined });
    assert.equal((await post(written.id)).state, "script");
    assert.deepEqual(w.voice.said, []);
    assert.equal((await w.db.select().from(w.schema.aiTasks)).length, 0);
  });

  it("on approval makes the voice once, gives the task in the approver's name, and keeps the file our own code fetched and checked", async () => {
    await assets();
    const hired = await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);

    // The voice was made by this application from the approved script, one scene at a time, and kept.
    let video = await post(postId);
    assert.equal(video.state, "making");
    assert.equal(video.approvedBy, dana.userId);
    assert.equal(video.approvedHash, scriptHash(video.script));
    assert.deepEqual(w.voice.said.sort(), SCRIPT.scenes.map((s) => s.say).sort());
    assert.ok(w.store.files.has(video.narration!.blobPath));
    const spoken = SCRIPT.scenes.reduce((n, s) => n + s.say.length, 0);
    const [voiceCost] = (await w.usage()).filter((u) => u.entity === "ai_media_posts");
    assert.deepEqual([voiceCost.provider, voiceCost.model, voiceCost.costMicroUsd, voiceCost.actorId], ["scripted", "test-voice", spoken * 30, dana.userId]);

    // The task is the approver's, for the AI employee who makes videos, and says nothing but which video.
    const task = await w.task(taskId);
    assert.deepEqual([task.employeeId, task.setBy, task.budgetCents, task.dryRun], [hired.employee.id, dana.userId, 1000, false]);
    assert.match(String(task.brief.request), /^Make the video "The small print" from its approved script\./);

    const film = await filmFor(postId);
    const score = testScore(video.narration!.timings.seconds);
    w.runtime.script({ call: "get_script" }, { writes: STUDIO.film, bytes: film }, { writes: STUDIO.score, bytes: score }, { call: "submit_video" }, { call: "submit_result", input: { summary: "Made the film." } });
    assert.equal((await w.advance(taskId)).state, "done");

    // Its record at the provider: a computer and the guides, because it holds the ability that needs them.
    const spec = w.runtime.published.at(-1)!;
    assert.equal(spec.computer, "studio");
    assert.deepEqual(spec.skills, [...MOTION_GUIDES].sort().map((g) => `skill_${g}`));
    // Its session was given the kit and this video's voice, timings and script, and nothing else.
    const session = w.runtime.session((await w.task(taskId)).sessionId!);
    assert.deepEqual(session.files.map((f) => f.name), [STUDIO.kitFile, GIVEN.voice, GIVEN.timings, GIVEN.timingsPage, GIVEN.script]);
    assert.equal(session.files[0].fileId, "file_kit");

    // What it read: the approved words and when they are spoken.
    const [script] = await toolResults(taskId);
    assert.match(script, /The voice says: Free\. And yes, there is an asterisk\./);
    assert.match(script, /The only words on screen: "Introductory chat", "20 minutes"/);
    assert.match(script, new RegExp(`The film is exactly ${video.narration!.timings.seconds.toFixed(2)} seconds long`));

    // The file was fetched from the task's own computer, read here, and kept with its fingerprint.
    const [kept] = await files(postId);
    assert.deepEqual([kept.taskId, kept.shape, kept.width, kept.height, kept.bytes], [taskId, "9x16", 1080, 1920, film.length]);
    assert.deepEqual(w.store.files.get(kept.blobPath)?.bytes, film);
    assert.deepEqual(w.store.files.get(kept.scorePath!)?.bytes, score);
    assert.deepEqual(kept.checks, { format: [], score: true });
    assert.equal((await w.task(taskId)).resultRef, `ai_media_files:${kept.id}`);
    assert.match((await w.task(taskId)).verifiedDetail ?? "", /^A video was handed in · 1080 by 1920/);

    // The video is ready, and the provider's copies of the voice and script are gone. The kit stays.
    video = await post(postId);
    assert.equal(video.state, "ready");
    assert.equal(video.sessionFiles, null);
    assert.equal(w.runtime.deletedFiles.length, 4);
    assert.ok(!w.runtime.deletedFiles.includes("file_kit"));
  });

  it("refuses a file that is the wrong shape or length, says why, and keeps nothing until one passes", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const right = await filmFor(postId);
    w.runtime.script(
      { writes: STUDIO.film, bytes: testFilm({ size: "270x480", seconds: 6 }) },
      { call: "submit_video" },
      { writes: STUDIO.film, bytes: right },
      { call: "submit_video" },
      { call: "submit_result", input: { summary: "Made the film." } }
    );
    assert.equal((await w.advance(taskId)).state, "done");
    const [refused, accepted] = await toolResults(taskId);
    assert.match(refused, /^The video was not accepted\. The picture is 270 by 480, not 1080 by 1920\./);
    assert.match(refused, /They must be the same length\./);
    assert.match(accepted, /^The video was fetched and checked: 1080 by 1920/);
    assert.match(accepted, /No usable score\.wav was beside it/);
    const kept = await files(postId);
    assert.equal(kept.length, 1);
    assert.deepEqual(w.store.files.get(kept[0].blobPath)?.bytes, right);
    // Only the voice and the one accepted film are in storage.
    assert.equal(w.store.files.size, 2);
    assert.deepEqual((await w.steps(taskId)).filter((s) => s.tool === "submit_video").map((s) => [s.outcome, s.detail]), [["refused", "video_refused"], ["ok", "ok"]]);
  });

  it("looks more than once for a file that has not been listed yet, then says it is not there", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    w.runtime.script({ call: "submit_video" }, { call: "submit_result", input: { summary: "I could not film it." } });
    assert.equal((await w.advance(taskId)).state, "not_confirmed");
    assert.deepEqual(await toolResults(taskId).then((r) => r[0]), `There is no 9x16.mp4 in /mnt/session/outputs/. Film the video to exactly that path, then call submit_video again.`);
    assert.equal(w.sleeps.filter((ms) => ms === 5000).length, 5);
    // The task ended with no file, so the video was not made. Its voice is kept for another attempt.
    const video = await post(postId);
    assert.deepEqual([video.state, video.note], ["not_made", "no_file"]);
    assert.ok(w.store.files.has(video.narration!.blobPath));
  });

  it("replaces the first file when a second is handed in, and removes the first from storage", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const seconds = (await post(postId)).narration!.timings.seconds;
    const first = testFilm({ seconds, tone: 220 });
    const second = testFilm({ seconds, tone: 440 });
    w.runtime.script({ writes: STUDIO.film, bytes: first }, { call: "submit_video" }, { writes: STUDIO.film, bytes: second }, { call: "submit_video" }, { call: "submit_result", input: { summary: "Made it, then made it better." } });
    assert.equal((await w.advance(taskId)).state, "done");
    const kept = await files(postId);
    assert.equal(kept.length, 1);
    assert.deepEqual(w.store.files.get(kept[0].blobPath)?.bytes, second);
    assert.equal(w.store.files.size, 2);
  });

  it("does not confirm a video whose stored file is not the one that was recorded", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const film = await filmFor(postId);
    w.runtime.script({ writes: STUDIO.film, bytes: film }, { call: "submit_video" }, { pause: true }, { call: "submit_result", input: { summary: "Made the film." } });
    await w.advance(taskId);
    const [kept] = await files(postId);
    // Something changes the stored file after it was handed in.
    await w.store.put(kept.blobPath, testFilm({ seconds: 6, tone: 880 }), "video/mp4");
    w.runtime.resume((await w.task(taskId)).sessionId!);
    assert.equal((await w.advance(taskId)).state, "not_confirmed");
    assert.equal((await post(postId)).state, "not_made");
  });

  it("approves nothing while the studio kit or a guide is not at the provider, and ends a task before anything is spent if one goes missing later", async () => {
    await designer();
    const dana = await w.staff("dana", "founder");
    // Before it is set up: nothing is approved, no voice is made, no task is given.
    const early = await writeScript(deps, dana.userId, SCRIPT);
    assert.ok(early.ok);
    const refused = await approveScript(deps, dana.userId, early.id, (await post(early.id)).scriptHash);
    assert.deepEqual(refused, { ok: false, message: "The computer a video is made on is not set up yet, so a video cannot be made. Tell the developer.", problems: undefined });
    assert.deepEqual([(await post(early.id)).state, w.voice.said.length, (await w.db.select().from(w.schema.aiTasks)).length], ["script", 0, 0]);

    // It is set up, a script is approved, and then a guide goes missing before the task starts.
    await assets();
    const { postId, taskId } = await approved(dana.userId);
    await w.db.delete(w.schema.aiMediaAssets).where(eq(w.schema.aiMediaAssets.name, MOTION_GUIDES[0]));
    assert.equal((await w.advance(taskId)).state, "failed");
    const task = await w.task(taskId);
    assert.deepEqual([task.stateReason, task.sessionId, task.costMicroUsd], ["studio_not_ready", null, 0]);
    assert.deepEqual(w.runtime.published, []);
    assert.equal(w.runtime.sessions.size, 0);
    assert.equal((await post(postId)).state, "not_made");

    // Once it is there again, the same approved script and the same voice are used: the voice is not asked twice.
    await w.db.insert(w.schema.aiMediaAssets).values({ kind: "guide", name: MOTION_GUIDES[0], hash: "g1", remoteId: `skill_${MOTION_GUIDES[0]}` });
    const asked = w.voice.said.length;
    const again = await makeAgain(deps, dana.userId, postId);
    assert.ok(again.ok);
    assert.equal(w.voice.said.length, asked);
    const film = await filmFor(postId);
    w.runtime.script({ writes: STUDIO.film, bytes: film }, { call: "submit_video" }, { call: "submit_result", input: { summary: "Made the film." } });
    assert.equal((await w.advance(again.id)).state, "done");
    assert.equal((await post(postId)).state, "ready");
    assert.equal((await post(postId)).videoTaskId, again.id);
  });

  it("keeps the approval when the voice cannot be made, and makes it once when tried again", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const written = await writeScript(deps, dana.userId, SCRIPT);
    assert.ok(written.ok);
    w.voice.failNext = true;
    const out = await approveScript(deps, dana.userId, written.id, (await post(written.id)).scriptHash);
    assert.deepEqual(out.ok ? null : out.message, "The script is approved. The voice could not be made. Nothing else was started. Try again.");
    let video = await post(written.id);
    assert.deepEqual([video.state, video.note, video.narration, video.videoTaskId], ["voice", "voice_failed", null, null]);
    assert.equal((await w.db.select().from(w.schema.aiTasks)).length, 0);

    const again = await continueVideo(deps, dana.userId, written.id);
    assert.ok(again.ok);
    video = await post(written.id);
    assert.deepEqual([video.state, video.note], ["making", null]);
    // Asked again for the same video, nothing more is made or given.
    assert.deepEqual(await continueVideo(deps, dana.userId, written.id), { ok: true, id: written.id });
    assert.equal((await w.db.select().from(w.schema.aiTasks)).length, 1);
    assert.equal((await w.usage()).filter((u) => u.entity === "ai_media_posts").length, 1);
  });

  it("approves nothing when no AI employee who makes videos is switched on, when everything is stopped, or when the voice is not set up", async () => {
    await assets();
    const dana = await w.staff("dana", "founder");
    const written = await writeScript(deps, dana.userId, SCRIPT);
    assert.ok(written.ok);
    const hash = (await post(written.id)).scriptHash;
    const tried = async (d: PostDeps = deps) => {
      const out = await approveScript(d, dana.userId, written.id, hash);
      return out.ok ? "approved" : out.message;
    };
    assert.match(await tried(), /^No AI employee who makes videos is switched on\./);
    await designer({ status: "paused" });
    assert.match(await tried(), /^No AI employee who makes videos is switched on\./);
    await w.db.update(w.schema.aiEmployees).set({ status: "on" });
    assert.match(await tried({ ...deps, voice: null }), /^The voice is not set up yet/);
    await w.db.insert(w.schema.aiSettings).values({ id: 1, stoppedAt: w.clock.now });
    assert.equal(await tried(), "All AI employees are stopped, so nothing new can start.");
    assert.equal((await post(written.id)).state, "script");
    assert.deepEqual(w.voice.said, []);
  });

  it("lets a script be refused with a reason, after which it cannot be approved or changed", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const written = await writeScript(deps, dana.userId, SCRIPT);
    assert.ok(written.ok);
    assert.deepEqual(await refuseScript(deps, written.id, " "), { ok: false, message: "Say why, in a few words.", problems: undefined });
    assert.ok((await refuseScript(deps, written.id, "Not the right moment for this one.")).ok);
    const video = await post(written.id);
    assert.deepEqual([video.state, video.note], ["refused", "Not the right moment for this one."]);
    assert.equal((await approveScript(deps, dana.userId, written.id, video.scriptHash)).ok, false);
    assert.equal((await writeScript(deps, dana.userId, SCRIPT, { postId: written.id })).ok, false);
  });

  it("gives an AI employee who makes videos no task except a video's own, and a video's task to nobody else", async () => {
    await assets();
    const hired = await designer();
    const writer = await w.hire({ name: "Writer" });
    const dana = await w.staff("dana", "founder");
    const give = { db: w.db, now: w.ctx.now, runtimeName: "scripted" };
    const byHand = await giveTask(give, dana.userId, { employeeId: hired.employee.id, brief: { request: "Make me a film about sleep, any way you like." }, budgetCents: 500 });
    assert.deepEqual([byHand.ok, byHand.ok ? "" : byHand.code], [false, "brief"]);
    assert.match(byHand.ok ? "" : byHand.message, /a video starts from its script/);
    const trial = await giveTask(give, dana.userId, { employeeId: hired.employee.id, brief: { request: "Make the video from its approved script." }, budgetCents: 500, video: true, trial: true });
    assert.equal(trial.ok, false);
    const wrong = await giveTask(give, dana.userId, { employeeId: writer.employee.id, brief: { request: "Make the video from its approved script." }, budgetCents: 500, video: true });
    assert.deepEqual([wrong.ok, wrong.ok ? "" : wrong.code], [false, "no_employee"]);
    assert.equal((await w.db.select().from(w.schema.aiTasks)).length, 0);
    // Nor a task that repeats: each one would be refused when its time came.
    assert.equal(briefKind(hired.version), "video");
    const duty = await addDuty(give, dana.userId, { employeeId: hired.employee.id, request: "Make a new video about sleep every week.", schedule: { every: "week", weekday: 1, time: "07:00" }, budgetCents: 500 });
    assert.deepEqual([duty.ok, duty.ok ? "" : duty.message], [false, "A video starts from a script a person approves, so it cannot repeat."]);
    assert.equal((await w.db.select().from(w.schema.aiDuties)).length, 0);
  });

  it("never starts a video's task that no video points to: it is withdrawn, with nothing opened and nothing spent", async () => {
    await assets();
    const hired = await designer();
    // A task put there directly, as no page can: it has no video.
    const task = await w.give(hired, { title: "No video", brief: { request: "Make something." }, budgetCents: 1000 });
    // In its first minute it is left alone: the call that gave it may be about to link it to its video.
    assert.equal((await w.advance(task.id)).state, "queued");
    assert.equal((await w.task(task.id)).sessionId, null);
    w.pass(2);
    await w.advance(task.id);
    assert.deepEqual(await w.db.select().from(w.schema.aiTasks), []);
    assert.equal(w.runtime.sessions.size, 0);
    assert.equal(w.store.files.size, 0);
    assert.ok(w.audits.some((a) => a.entityId === task.id && /withdrew a video's task/.test(a.detail ?? "")));
  });

  it("tells a task whose video has been taken from it that it has no script, and fetches nothing for it", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    w.runtime.script({ pause: true }, { call: "get_script" }, { writes: STUDIO.film, bytes: Buffer.from("not a film") }, { call: "submit_video" }, { call: "submit_result", input: { summary: "There was no script." } });
    await w.advance(taskId);
    // Nothing in the application does this. It stands for a video's record changing under a task that is running.
    await w.db.update(w.schema.aiMediaPosts).set({ videoTaskId: null }).where(eq(w.schema.aiMediaPosts.id, postId));
    w.runtime.resume((await w.task(taskId)).sessionId!);
    assert.equal((await w.advance(taskId)).state, "not_confirmed");
    const results = await toolResults(taskId);
    assert.match(results[0], /^This task has no approved script, so there is no video to make\./);
    assert.match(results[1], /^This task has no approved script, so there is no video to hand in\./);
    assert.deepEqual(await files(postId), []);
  });

  it("does its own final sound mix once the task is done, from the approved voice, and keeps the file a person is given", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const seconds = (await post(postId)).narration!.timings.seconds;
    const film = await filmFor(postId);
    w.runtime.script({ writes: STUDIO.film, bytes: film }, { writes: STUDIO.score, bytes: testScore(seconds) }, { call: "submit_video" }, { pause: true }, { call: "submit_result", input: { summary: "Made the film." } });
    await w.advance(taskId);
    const mix = { db: w.db, now: w.ctx.now, store: w.store };
    // Not while the task is still running: its file may yet be replaced.
    assert.equal(await finishVideos(mix), 0);
    w.runtime.resume((await w.task(taskId)).sessionId!);
    assert.equal((await w.advance(taskId)).state, "done");

    assert.equal(await finishVideos(mix), 1);
    const [kept] = await files(postId);
    const final = w.store.files.get(kept.finalPath!)!.bytes;
    assert.equal(kept.finalBytes, final.length);
    assert.equal(kept.finalSha256, createHash("sha256").update(final).digest("hex"));
    assert.notEqual(kept.finalSha256, kept.sha256);
    assert.deepEqual(formatProblems(readMp4(final), { shape: "9x16", seconds }), []);
    assert.equal(kept.mixedAt?.toISOString(), w.clock.now.toISOString());
    // The file as it was handed in is still kept beside it. Done once: there is nothing left for the next run.
    assert.deepEqual(w.store.files.get(kept.blobPath)?.bytes, film);
    assert.equal(await finishVideos(mix), 0);
  });

  it("mixes nothing for a file handed in without its music, or when the stored voice is not the approved take", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const mix = { db: w.db, now: w.ctx.now, store: w.store };

    const plain = await approved(dana.userId);
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(plain.postId) }, { call: "submit_video" }, { call: "submit_result", input: { summary: "Made the film." } });
    assert.equal((await w.advance(plain.taskId)).state, "done");
    assert.equal(await finishVideos(mix), 0);
    assert.equal((await files(plain.postId))[0].finalPath, null);

    const other = await approved(dana.userId);
    const seconds = (await post(other.postId)).narration!.timings.seconds;
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(other.postId) }, { writes: STUDIO.score, bytes: testScore(seconds) }, { call: "submit_video" }, { call: "submit_result", input: { summary: "Made the film." } });
    assert.equal((await w.advance(other.taskId)).state, "done");
    // Something replaces the stored voice after it was approved.
    await w.store.put((await post(other.postId)).narration!.blobPath, testScore(seconds, 500), "audio/wav");
    const [file] = await files(other.postId);
    assert.deepEqual(await finishVideo(mix, file.id), { done: false, problem: "files_missing" });
    const [after] = await files(other.postId);
    assert.deepEqual([after.finalPath, after.checks.mixProblem], [null, "files_missing"]);
    // The scheduled job does not keep trying a mix that cannot be done.
    assert.equal(await finishVideos(mix), 0);
  });

  it("is brought up to date by the scheduled job: the mix, the provider's leftover files, and stored files past their date", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    const seconds = (await post(postId)).narration!.timings.seconds;
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(postId) }, { writes: STUDIO.score, bytes: testScore(seconds) }, { call: "submit_video" }, { call: "submit_result", input: { summary: "Made the film." } });
    assert.equal((await w.advance(taskId)).state, "done");
    // As if the tidy-up at the end of the task had been cut short: the provider still holds the task's files.
    const { fileId: left } = await w.runtime.uploadFile(GIVEN.voice, Buffer.from("a copy of the voice"));
    await w.db.update(w.schema.aiMediaPosts).set({ sessionFiles: [{ name: GIVEN.voice, fileId: left }] }).where(eq(w.schema.aiMediaPosts.id, postId));

    const first = await settle(w.ctx);
    assert.ok(!("skipped" in first) && first.videosMixed === 1, JSON.stringify(first));
    assert.ok(w.runtime.deletedFiles.includes(left));
    assert.equal((await post(postId)).sessionFiles, null);
    const [kept] = await files(postId);
    assert.ok(kept.finalPath && w.store.files.has(kept.finalPath));

    // Thirty days on, the stored video is deleted with its music and its mix. The script and the voice stay.
    w.pass(VIDEO.keepDays * 24 * 60 + 1);
    await settle(w.ctx);
    assert.deepEqual(await files(postId), []);
    const narration = (await post(postId)).narration!.blobPath;
    assert.deepEqual([...w.store.files.keys()], [narration]);
    assert.deepEqual([(await post(postId)).state, (await post(postId)).note], ["not_made", "file_deleted"]);
    // It can be made again from them.
    const again = await makeAgain(deps, dana.userId, postId);
    assert.ok(again.ok, again.ok ? "" : again.message);
    assert.equal(w.voice.said.length, SCRIPT.scenes.length, "the voice was not made a second time");
  });

  it("shows the earlier attempt's video while a new attempt is being made, and the new one once its task has ended well", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    w.runtime.script({ writes: STUDIO.film, bytes: await filmFor(postId) }, { call: "submit_video" }, { call: "submit_result", input: { summary: "Made the film." } });
    assert.equal((await w.advance(taskId)).state, "done");
    const [first] = await files(postId);
    assert.equal((await shownFile(w.db, await post(postId)))?.id, first.id);

    // A second attempt hands in a film and is still working.
    w.pass(5);
    const again = await makeAgain(deps, dana.userId, postId);
    assert.ok(again.ok);
    const seconds = (await post(postId)).narration!.timings.seconds;
    w.runtime.script({ writes: STUDIO.film, bytes: testFilm({ seconds, tone: 880 }) }, { call: "submit_video" }, { pause: true }, { call: "submit_result", input: { summary: "Made it again." } });
    await w.advance(again.id);
    assert.equal((await files(postId)).length, 2);
    assert.equal((await post(postId)).state, "making");
    assert.equal((await shownFile(w.db, await post(postId)))?.id, first.id, "what the task in hand has handed in so far is not shown yet");

    // Someone asked whether it may spend more is shown what it has handed in.
    const second = (await files(postId)).find((f) => f.taskId === again.id)!;
    await w.db.update(w.schema.aiTasks).set({ state: "waiting" }).where(eq(w.schema.aiTasks.id, again.id));
    assert.equal((await shownFile(w.db, await post(postId)))?.id, second.id);
    assert.deepEqual(await handedInBy(w.db, again.id), { postId });
    await w.db.update(w.schema.aiTasks).set({ state: "working" }).where(eq(w.schema.aiTasks.id, again.id));

    w.runtime.resume((await w.task(again.id)).sessionId!);
    assert.equal((await w.advance(again.id)).state, "done");
    const shown = await shownFile(w.db, await post(postId));
    assert.ok(shown && shown.id !== first.id && shown.taskId === again.id);
  });

  it("is not saved as a test: a test is a task done again with nothing filed, and a video cannot be made that way", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { taskId } = await approved(dana.userId);
    w.runtime.script({ call: "submit_result", input: { summary: "Could not make it." } });
    await w.advance(taskId);
    const saved = await saveTaskAsTest({ db: w.db, now: w.ctx.now }, dana.userId, taskId, { title: "A video", outcome: "nothing_filed", asked: false, without: "", containing: "", underCents: null });
    assert.deepEqual(saved, { ok: false, message: "A video's task cannot be saved as a test. A video is made again from its own page." });
    assert.deepEqual(await w.db.select().from(w.schema.aiTestCases), []);
  });

  it("settles a video whose task was stopped as not made", async () => {
    await assets();
    await designer();
    const dana = await w.staff("dana", "founder");
    const { postId, taskId } = await approved(dana.userId);
    w.runtime.script({ pause: true });
    await w.advance(taskId);
    assert.equal((await settleVideo(deps, postId))?.state, "making");
    await w.db.insert(w.schema.aiSettings).values({ id: 1, stoppedAt: w.clock.now });
    assert.equal((await w.advance(taskId)).state, "stopped");
    assert.equal((await post(postId)).state, "not_made");
    // The provider's copies of the voice and script were deleted when the task ended.
    assert.equal(w.runtime.deletedFiles.length, 4);
  });
});

describe("what an AI employee who makes videos may hold", () => {
  const facts = toolFacts(TOOLS);
  it("may not also read the business's figures, or an outsider's own words", () => {
    const base = { submit_result: "auto", get_script: "auto", submit_video: "auto" } as const;
    assert.deepEqual(versionProblems(base, facts), []);
    assert.match(versionProblems({ ...base, get_business_totals: "auto" }, facts).join(" "), /cannot both read the business's figures \(get_business_totals\) and file or keep words that other people read \(submit_video\)/);
    const outsider = TOOLS.find((t) => t.rawOutsiderText);
    if (outsider) assert.match(versionProblems({ ...base, [outsider.key]: "auto" }, facts).join(" "), /cannot both read an outsider's own words/);
  });

  it("gives a computer only to a version that holds an ability needing one", async () => {
    const { computerOf, guideNames } = await import("./studio");
    assert.equal(computerOf({ submit_result: "auto", get_script: "auto" }, TOOLS), undefined);
    assert.equal(computerOf({ submit_video: "off" }, TOOLS), undefined);
    assert.equal(computerOf({ submit_video: "auto" }, TOOLS), "studio");
    assert.deepEqual(guideNames({ submit_video: "off" }, TOOLS), []);
    assert.deepEqual(guideNames({ submit_video: "auto" }, TOOLS), [...MOTION_GUIDES].sort());
  });
});
