import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { seedKit } from "@/lib/brand-kit";
import { giveTask } from "../assign";
import { verifyResult } from "../results";
import { SOCIAL_MEDIA_MANAGER } from "../templates";
import { aiWorld } from "../testing/setup";
import { SCRIPT_GUIDES } from "../tools/propose-video";
import { captionProblems, parseCaptions } from "./captions";
import { approveScript, refuseScript, saveCaptions, writeScript } from "./posts";
import { STUDIO } from "./studio";
import { TEST_CAPTIONS, TEST_PROPOSAL, TEST_SCRIPT } from "./testing";

type World = Awaited<ReturnType<typeof aiWorld>>;
const facts = { pricesPence: [3500], phone: "07402 006863", people: ["Ama Testperson"], hashtags: seedKit().hashtags };
const problems = (o: Partial<typeof TEST_CAPTIONS>) => captionProblems({ ...TEST_CAPTIONS, ...o }, facts);

describe("the words to post with a video", () => {
  it("pass when they keep to the rules, with the layout of the lines kept", () => {
    const parsed = parseCaptions(TEST_CAPTIONS);
    assert.ok(parsed.ok);
    assert.deepEqual(captionProblems(parsed.captions, facts), []);
    assert.match(parsed.captions.instagram, /free\.\n\nThat is our/);
  });
  it("are held to the advertising rules and to what is only true of a caption", () => {
    const line = TEST_CAPTIONS.instagram;
    const cases: [Partial<typeof TEST_CAPTIONS>, RegExp][] = [
      [{ instagram: `${line}\nWe guarantee it.` }, /^Instagram: it promises a result/],
      [{ facebook: `${line}\nHelp with anxiety.` }, /^Facebook: it names a condition/],
      [{ facebook: `${line}\nOnly £12.` }, /not on the price list/],
      [{ tiktok: `${line}\nI can help.` }, /says "I"/],
      [{ tiktok: `${line}\nTag @friend` }, /holds an "@"/],
      [{ tiktok: `${line} #AnxietyRelief` }, /#AnxietyRelief, which is not one of the brand kit's/],
      [{ instagram: `${line}\n#Resilience #CopingSkills #UKWellbeing #MentalWellbeing` }, /has 6 hashtags/],
      [{ youtube: "Book a free chat at thrivsphere.org" }, /leaves out the line/],
      [{ youtube: `${line}\nSee other-site.example` }, /other than thrivsphere\.org/],
      [{ youtubeTitle: "Free <b>chat</b>" }, /angle brackets/],
    ];
    for (const [change, why] of cases) assert.match(problems(change).join("\n"), why, JSON.stringify(change).slice(0, 80));
  });
  it("say which one is missing or too long", () => {
    assert.deepEqual(parseCaptions({ ...TEST_CAPTIONS, tiktok: "  " }), { ok: false, message: "TikTok: write something here." });
    assert.deepEqual(parseCaptions({ ...TEST_CAPTIONS, youtubeTitle: "a".repeat(101) }), { ok: false, message: "YouTube title: keep it to 100 characters." });
  });
});

describe("a script put forward by an AI employee", () => {
  let w: World;
  let by: string;
  let employeeId: string;
  const deps = () => ({ db: w.db, now: w.ctx.now, store: w.store, voice: w.voice, runtimeName: "scripted" });
  const give = async (trial = false) => {
    const given = await giveTask({ db: w.db, now: w.ctx.now, runtimeName: "scripted" }, by, { employeeId, brief: { request: "Write video scripts about the free chat." }, budgetCents: 500, trial });
    assert.ok(given.ok, given.ok ? "" : given.message);
    return given.taskId;
  };
  const posts = () => w.db.select().from(w.schema.aiMediaPosts);
  const told = async (taskId: string) => (await w.content(taskId)).filter((c) => c.kind === "tool_result").map((c) => c.body);
  const DONE = { call: "submit_result", input: { summary: "Put a script forward." } };

  beforeEach(async () => {
    w = await aiWorld();
    w.ctx.verify = (ref) => verifyResult(w.db, ref, w.store);
    by = (await w.staff("dana", "founder")).userId;
    employeeId = (await w.hire({ name: "Social media manager", tools: SOCIAL_MEDIA_MANAGER.tools, taskBudgetCents: 500, monthlyBudgetCents: 5000 })).employee.id;
    await w.db.insert(w.schema.aiMediaAssets).values([{ kind: "kit", name: STUDIO.kit, hash: "k", remoteId: "file_kit" }, ...SCRIPT_GUIDES.map((name) => ({ kind: "guide", name, hash: "g", remoteId: `skill_${name}` }))]);
  });

  it("waits on the Videos page for a person, and nothing is made", async () => {
    const taskId = await give();
    w.runtime.script({ call: "propose_video", input: TEST_PROPOSAL }, DONE);
    const task = await w.advance(taskId);
    assert.equal(task.state, "done");
    const [post] = await posts();
    assert.deepEqual([post.state, post.proposedByTask, post.createdBy, post.approvedBy, post.videoTaskId], ["script", taskId, by, null, null]);
    assert.deepEqual(post.captions, TEST_CAPTIONS);
    assert.equal(post.script.look.ground, "deep green");
    assert.deepEqual(w.voice.said, []);
    assert.match((await w.task(taskId)).verifiedDetail ?? "", /^A video script was put forward/);
    // It is given the guides on writing, and only those.
    assert.deepEqual(w.runtime.published.at(-1)!.skills, [...SCRIPT_GUIDES].sort().map((g) => `skill_${g}`));
  });

  it("is refused with every problem at once, in the script and in the captions", async () => {
    const taskId = await give();
    const bad = { ...TEST_PROPOSAL, scenes: [{ ...TEST_PROPOSAL.scenes[0], say: "We guarantee it." }, ...TEST_PROPOSAL.scenes.slice(1)], captions: { ...TEST_CAPTIONS, youtube: "Come along." } };
    w.runtime.script({ call: "propose_video", input: bad }, { call: "propose_video", input: TEST_PROPOSAL }, DONE);
    assert.equal((await w.advance(taskId)).state, "done");
    const [refusal] = await told(taskId);
    assert.match(refusal, /promises a result[\s\S]*says "We"[\s\S]*YouTube description: it leaves out/);
    assert.equal((await posts()).length, 1);
  });

  it("may be one of several, never the same one twice, and three at most", async () => {
    const taskId = await give();
    const other = (n: number) => ({ call: "propose_video", input: { ...TEST_PROPOSAL, title: `Idea ${n}` } });
    w.runtime.script(other(1), other(1), other(2), other(3), DONE);
    assert.equal((await w.advance(taskId)).state, "done");
    assert.deepEqual((await posts()).map((p) => p.title).sort(), ["Idea 1", "Idea 2"]);
    assert.match((await w.task(taskId)).verifiedDetail ?? "", /^2 video scripts were put forward/);
  });

  it("is kept with a trial and not put on the Videos page", async () => {
    const taskId = await give(true);
    w.runtime.script({ call: "propose_video", input: TEST_PROPOSAL }, DONE);
    assert.equal((await w.advance(taskId)).state, "done");
    assert.equal((await posts()).length, 0);
    assert.match((await w.task(taskId)).verifiedDetail ?? "", /^Nothing was filed: the script was checked/);
  });

  it("can be learned from: the next task is told why one was refused, unless the reason names somebody", async () => {
    for (const [title, reason] of [["First", "Too gloomy for us."], ["Second", "Ask Zoe at zoe@elsewhere.example."]]) {
      const made = await writeScript(deps(), by, { ...TEST_SCRIPT, title });
      assert.ok(made.ok && (await refuseScript(deps(), made.id, reason)).ok);
    }
    const taskId = await give();
    w.runtime.script({ call: "list_videos" }, { call: "propose_video", input: TEST_PROPOSAL }, DONE);
    await w.advance(taskId);
    const [list] = await told(taskId);
    assert.match(list, /"First" \(refused\)[^\n]*Too gloomy for us\./);
    assert.match(list, /"Second" \(refused\)/);
    assert.doesNotMatch(list, /elsewhere/);
  });

  it("keeps its approval when only the words to post change", async () => {
    const made = await writeScript(deps(), by, TEST_SCRIPT);
    assert.ok(made.ok);
    const hash = (await posts())[0].scriptHash;
    assert.ok((await saveCaptions(deps(), made.id, TEST_CAPTIONS)).ok);
    const [after] = await w.db.select().from(w.schema.aiMediaPosts).where(eq(w.schema.aiMediaPosts.id, made.id));
    assert.equal(after.scriptHash, hash);
    // Nothing here can make a video: approving is still a person's step, and with no maker hired it is refused.
    assert.equal((await approveScript(deps(), by, made.id, hash)).ok, false);
    assert.ok((await refuseScript(deps(), made.id, "Not this one.")).ok);
    assert.equal((await saveCaptions(deps(), made.id, TEST_CAPTIONS)).ok, false);
  });
});
