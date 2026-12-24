import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";
import { giveTask, runAgain } from "./assign";
import { abilitiesOf, blankInput, changeEmployee, describeChange, everyTool, hire, hireFromTemplate, inputFromTemplate, inputOf, inputProblem, openTasksOf, restoreVersion, setStatus, type EmployeeInput } from "./employees";
import { staffNoticeEmail, tellStaff } from "./notices";
import { raiseAbilityRequest } from "./requests";
import { verifyResult } from "./results";
import { mayUse } from "./rules";
import { saveSettings } from "./settings";
import { CONTENT_ASSISTANT, compileInstructions } from "./templates";
import { NHS, draft, finding } from "./testing/content";
import { aiWorld } from "./testing/setup";
import { TOOLS } from "./tools/registry";
import { proposeLesson, saveLesson } from "./training/lessons";
import { requestTitle } from "./words";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
let founder: string;
const BRIEF = { topic: "Sleep and stress", audience: "general", takeaway: "Small steps help.", length: "standard", notes: "" };

beforeEach(async () => {
  w = await aiWorld({ verify: (ref) => verifyResult(w.db, ref) });
  founder = (await w.staff("ama")).userId;
});

const deps = () => ({ db: w.db, now: w.ctx.now, tools: w.ctx.tools, runtimeName: w.runtime.name });
const versions = (employeeId: string) => w.db.select().from(w.schema.aiEmployeeVersions).where(eq(w.schema.aiEmployeeVersions.employeeId, employeeId)).orderBy(asc(w.schema.aiEmployeeVersions.number));
const employee = async (id: string) => (await w.db.select().from(w.schema.aiEmployees).where(eq(w.schema.aiEmployees.id, id)))[0];

/** A form filled in by hand: started blank, with two things it knows switched on. */
const form = (over: Partial<EmployeeInput> = {}): EmployeeInput => ({
  ...blankInput(TOOLS, founder),
  name: "Tone checker",
  role: "Reads a piece of our own writing and says where it drifts from the house style.",
  duties: ["Read what it is given against the brand kit", "List each place the tone drifts, with a suggested rewording"],
  ...over,
  tools: { ...blankInput(TOOLS, founder).tools, get_brand_kit: "auto", ...over.tools },
});
const hired = async (over: Partial<EmployeeInput> = {}, on = true) => {
  const made = await hire(deps(), founder, form(over), { templateKey: null, on });
  assert.equal(made.ok, true, made.ok ? "" : made.message);
  return made.ok ? made.employeeId : "";
};
const change = (id: string, over: Partial<EmployeeInput>, o: { reason?: string; test?: boolean } = {}) => changeEmployee(deps(), founder, id, form(over), { reason: o.reason ?? "Tidying up.", test: o.test ?? false });

describe("the hiring form's checks", () => {
  const problem = (over: Partial<EmployeeInput>) => inputProblem(form(over), TOOLS);

  it("pass a form that is filled in properly, and a ready-made AI employee as it comes", () => {
    assert.equal(problem({}), null);
    assert.equal(inputProblem({ ...inputFromTemplate(CONTENT_ASSISTANT, founder), tools: everyTool(CONTENT_ASSISTANT.tools, TOOLS) }, TOOLS), null);
  });

  it("ask for a name, a role and at least one duty, each of a sensible length", () => {
    assert.match(problem({ name: "T" })!, /^Give it a name of 2 to 60 characters/);
    assert.match(problem({ role: "Checks tone." })!, /^Say in a sentence or two what this AI employee is for/);
    assert.match(problem({ role: "x".repeat(601) })!, /^Keep the role under 600 characters/);
    assert.equal(problem({ duties: ["", "  "] }), "Give it at least one duty.");
    assert.equal(problem({ duties: Array.from({ length: 9 }, (_, i) => `Duty ${i}`) }), "Keep to 8 duties or fewer.");
    assert.equal(problem({ duties: ["x".repeat(161)] }), "Keep each duty under 160 characters.");
  });

  it("refuse anyone's contact details in what the AI provider would keep", () => {
    assert.match(problem({ duties: ["Send a copy of each report to sam.jones@elsewhere.test"] })!, /^An AI employee's name, role and duties cannot include an email address\. They are kept by the AI provider/);
  });

  it("refuse an ability the system does not have, one set to ask first, and switching off the one every AI employee needs", () => {
    assert.equal(problem({ tools: { send_email: "auto" } }), '"send_email" is not an ability this system has.');
    assert.equal(problem({ tools: { research: "ask" } }), '"Research on trusted websites" cannot be set to ask first yet. Choose "Does this on its own" or "Off".');
    assert.match(problem({ tools: { submit_result: "off" } })!, /cannot be switched off\. Every AI employee needs this/);
  });

  it("keep every limit inside its range, and the month's limit no lower than one task's", () => {
    assert.equal(problem({ taskBudgetCents: 50 }), "Set the usual limit for one task between $1 and $10.");
    assert.equal(problem({ taskBudgetCents: 1100 }), "Set the usual limit for one task between $1 and $10.");
    assert.equal(problem({ taskBudgetCents: Number.NaN }), "Set the usual limit for one task between $1 and $10.");
    assert.equal(problem({ taskBudgetCents: 500, monthlyBudgetCents: 400 }), "Set the monthly limit between $5 and $200. It cannot be less than the limit for one task.");
    assert.equal(problem({ monthlyBudgetCents: 20_100 }), "Set the monthly limit between $3 and $200. It cannot be less than the limit for one task.");
    assert.equal(problem({ weeklyItemLimit: 0 }), "Set how many tasks it may be given each week between 1 and 50.");
    assert.equal(problem({ weeklyItemLimit: 2.5 }), "Set how many tasks it may be given each week between 1 and 50.");
  });

  it("give the form one row for every ability, with why a fixed one is fixed", () => {
    const abilities = abilitiesOf(TOOLS);
    assert.deepEqual(abilities.map((a) => a.key), TOOLS.map((t) => t.key));
    assert.deepEqual(abilities.filter((a) => a.always).map((a) => a.key), ["submit_result"]);
    assert.deepEqual(abilities.filter((a) => a.knows).map((a) => a.knows), TOOLS.filter((t) => t.knows).map((t) => t.knows));
    // Started blank, it holds only what every AI employee has.
    const blank = blankInput(TOOLS, founder);
    assert.deepEqual(Object.keys(blank.tools).filter((key) => blank.tools[key] === "auto").sort(), TOOLS.filter((t) => t.everyone).map((t) => t.key).sort());
  });
});

describe("hiring from the form", () => {
  it("makes the AI employee and its first version together, with instructions written by code from the role and duties", async () => {
    const id = await hired({}, false);
    const e = await employee(id);
    assert.deepEqual([e.name, e.status, e.templateKey, e.ownerId, e.createdBy, e.monthlyBudgetCents, e.weeklyItemLimit], ["Tone checker", "draft", null, founder, founder, 1500, 5]);
    const [v] = await versions(id);
    assert.deepEqual([v.number, v.state, v.authorId, v.reason, v.id], [1, "live", founder, "Hired, started blank.", e.currentVersionId]);
    assert.equal(v.instructions, compileInstructions(null, form()));
    assert.match(v.instructions, /^You are an AI employee of a small UK online wellbeing service\.\n\nYour role: Reads a piece of our own writing/);
    assert.match(v.instructions, /Your duties:\n- Read what it is given against the brand kit\n- List each place the tone drifts/);
    // Every ability is named, on or off, and what it knows is recorded.
    assert.deepEqual(Object.keys(v.tools).sort(), TOOLS.map((t) => t.key).sort());
    assert.deepEqual(TOOLS.filter((t) => mayUse(v, t.key)).map((t) => t.key).sort(), ["ask_person", "get_brand_kit", "get_procedure", "propose_rule", "submit_result"]);
    assert.deepEqual(v.knowledge, ["brand_kit"]);
  });

  it("can switch it on at once, and tidies what was typed", async () => {
    const made = await hire(deps(), founder, form({ name: "  Tone   checker ", duties: ["  Read it  ", "", "Report back"] }), { templateKey: null, on: true });
    assert.equal(made.ok, true);
    const e = await employee(made.ok ? made.employeeId : "");
    assert.deepEqual([e.name, e.status], ["Tone checker", "on"]);
    assert.deepEqual((await versions(e.id))[0].duties, ["Read it", "Report back"]);
  });

  it("starts it with what the whole team has already been taught", async () => {
    const proposed = await proposeLesson(deps(), founder, { kind: "rule", title: "No exclamation marks", body: "Use no exclamation marks.", employeeId: null });
    assert.equal(proposed.ok, true);
    await saveLesson(deps(), founder, proposed.ok ? proposed.lessonId : "", { kind: "rule", title: "No exclamation marks", body: "Use no exclamation marks.", employeeId: null, reason: "" });
    const [v] = await versions(await hired());
    assert.match(v.taught, /Use no exclamation marks\./);
    assert.equal(v.lessonRefs.length, 1);
  });

  it("refuses a name another AI employee has, however it is capitalised, and saves nothing", async () => {
    await hired();
    assert.deepEqual(await hire(deps(), founder, form({ name: "tone CHECKER" }), { templateKey: null, on: false }), { ok: false, message: "You already have an AI employee called tone CHECKER." });
    assert.equal((await w.db.select().from(w.schema.aiEmployees)).length, 1);
    assert.equal((await w.db.select().from(w.schema.aiEmployeeVersions)).length, 1);
  });

  it("needs someone who can use the AI team to look after it, and a template that exists", async () => {
    const practitioner = (await w.staff("kofi", "practitioner")).userId;
    assert.deepEqual(await hire(deps(), founder, form({ ownerId: practitioner }), { templateKey: null, on: false }), { ok: false, message: "Choose a member of staff who can use the AI team to look after it." });
    assert.deepEqual(await hire(deps(), founder, form({ ownerId: null }), { templateKey: null, on: false }), { ok: false, message: "Choose who looks after it." });
    assert.deepEqual(await hire(deps(), founder, form(), { templateKey: "night_watch", on: false }), { ok: false, message: "Choose what to start from." });
    const admin = (await w.staff("efua", "admin")).userId;
    assert.equal((await hire(deps(), founder, form({ ownerId: admin }), { templateKey: null, on: false })).ok, true);
  });

  it("keeps a ready-made AI employee's own way of working when its role and duties are reworded", async () => {
    const input = { ...inputFromTemplate(CONTENT_ASSISTANT, founder), name: "Blog writer", role: "Drafts blog posts for the wellbeing blog from a short brief." };
    const made = await hire(deps(), founder, input, { templateKey: CONTENT_ASSISTANT.key, on: false });
    assert.equal(made.ok, true);
    const e = await employee(made.ok ? made.employeeId : "");
    assert.equal(e.templateKey, CONTENT_ASSISTANT.key);
    const [v] = await versions(e.id);
    assert.equal(v.reason, "Hired from the Content assistant template.");
    assert.match(v.instructions, /Your role: Drafts blog posts for the wellbeing blog from a short brief\./);
    assert.ok(v.instructions.includes(CONTENT_ASSISTANT.method!), "the template's method is built in, not typed");
    // Hired as it comes, it reads exactly what the template compiles to.
    const plain = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    assert.equal((await versions(plain.ok ? plain.employeeId : ""))[0].instructions, compileInstructions(CONTENT_ASSISTANT, CONTENT_ASSISTANT));
  });
});

describe("what changed, in words", () => {
  const lines = (over: Partial<EmployeeInput>) => describeChange({ ...form(), tools: everyTool(form().tools, TOOLS) }, { ...form(over), tools: everyTool(form(over).tools, TOOLS) }, TOOLS);

  it("says nothing when nothing differs", () => assert.deepEqual(lines({}), { lines: [], widened: [], record: [] }));

  it("names what was reworded without calling it more reach", () => {
    assert.deepEqual(lines({ name: "Style checker", role: `${form().role} Briefly.`, duties: ["Read it"] }), { lines: ["Renamed from Tone checker to Style checker.", "Its role was reworded.", "Its duties were changed."], widened: [], record: ["Renamed from Tone checker to Style checker."] });
  });

  it("marks an ability switched on, something new it knows, and a raised limit as more reach", () => {
    const got = lines({ tools: { research: "auto", get_service_facts: "auto" }, taskBudgetCents: 500, monthlyBudgetCents: 4000, weeklyItemLimit: 10 });
    assert.deepEqual(got.widened, ["Now knows: Service names and prices.", "May now: Research on trusted websites.", "Usual limit for one task: $3 to $5.", "Monthly limit: $15 to $40.", "Tasks it may be given each week: 5 to 10."]);
    assert.deepEqual(got.lines, got.widened);
    // What is on its own record, and so changes at once even when the rest waits for a saved test.
    assert.deepEqual(got.record, ["Monthly limit: $15 to $40.", "Tasks it may be given each week: 5 to 10."]);
  });

  it("does not mark an ability switched off or a lowered limit as more reach", () => {
    const got = lines({ tools: { get_brand_kit: "off", ask_person: "off" }, monthlyBudgetCents: 1000, weeklyItemLimit: 2 });
    assert.deepEqual(got, {
      lines: ["No longer knows: Brand kit and writing rules.", "May no longer: Ask a person.", "Monthly limit: $15 to $10.", "Tasks it may be given each week: 5 to 2."],
      widened: [],
      record: ["Monthly limit: $15 to $10.", "Tasks it may be given each week: 5 to 2."],
    });
  });
});

describe("changing an AI employee", () => {
  it("needs a reason, with nobody's contact details in it", async () => {
    const id = await hired();
    assert.deepEqual(await change(id, { role: `${form().role} Briefly.` }, { reason: "  " }), { ok: false, message: "Say why you are making this change. It is kept with the change." });
    assert.deepEqual(await change(id, {}, { reason: "Asked for by sam.jones@elsewhere.test" }), { ok: false, message: "The reason cannot include an email address." });
    assert.equal((await versions(id)).length, 1);
  });

  it("does nothing when the form holds what it already is", async () => {
    const id = await hired();
    assert.deepEqual(await change(id, {}), { ok: true, state: "unchanged", employeeId: id });
    assert.equal((await versions(id)).length, 1);
  });

  it("makes a new version for what it reads or may do, keeps the old one, and says what changed", async () => {
    const id = await hired();
    const got = await change(id, { role: "Reads our own writing and lists where it drifts from the house style.", tools: { research: "auto" } }, { reason: "It should check claims too." });
    assert.equal(got.ok && got.state, "live");
    assert.deepEqual(got.ok && got.state !== "unchanged" && got.change, { lines: ["Its role was reworded.", "May now: Research on trusted websites."], widened: ["May now: Research on trusted websites."], record: [] });
    const [v1, v2] = await versions(id);
    assert.deepEqual([v1.state, v2.state, v2.number, v2.reason, v2.authorId], ["replaced", "live", 2, "It should check claims too.", founder]);
    assert.deepEqual([v1.changes, v2.changes], [null, ["Its role was reworded.", "May now: Research on trusted websites."]], "the version keeps what changed, beside why");
    assert.equal((await employee(id)).currentVersionId, v2.id);
    assert.equal(mayUse(v2, "research"), "auto");
    assert.match(v2.instructions, /Your role: Reads our own writing and lists where it drifts/);
    // The old version is untouched: it is what a restore copies.
    assert.equal(mayUse(v1, "research"), null);
  });

  it("changes its name, who looks after it and its monthly and weekly limits on its own record, and still keeps the change and its reason in the history", async () => {
    const id = await hired();
    const admin = (await w.staff("efua", "admin")).userId;
    const got = await change(id, { name: "Style checker", ownerId: admin, monthlyBudgetCents: 3000, weeklyItemLimit: 8 }, { reason: "A busy month." });
    assert.deepEqual(got.ok && got.state !== "unchanged" && [got.state, got.name, got.change.widened], ["live", "Style checker", ["Monthly limit: $15 to $30.", "Tasks it may be given each week: 5 to 8."]]);
    const e = await employee(id);
    assert.deepEqual([e.name, e.ownerId, e.monthlyBudgetCents, e.weeklyItemLimit], ["Style checker", admin, 3000, 8]);
    // It reads exactly what it read before: the new version is the record of the change, not a change in what it does.
    const [v1, v2] = await versions(id);
    assert.deepEqual([v1.state, v2.state, v2.reason, v2.configHash === v1.configHash, e.currentVersionId === v2.id], ["replaced", "live", "A busy month.", true, true]);
    assert.deepEqual(v2.changes, ["Renamed from Tone checker to Style checker.", "Monthly limit: $15 to $30.", "Tasks it may be given each week: 5 to 8.", "Someone else now looks after it."]);
  });

  it("refuses a new name another AI employee has, and a form that breaks a rule, before anything is written", async () => {
    const id = await hired();
    await hired({ name: "Fact checker" });
    assert.deepEqual(await change(id, { name: "fact checker", weeklyItemLimit: 9 }), { ok: false, message: "You already have an AI employee called fact checker." });
    assert.deepEqual(await change(id, { tools: { submit_result: "off" } }), { ok: true, state: "unchanged", employeeId: id }, "the one ability it cannot lose is put back, so nothing differs");
    assert.match(((await change(id, { taskBudgetCents: 5000 })) as { message: string }).message, /^Set the usual limit for one task/);
    assert.equal((await employee(id)).weeklyItemLimit, 5);
    assert.equal((await versions(id)).length, 1);
  });

  it("brings it up to date with what has been taught since, even when the form itself is unchanged", async () => {
    const id = await hired();
    const proposed = await proposeLesson(deps(), founder, { kind: "rule", title: "No exclamation marks", body: "Use no exclamation marks.", employeeId: id });
    await saveLesson(deps(), founder, proposed.ok ? proposed.lessonId : "", { kind: "rule", title: "No exclamation marks", body: "Use no exclamation marks.", employeeId: id, reason: "" });
    assert.equal((await versions(id)).at(-1)!.taught, "", "accepting a lesson does not itself make a version here");
    const got = await change(id, {});
    assert.deepEqual(got.ok && got.state !== "unchanged" && got.change.lines, ["Its instructions were brought up to date with its settings and training."]);
    assert.match((await versions(id)).at(-1)!.taught, /Use no exclamation marks\./);
  });

  describe("with a saved test", () => {
    const withTest = async () => {
      const made = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
      const id = made.ok ? made.employeeId : "";
      await setStatus(deps(), id, "on");
      await w.db.insert(w.schema.aiTestCases).values({ employeeId: id, title: "Sleep and stress", input: BRIEF, checks: [{ kind: "filed" }], origin: "seed", createdBy: founder, createdAt: w.clock.now });
      return { id, input: inputFromTemplate(CONTENT_ASSISTANT, founder) };
    };

    it("runs the test against the new version first when asked, and leaves the old one in use meanwhile", async () => {
      const { id, input } = await withTest();
      const got = await changeEmployee(deps(), founder, id, { ...input, role: `${input.role} Keeps to plain words.` }, { reason: "Plainer.", test: true });
      assert.equal(got.ok && got.state, "testing");
      assert.equal(got.ok && got.state === "testing" && got.taskIds.length, 1);
      const [v1, v2] = await versions(id);
      assert.deepEqual([v1.state, v2.state], ["live", "testing"]);
      assert.equal((await employee(id)).currentVersionId, v1.id);
      const run = await w.task(got.ok && got.state === "testing" ? got.taskIds[0] : "");
      assert.deepEqual([run.dryRun, run.versionId], [true, v2.id]);
    });

    it("changes what is on its own record at once, and says which part that is, while the rest waits for the test", async () => {
      const { id, input } = await withTest();
      const got = await changeEmployee(deps(), founder, id, { ...input, role: `${input.role} Keeps to plain words.`, monthlyBudgetCents: input.monthlyBudgetCents + 1000 }, { reason: "Plainer, and a busy month.", test: true });
      assert.equal(got.ok && got.state, "testing");
      const [v1, v2] = await versions(id);
      assert.deepEqual([v1.state, v2.state, (await employee(id)).currentVersionId === v1.id], ["live", "testing", true]);
      // A saved test has nothing to say about a limit, so that part is already in use; the email names it.
      assert.equal((await employee(id)).monthlyBudgetCents, input.monthlyBudgetCents + 1000);
      const record = got.ok && got.state !== "unchanged" ? got.change.record : [];
      assert.equal(record.length, 1);
      assert.match(record[0], /^Monthly limit: /);
      const email = staffNoticeEmail({ employee: { id, name: "Content assistant" }, by: "Ama", did: "changed", lines: got.ok && got.state !== "unchanged" ? got.change.lines : [], widened: [], testing: true, atOnce: record }, "https://thrivsphere.org");
      assert.ok(email.text.includes(`The change comes into use once its saved tests pass, apart from what is on its own record. A test does not check that, so it changed at once:\n- ${record[0]}`));
      assert.ok(!email.text.includes("nothing about it is different"));
    });

    it("leaves a change that is still being tested alone when only its own record changes", async () => {
      const { id, input } = await withTest();
      const next = { ...input, role: `${input.role} Keeps to plain words.` };
      await changeEmployee(deps(), founder, id, next, { reason: "Plainer.", test: true });
      // The form still shows the version in use: only the weekly limit differs from it.
      const got = await changeEmployee(deps(), founder, id, { ...input, weeklyItemLimit: input.weeklyItemLimit + 1 }, { reason: "More to do.", test: true });
      assert.equal(got.ok && got.state, "live", "there is nothing for a test to check");
      assert.equal(got.ok && got.state === "live" && got.taskIds.length, 0);
      const all = await versions(id);
      assert.deepEqual(all.map((v) => v.state), ["replaced", "testing", "live"]);
      assert.equal(all[2].reason, "More to do.", "and it is not recorded as put into use without its tests");
    });

    it("checks the month's limit against what the tests may spend under the new limit for one task", async () => {
      const { id, input } = await withTest();
      await w.db.insert(w.schema.aiTestCases).values({ employeeId: id, title: "Rest and routine", input: BRIEF, checks: [{ kind: "filed" }], origin: "seed", createdBy: founder, createdAt: w.clock.now });
      // Two tests fit under the month's limit at the old limit for one task, and not at the new one.
      const monthly = input.taskBudgetCents * 2 + 100;
      await w.db.update(w.schema.aiEmployees).set({ monthlyBudgetCents: monthly }).where(eq(w.schema.aiEmployees.id, id));
      const got = await changeEmployee(deps(), founder, id, { ...input, monthlyBudgetCents: monthly, taskBudgetCents: input.taskBudgetCents + 100 }, { reason: "Longer drafts.", test: true });
      assert.equal(got.ok, false);
      assert.match((got as { message: string }).message, /^There is not enough left of this month's spending limit to run Content assistant's saved tests \(up to \$/);
      assert.equal((await versions(id)).length, 1, "nothing was written");
    });

    it("puts it into use at once when not asked, and records that the test was not run", async () => {
      const { id, input } = await withTest();
      const got = await changeEmployee(deps(), founder, id, { ...input, role: `${input.role} Keeps to plain words.` }, { reason: "Plainer.", test: false });
      assert.equal(got.ok && got.state, "live");
      assert.equal((await versions(id))[1].reason, "Plainer. Put into use without running its saved tests.");
    });

    it("will not start a test while everything is stopped, and changes nothing", async () => {
      const { id, input } = await withTest();
      await saveSettings(w.db, { stoppedAt: w.clock.now, stoppedBy: founder }, w.clock.now);
      const got = await changeEmployee(deps(), founder, id, { ...input, role: `${input.role} Keeps to plain words.` }, { reason: "Plainer.", test: true });
      assert.deepEqual(got, { ok: false, message: "All AI employees are stopped, so Content assistant's saved tests cannot run. Put it into use without testing, or try again later." });
      assert.equal((await versions(id)).length, 1);
    });
  });
});

describe("bringing back an earlier version", () => {
  it("copies its role, duties, abilities and limit into a new version, and keeps today's name and training", async () => {
    const id = await hired();
    await change(id, { role: "Reads our own writing and lists where it drifts from the house style.", tools: { research: "auto" }, taskBudgetCents: 600 });
    await change(id, { name: "Style checker", role: "Reads our own writing and lists where it drifts from the house style.", tools: { research: "auto" }, taskBudgetCents: 600 });
    const proposed = await proposeLesson(deps(), founder, { kind: "rule", title: "No exclamation marks", body: "Use no exclamation marks.", employeeId: id });
    await saveLesson(deps(), founder, proposed.ok ? proposed.lessonId : "", { kind: "rule", title: "No exclamation marks", body: "Use no exclamation marks.", employeeId: id, reason: "" });

    const got = await restoreVersion(deps(), founder, id, 1, { test: false });
    assert.equal(got.ok && got.state, "live");
    assert.deepEqual(got.ok && got.state !== "unchanged" && got.change.lines, ["Its role was reworded.", "May no longer: Research on trusted websites.", "Usual limit for one task: $6 to $3."]);
    const all = await versions(id);
    const [v1, restored] = [all[0], all.at(-1)!];
    assert.deepEqual([restored.number, restored.state, restored.reason, restored.role, restored.taskBudgetCents], [all.length, "live", "Restored version 1.", v1.role, v1.taskBudgetCents]);
    assert.equal(mayUse(restored, "research"), null);
    assert.match(restored.taught, /Use no exclamation marks\./, "what it has been taught since is kept");
    assert.equal((await employee(id)).name, "Style checker");
  });

  it("refuses the version in use and one that does not exist", async () => {
    const id = await hired();
    assert.deepEqual(await restoreVersion(deps(), founder, id, 1, { test: false }), { ok: false, message: "That version is the one in use." });
    assert.deepEqual(await restoreVersion(deps(), founder, id, 7, { test: false }), { ok: false, message: "That version could not be found." });
  });
});

describe("switching on, pausing and switching off", () => {
  it("allows only the changes that make sense from where it is", async () => {
    const id = await hired({}, false);
    assert.equal(await setStatus(deps(), id, "paused"), false, "a draft has nothing to pause");
    assert.equal(await setStatus(deps(), id, "on"), true);
    assert.equal(await setStatus(deps(), id, "on"), false);
    assert.equal(await setStatus(deps(), id, "paused"), true);
    assert.equal(await setStatus(deps(), id, "paused"), false);
    assert.equal(await setStatus(deps(), id, "on"), true, "resumed");
    assert.equal(await setStatus(deps(), id, "off"), true);
    assert.equal(await setStatus(deps(), id, "paused"), false, "switched off is not paused");
    assert.equal(await setStatus(deps(), id, "on"), true, "switched on again");
    assert.equal((await employee(id)).status, "on");
  });

  it("stops what a paused AI employee was working on, and gives it nothing new", async () => {
    const made = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    const id = made.ok ? made.employeeId : "";
    await setStatus(deps(), id, "on");
    const given = await giveTask(deps(), founder, { employeeId: id, brief: BRIEF, budgetCents: 500 });
    assert.equal(given.ok, true);
    assert.equal(await setStatus(deps(), id, "paused"), true);
    const open = await openTasksOf(w.db, id);
    assert.deepEqual(open.map((t) => t.id), [given.ok ? given.taskId : ""]);
    for (const t of open) await w.advance(t.id);
    const task = await w.task(open[0].id);
    assert.deepEqual([task.state, task.stateReason], ["stopped", "employee_paused"]);
    assert.deepEqual(await openTasksOf(w.db, id), []);
    assert.deepEqual(await giveTask(deps(), founder, { employeeId: id, brief: BRIEF, budgetCents: 500 }), { ok: false, code: "not_on", message: "Content assistant is not switched on, so it cannot be given a task." });
  });
});

describe("a trial", () => {
  const draftHire = async () => {
    const made = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    return made.ok ? made.employeeId : "";
  };
  const trial = (employeeId: string) => giveTask(deps(), founder, { employeeId, brief: BRIEF, budgetCents: 500, trial: true });

  it("can be given to an AI employee that is not switched on yet, which an ordinary task cannot", async () => {
    const id = await draftHire();
    assert.equal((await giveTask(deps(), founder, { employeeId: id, brief: BRIEF, budgetCents: 500 })).ok, false);
    const given = await trial(id);
    assert.equal(given.ok, true);
    const task = await w.task(given.ok ? given.taskId : "");
    assert.deepEqual([task.dryRun, task.setBy, task.budgetCents, task.dutyId], [true, founder, 500, null]);
  });

  it("cannot be given to one that is paused or switched off, or while everything is stopped", async () => {
    const id = await draftHire();
    await setStatus(deps(), id, "on");
    await setStatus(deps(), id, "paused");
    assert.equal(((await trial(id)) as { code: string }).code, "not_on");
    await setStatus(deps(), id, "on");
    await saveSettings(w.db, { stoppedAt: w.clock.now, stoppedBy: founder }, w.clock.now);
    assert.equal(((await trial(id)) as { code: string }).code, "stopped");
  });

  it("does not count towards its tasks for the week", async () => {
    const id = await draftHire();
    await setStatus(deps(), id, "on");
    for (let i = 0; i < CONTENT_ASSISTANT.weeklyItemLimit; i++) assert.equal((await giveTask(deps(), founder, { employeeId: id, brief: BRIEF, budgetCents: 500 })).ok, true);
    assert.equal(((await giveTask(deps(), founder, { employeeId: id, brief: BRIEF, budgetCents: 500 })) as { code: string }).code, "weekly_limit");
    assert.equal((await trial(id)).ok, true);
  });

  it("does the task for real and files nothing: what it would have filed is checked and kept with the task", async () => {
    const id = await draftHire();
    const given = await trial(id);
    const taskId = given.ok ? given.taskId : "";
    w.researchAnswers.push({ findings: [finding(NHS)] });
    w.runtime.script(
      { call: "get_brand_kit", input: {} },
      { call: "research", input: { question: "What helps adults sleep better when stressed?" } },
      { call: "file_blog_draft", input: draft() },
      { call: "submit_result", input: { summary: "Drafted a post on sleep and stress." } },
      { end: "finished" }
    );
    assert.deepEqual(await w.advance(taskId), { did: "advanced", state: "done" });
    const task = await w.task(taskId);
    assert.equal(task.resultRef, `trial:${taskId}`);
    assert.equal(task.stateReason, "verified");
    assert.deepEqual(await w.db.select().from(w.schema.blogPosts), [], "no draft reaches the blog");
    assert.equal((await w.content(taskId)).filter((c) => c.kind === "trial_result").length, 1);
    // A trial is run from the AI employee's own page, never again as an ordinary task.
    assert.equal(((await runAgain(deps(), founder, taskId)) as { code: string }).code, "brief");
  });
});

describe("telling the staff", () => {
  const notice = { employee: { id: "0b1c2d3e-0000-4000-8000-000000000000", name: "Tone checker" }, by: "Ama", did: "changed" as const, lines: ["Its role was reworded.", "May now: Research on trusted websites."], widened: ["May now: Research on trusted websites."], reason: "It should check claims too." };

  it("says who changed what, what gives it more reach, why, and where to see it", () => {
    const email = staffNoticeEmail(notice, "https://thrivsphere.org");
    assert.equal(email.subject, "AI team: Tone checker was changed and has more reach");
    assert.equal(
      email.text,
      [
        "Ama changed the AI employee Tone checker.",
        "This gives it more reach:\n- May now: Research on trusted websites.",
        "Also changed:\n- Its role was reworded.",
        "Why: It should check claims too.",
        "See it, and its history, here:\nhttps://thrivsphere.org/admin/ai-team/employees/0b1c2d3e-0000-4000-8000-000000000000",
        "You are getting this because you can use the AI team in the back office.",
      ].join("\n\n")
    );
  });

  it("has plainer words for a hire, and for a change that waits on its tests", () => {
    const hiredEmail = staffNoticeEmail({ ...notice, did: "hired", lines: ["It is not switched on yet."], widened: [], reason: undefined }, "https://thrivsphere.org");
    assert.equal(hiredEmail.subject, "AI team: Tone checker was hired");
    assert.match(hiredEmail.text, /^Ama hired the AI employee Tone checker\.\n\nWhat changed:\n- It is not switched on yet\.\n\nSee it/);
    const waiting = staffNoticeEmail({ ...notice, widened: [], testing: true }, "https://thrivsphere.org");
    assert.equal(waiting.subject, "AI team: Tone checker was changed");
    assert.match(waiting.text, /The change comes into use once its saved tests pass\./);
  });

  it("goes to every active member of staff who can use the AI team and it is open to, and one failed send stops nothing", async () => {
    await w.staff("efua", "admin");
    await w.staff("kofi", "practitioner");
    const [left] = await w.db.insert(w.schema.users).values({ authId: "auth-yaa", email: "yaa@elsewhere.test", displayName: "yaa", role: "admin", status: "suspended" }).returning();
    assert.ok(left);
    const sent: string[] = [];
    const send = async (email: { to: string; subject: string; text: string }) => {
      sent.push(email.to);
      if (email.to.startsWith("efua")) throw new Error("the provider is down");
      return { ok: true };
    };
    assert.equal(await tellStaff({ db: w.db, send, siteUrl: "https://thrivsphere.org", openTo: () => true }, notice), 1);
    assert.deepEqual(sent.sort(), ["ama@elsewhere.test", "efua@elsewhere.test"]);
    // Before launch the area is kept to named accounts: nobody else is emailed about it.
    sent.length = 0;
    await tellStaff({ db: w.db, send, siteUrl: "https://thrivsphere.org", openTo: (userId) => userId === founder }, notice);
    assert.deepEqual(sent, ["ama@elsewhere.test"]);
  });

  it("reads what an AI employee is now back as the form would hold it", async () => {
    const id = await hired();
    const [v] = await versions(id);
    const input = inputOf(await employee(id), v);
    assert.deepEqual([input.name, input.role, input.duties, input.taskBudgetCents, input.monthlyBudgetCents, input.weeklyItemLimit, input.ownerId], ["Tone checker", form().role, form().duties, 300, 1500, 5, founder]);
  });
});

describe("asking for a new ability", () => {
  it("goes on the developer's list, about the AI employee, in words written by code around the person's own", async () => {
    const id = await hired();
    await raiseAbilityRequest(w.db, w.clock.now, id, { trigger: "ability_wanted", by: "Ama", words: "Read the reviews page and say which ones mention the booking form." });
    await raiseAbilityRequest(w.db, w.clock.now, id, { trigger: "ability_wanted", by: "Ama", words: "Look at the weekly calendar and list the free slots." });
    const rows = await w.db.select().from(w.schema.aiRequests).orderBy(asc(w.schema.aiRequests.createdAt), asc(w.schema.aiRequests.ask));
    assert.equal(rows.length, 2, "asking twice is two requests");
    const [first] = rows.filter((r) => r.ask.includes("reviews page"));
    assert.deepEqual(
      [first.employeeId, first.taskId, first.raisedBy, first.kind, first.forDeveloper, first.state, first.options, first.ifNoAnswer],
      [id, null, "system", "access", true, "open", [], "nothing"]
    );
    assert.equal(first.ask, "Ama asked for a new ability for this AI employee: “Read the reviews page and say which ones mention the booking form.”");
    assert.equal(requestTitle(first, "Tone checker"), "A new ability was asked for");
  });
});
