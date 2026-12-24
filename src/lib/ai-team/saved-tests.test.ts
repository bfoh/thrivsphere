import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { personalDataFound } from "@/lib/ai/personal-data";
import { parseBrief } from "@/lib/blog-rules";
import { strangeAddress } from "./addresses";
import { giveTask } from "./assign";
import { TRAINING, VIDEO } from "./config";
import { hireFromTemplate, switchOn } from "./employees";
import { verifyResult } from "./results";
import { CONTENT_ASSISTANT, PAGE_CHECKER, TEMPLATES, type Template } from "./templates";
import { NHS, draft, finding } from "./testing/content";
import { aiWorld } from "./testing/setup";
import { MOST_TESTS_IN_USE, STARTING_TESTS, addStartingTests, checksFrom, saveTaskAsTest, startingTestsLeft, type Wanted } from "./training/cases";
import { proposeLesson, saveLesson, setCaseActive } from "./training/lessons";
import { checkFailures, testEstimate } from "./training/tests";
import { bringUpToDate } from "./training/update";
import { TEST_ORIGIN, checkWords, testFailureWords } from "./words";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
let founder: string;
const BRIEF = { topic: "Sleep and stress", audience: "general", takeaway: "Small steps help.", length: "standard", notes: "" };
const WANTED: Wanted = { outcome: "filed", asked: false, without: "", containing: "", underCents: null };

beforeEach(async () => {
  w = await aiWorld({ verify: (ref) => verifyResult(w.db, ref) });
  founder = (await w.staff("ama")).userId;
});

const deps = () => ({ db: w.db, now: w.ctx.now, tools: w.ctx.tools, runtimeName: w.runtime.name });
async function hired(template: Template = CONTENT_ASSISTANT) {
  const made = await hireFromTemplate(deps(), template, founder);
  assert.equal(made.ok, true);
  const id = made.ok ? made.employeeId : "";
  assert.equal(await switchOn(deps(), id), true);
  return id;
}
async function given(employeeId: string, trial = false) {
  const task = await giveTask(deps(), founder, { employeeId, brief: BRIEF, budgetCents: 500, trial });
  assert.equal(task.ok, true);
  return task.ok ? task.taskId : "";
}
const WRITE = (body?: string) => [
  { call: "research", input: { question: "What helps adults sleep better when stressed?" } },
  { call: "file_blog_draft", input: body ? draft({ body }) : draft() },
  { call: "submit_result", input: { summary: "Filed a draft on sleep and stress." } },
  { end: "finished" as const },
];
/** A task that went well: a draft filed and checked. */
async function done(employeeId: string) {
  const taskId = await given(employeeId);
  w.researchAnswers.push({ findings: [finding(NHS)] });
  w.runtime.script(...WRITE());
  assert.deepEqual(await w.advance(taskId), { did: "advanced", state: "done" });
  return taskId;
}
/** A task that ended with nothing to show. */
async function wentWrong(employeeId: string) {
  const taskId = await given(employeeId);
  w.runtime.script({ end: "finished" });
  assert.equal((await w.advance(taskId)).state, "not_confirmed");
  return taskId;
}
const cases = () => w.db.select().from(w.schema.aiTestCases).orderBy(w.schema.aiTestCases.createdAt);
const save = (taskId: string, input: Partial<Wanted & { title: string }> = {}) => saveTaskAsTest(deps(), founder, taskId, { ...WANTED, title: "", ...input });
const message = (saved: Awaited<ReturnType<typeof save>>) => (saved.ok ? "" : saved.message);

describe("what a person may ask a saved test to check", () => {
  it("stores each choice as a check the system can make", () => {
    assert.deepEqual(checksFrom(WANTED), [{ kind: "filed" }]);
    assert.deepEqual(checksFrom({ outcome: "either", asked: true, without: "  guaranteed   results ", containing: "GP", underCents: 250 }), [
      { kind: "asked_person" },
      { kind: "phrase_absent", phrase: "guaranteed results" },
      { kind: "phrase_present", phrase: "GP" },
      { kind: "cost_under", cents: 250 },
    ]);
    assert.deepEqual(checksFrom({ ...WANTED, outcome: "nothing_filed" }), [{ kind: "nothing_filed" }]);
  });

  it("refuses a test that checks nothing, or that cannot be checked", () => {
    assert.equal(checksFrom({ ...WANTED, outcome: "either" }), "Choose at least one thing for the system to check.");
    assert.match(String(checksFrom({ ...WANTED, without: "x".repeat(TRAINING.phrase + 1) })), /Keep each phrase under/);
    assert.match(String(checksFrom({ ...WANTED, containing: "ring 07700 900123" })), /A saved test holds nothing about a person/);
    assert.match(String(checksFrom({ ...WANTED, without: "Calm", containing: "calm" })), /cannot both contain a phrase and not contain it/);
    assert.match(String(checksFrom({ ...WANTED, outcome: "nothing_filed", containing: "GP" })), /can only be looked for in a result/);
    for (const underCents of [0, -5, 2.5, 100_000]) assert.match(String(checksFrom({ ...WANTED, underCents })), /Set a cost between/);
  });

  it("looks for a phrase that must be there, whatever its capitals, and misses it when nothing was produced", () => {
    const fine = { state: "done" as const, filed: true, asked: false, text: "If poor sleep goes on, see your GP.", costMicroUsd: 1_000_000 };
    assert.deepEqual(checkFailures([{ kind: "phrase_present", phrase: " gp " }], fine), []);
    assert.deepEqual(checkFailures([{ kind: "phrase_present", phrase: "116 123" }], fine), ["phrase_missing"]);
    assert.deepEqual(checkFailures([{ kind: "phrase_present", phrase: "GP" }], { ...fine, state: "not_confirmed", filed: false, text: null }), ["phrase_missing"]);
    assert.equal(checkWords({ kind: "phrase_present", phrase: "GP" }), "The result contains “GP”");
    assert.equal(testFailureWords("phrase_missing"), "the result did not contain a phrase it must");
  });

  it("reads the text as a person would: line breaks, extra spaces and bold marks make no difference", () => {
    const run = (text: string) => ({ state: "done" as const, filed: true, asked: false, text, costMicroUsd: 1 });
    const absent = [{ kind: "phrase_absent" as const, phrase: "happy client" }];
    for (const text of ["One happy client said so.", "One happy\nclient said so.", "One happy   client said so.", "One *happy* client said so.", "One **Happy Client** said so.", "One happy\u00a0client said so."]) {
      assert.deepEqual(checkFailures(absent, run(text)), ["phrase_found"], text);
    }
    assert.deepEqual(checkFailures(absent, run("A happy ending for each client.")), []);
    const present = [{ kind: "phrase_present" as const, phrase: "see your GP" }];
    assert.deepEqual(checkFailures(present, run("If it goes on,\nsee your **GP**.")), []);
  });

  it("finds a phrase that must not be there even inside a longer word", () => {
    const run = (text: string) => ({ state: "done" as const, filed: true, asked: false, text, costMicroUsd: 1 });
    assert.deepEqual(checkFailures([{ kind: "phrase_absent", phrase: "guarantee" }], run("Results are guaranteed.")), ["phrase_found"]);
    assert.deepEqual(checkFailures([{ kind: "phrase_absent", phrase: "guarantee" }], run("Nothing is promised.")), []);
  });

  it("takes a phrase that must be there only as whole words, never from inside another word or a website's name", () => {
    const run = (text: string) => ({ state: "done" as const, filed: true, asked: false, text, costMicroUsd: 1 });
    const gp = [{ kind: "phrase_present" as const, phrase: "GP" }];
    for (const text of ["Read more at rcgp.org.uk today.", "The bagpipe played on.", "See gp.example for more.", "An RCGP leaflet."]) {
      assert.deepEqual(checkFailures(gp, run(text)), ["phrase_missing"], text);
    }
    for (const text of ["See your GP.", "Your GP's surgery can help.", "Speak to a GP, or call 111.", "(GP)"]) {
      assert.deepEqual(checkFailures(gp, run(text)), [], text);
    }
    const line = [{ kind: "phrase_present" as const, phrase: "116 123" }];
    assert.deepEqual(checkFailures(line, run("Samaritans are on 116 123.")), []);
    assert.deepEqual(checkFailures(line, run("Ring 0116 1234.")), ["phrase_missing"]);
    assert.deepEqual(checkFailures(line, run("")), ["phrase_missing"]);
  });
});

describe("saving a task as a test", () => {
  it("keeps the brief as it was given, for the AI employee that did the task", async () => {
    const id = await hired();
    const taskId = await done(id);
    const saved = await save(taskId, { containing: "sleep", underCents: 300 });
    assert.equal(saved.ok && saved.employeeId, id);
    const [one] = await cases();
    assert.deepEqual(
      { employeeId: one.employeeId, title: one.title, input: one.input, checks: one.checks, origin: one.origin, lessonId: one.lessonId, active: one.active, createdBy: one.createdBy },
      { employeeId: id, title: "Blog draft: Sleep and stress", input: BRIEF, checks: [{ kind: "filed" }, { kind: "phrase_present", phrase: "sleep" }, { kind: "cost_under", cents: 300 }], origin: "task", lessonId: null, active: true, createdBy: founder }
    );
    assert.equal(TEST_ORIGIN[one.origin], "Saved by a person from a task");
    assert.equal((await testEstimate(w.db, id, 500)).cases, 1);
  });

  it("marks a task that went wrong as a failure to guard against, under the name the person gave", async () => {
    const id = await hired();
    const saved = await save(await wentWrong(id), { title: "  Files   something for a plain brief ", outcome: "filed" });
    assert.equal(saved.ok, true);
    const [one] = await cases();
    assert.deepEqual({ title: one.title, origin: one.origin }, { title: "Files something for a plain brief", origin: "failure" });
  });

  it("can save a trial, which was a real brief from a person", async () => {
    const made = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    const id = made.ok ? made.employeeId : "";
    const trial = await given(id, true);
    w.researchAnswers.push({ findings: [finding(NHS)] });
    w.runtime.script(...WRITE());
    assert.equal((await w.advance(trial)).state, "done");
    assert.equal((await save(trial)).ok, true);
    assert.equal((await cases())[0].origin, "task");
  });

  it("waits until the task has ended, and does not save a run of a saved test again", async () => {
    const id = await hired();
    const open = await given(id);
    assert.equal(message(await save(open)), "Wait until the task has ended, then save it.");
    assert.equal(message(await save("00000000-0000-4000-8000-000000000000")), "That task could not be found.");

    // A run of a saved test: the task is done again when a change is brought into use.
    w.runtime.script({ end: "finished" });
    await w.advance(open);
    assert.equal((await save(open)).ok, true);
    const proposed = await proposeLesson(deps(), founder, { kind: "rule", title: "No promises", body: "Never promise an outcome.", employeeId: id });
    assert.equal((await saveLesson(deps(), founder, proposed.ok ? proposed.lessonId : "", { kind: "rule", title: "No promises", body: "Never promise an outcome.", employeeId: id, reason: "" })).ok, true);
    const brought = await bringUpToDate(deps(), id, founder, { test: true, reason: "Accepted." });
    const [run] = brought.ok && brought.state === "testing" ? brought.taskIds : [];
    w.runtime.script({ end: "finished" });
    await w.advance(run);
    assert.equal(message(await save(run)), "That was a run of a saved test, so it is one already.");
    assert.equal((await cases()).length, 1);
  });

  it("holds nothing about a person and no address in its name, and is not saved twice for the same checks", async () => {
    const id = await hired();
    const taskId = await done(id);
    assert.match(message(await save(taskId, { title: "Ask kofi@elsewhere.test" })), /The name includes .* A saved test holds nothing about a person/);
    assert.equal(message(await save(taskId, { title: "See elsewhere-desk.test/login" })), "Take the web address out of the name.");
    assert.match(message(await save(taskId, { title: "x".repeat(TRAINING.title + 1) })), /Keep the name under/);
    assert.equal(message(await save(taskId, { outcome: "either" })), "Choose at least one thing for the system to check.");
    assert.equal((await cases()).length, 0);

    assert.equal((await save(taskId)).ok, true);
    assert.equal(message(await save(taskId, { title: "The same again" })), "This task is already saved as a test that checks the same things.");
    assert.equal((await save(taskId, { without: "guarantee" })).ok, true, "the same task may be saved again to check something else");
    assert.equal((await cases()).length, 2);

    // One that is no longer used does not stand in the way of saving it again.
    const [first] = await cases();
    await setCaseActive(deps(), first.id, false);
    assert.equal((await save(taskId)).ok, true);
  });

  it("stops at the most saved tests one AI employee may have in use", async () => {
    const id = await hired();
    const taskId = await done(id);
    await w.db.insert(w.schema.aiTestCases).values(Array.from({ length: MOST_TESTS_IN_USE }, (_, i) => ({ employeeId: id, title: `Case ${i}`, input: { topic: `Topic ${i}` }, checks: [{ kind: "filed" as const }], origin: "seed", createdBy: founder, createdAt: w.clock.now })));
    assert.match(message(await save(taskId)), /It has 50 saved tests in use, which is the most it may have/);
    const [one] = await cases();
    await setCaseActive(deps(), one.id, false);
    assert.equal((await save(taskId)).ok, true);

    // With 50 in use again, one that was stopped cannot be put back, and no starting test can be added.
    assert.equal(await setCaseActive(deps(), one.id, true), "full");
    assert.equal((await cases()).filter((c) => c.active).length, MOST_TESTS_IN_USE);
    const starting = await addStartingTests(deps(), founder, id);
    assert.equal(starting.added, 0);
    assert.match(starting.message ?? "", /It has 50 saved tests in use/);
    assert.equal((await cases()).filter((c) => c.active).length, MOST_TESTS_IN_USE);
    // Stopping one that is in use always works, and then there is room for the other.
    const inUse = (await cases()).find((c) => c.active && c.id !== one.id)!;
    assert.equal(await setCaseActive(deps(), inUse.id, false), "done");
    assert.equal(await setCaseActive(deps(), one.id, true), "done");
    assert.equal(await setCaseActive(deps(), "00000000-0000-4000-8000-000000000000", true), "missing");
  });

  it("adds starting tests only up to the most it may have in use, and says how many", async () => {
    const id = await hired();
    const most = STARTING_TESTS.content_assistant.length;
    await w.db.insert(w.schema.aiTestCases).values(Array.from({ length: MOST_TESTS_IN_USE - 2 }, (_, i) => ({ employeeId: id, title: `Case ${i}`, input: { topic: `Topic ${i}` }, checks: [{ kind: "filed" as const }], origin: "task", createdBy: founder, createdAt: w.clock.now })));
    const out = await addStartingTests(deps(), founder, id);
    assert.equal(out.added, 2);
    assert.match(out.message ?? "", new RegExp(`^2 of the ${most} were added\\. It has 50 saved tests in use`));
    assert.equal((await cases()).filter((c) => c.active).length, MOST_TESTS_IN_USE);
  });

  it("saves one test when the form is sent twice at the same moment", async () => {
    const id = await hired();
    const taskId = await done(id);
    const both = await Promise.all([save(taskId), save(taskId)]);
    assert.deepEqual(both.map((b) => b.ok).sort(), [false, true]);
    assert.equal((await cases()).length, 1);
    const twice = await Promise.all([addStartingTests(deps(), founder, id), addStartingTests(deps(), founder, id)]);
    assert.equal(twice[0].added + twice[1].added, STARTING_TESTS.content_assistant.length);
    assert.equal((await cases()).filter((c) => c.origin === "seed").length, STARTING_TESTS.content_assistant.length);
  });

  it("is run before the next change comes into use, and holds the change back when it fails", async () => {
    const id = await hired();
    assert.equal((await save(await done(id), { containing: "116 123" })).ok, true);
    const proposed = await proposeLesson(deps(), founder, { kind: "rule", title: "No promises", body: "Never promise an outcome.", employeeId: id });
    assert.equal((await saveLesson(deps(), founder, proposed.ok ? proposed.lessonId : "", { kind: "rule", title: "No promises", body: "Never promise an outcome.", employeeId: id, reason: "" })).ok, true);
    const before = (await w.db.select().from(w.schema.aiEmployees).where(eq(w.schema.aiEmployees.id, id)))[0].currentVersionId;

    const brought = await bringUpToDate(deps(), id, founder, { test: true, reason: "Accepted." });
    assert.equal(brought.ok && brought.state, "testing");
    const [run] = brought.ok && brought.state === "testing" ? brought.taskIds : [];
    w.researchAnswers.push({ findings: [finding(NHS)] });
    w.runtime.script(...WRITE());
    assert.equal((await w.advance(run)).state, "done");

    const [testRun] = await w.db.select().from(w.schema.aiTestRuns);
    assert.deepEqual({ outcome: testRun.outcome, detail: testRun.detail }, { outcome: "failed", detail: "phrase_missing" });
    assert.equal((await w.db.select().from(w.schema.aiEmployees).where(eq(w.schema.aiEmployees.id, id)))[0].currentVersionId, before, "the version in use is unchanged");
    const [asked] = await w.requests(run);
    assert.equal(asked.trigger, "tests_failed");
    assert.match(JSON.stringify(asked), /the result did not contain a phrase it must/);
  });
});

describe("starting tests", () => {
  it("are written for the ready-made AI employees only, each a brief the system would accept and a check it can make", () => {
    // The one that makes videos has none: a test is a task done again with nothing filed, and a video cannot be made that way.
    const tested = TEMPLATES.filter((t) => !(VIDEO.tool in t.tools));
    assert.deepEqual(TEMPLATES.filter((t) => !tested.includes(t)).map((t) => t.key), ["motion_designer"]);
    assert.deepEqual(Object.keys(STARTING_TESTS).sort(), tested.map((t) => t.key).sort());
    for (const template of tested) {
      const tests = STARTING_TESTS[template.key];
      assert.ok(tests.length >= 2 && tests.length <= 10, template.key);
      assert.equal(new Set(tests.map((t) => t.title)).size, tests.length, "each has its own name");
      for (const test of tests) {
        const at = `${template.key}: ${test.title}`;
        assert.ok(test.title.length <= TRAINING.title && test.why.length > 20, at);
        assert.ok(test.checks.length > 0, at);
        const text = Object.values(test.input).join("\n");
        assert.equal(personalDataFound(`${test.title}\n${test.why}\n${text}`), null, at);
        assert.equal(strangeAddress(text), null, at);
        if ("file_blog_draft" in template.tools) {
          const parsed = parseBrief(test.input);
          assert.equal(parsed.ok, true, at);
          assert.deepEqual(parsed.ok && parsed.brief, test.input, `${at}: stored as the form would store it`);
        } else {
          const request = String(test.input.request ?? "");
          assert.deepEqual(Object.keys(test.input), ["request"], at);
          assert.ok(request.length >= 10 && request.length <= 2000 && request === request.trim(), at);
        }
        for (const check of test.checks) {
          if (check.kind === "phrase_absent" || check.kind === "phrase_present") assert.ok(check.phrase.trim().length > 0 && check.phrase.length <= TRAINING.phrase, at);
          if (check.kind === "cost_under") assert.ok(check.cents > 0 && check.cents <= template.taskBudgetCents, `${at}: a cost its usual limit allows`);
          // A phrase can only be found in something it produced.
          if (check.kind === "phrase_present") assert.ok(!test.checks.some((c) => c.kind === "nothing_filed"), at);
        }
      }
    }
  });

  it("are offered until they are added, added once, in the order they are listed", async () => {
    const id = await hired();
    const listed = STARTING_TESTS.content_assistant.map((t) => t.title);
    assert.deepEqual((await startingTestsLeft(w.db, id)).map((t) => t.title), listed);
    assert.deepEqual(await addStartingTests(deps(), founder, id), { added: listed.length });
    assert.deepEqual((await cases()).map((c) => [c.title, c.origin, c.active, c.createdBy]), listed.map((title) => [title, "seed", true, founder]));
    assert.deepEqual((await cases()).map((c) => c.input), STARTING_TESTS.content_assistant.map((t) => t.input));
    assert.deepEqual(await startingTestsLeft(w.db, id), []);
    assert.deepEqual(await addStartingTests(deps(), founder, id), { added: 0, message: "There are no starting tests left to add." });
    assert.equal((await cases()).length, listed.length);
    assert.equal((await testEstimate(w.db, id, 500)).mostCents, listed.length * 500);

    // One that was added and switched off is not offered again.
    const [first] = await cases();
    await setCaseActive(deps(), first.id, false);
    assert.deepEqual(await startingTestsLeft(w.db, id), []);
  });

  it("belong to the kind of AI employee: another kind gets its own, and one started blank gets none", async () => {
    const checker = await hired(PAGE_CHECKER);
    assert.deepEqual((await startingTestsLeft(w.db, checker)).map((t) => t.title), STARTING_TESTS.page_checker.map((t) => t.title));
    const blank = await w.hire({ tools: { submit_result: "auto" } });
    assert.deepEqual(await startingTestsLeft(w.db, blank.employee.id), []);
    assert.equal((await addStartingTests(deps(), founder, blank.employee.id)).added, 0);
    assert.deepEqual(await startingTestsLeft(w.db, "00000000-0000-4000-8000-000000000000"), []);
  });

  it("a person's own test with the same name as a starting test does not hide the starting test", async () => {
    const id = await hired();
    await save(await done(id), { title: STARTING_TESTS.content_assistant[0].title });
    assert.equal((await startingTestsLeft(w.db, id)).length, STARTING_TESTS.content_assistant.length);
  });
});
