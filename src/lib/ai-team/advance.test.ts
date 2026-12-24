import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { LEDGER_FEATURE, TASK_LIMITS } from "./config";
import { RuntimeError } from "./runtime/types";
import { saveSettings } from "./settings";
import { aiWorld } from "./testing/setup";
import { submitResult } from "./tools/submit-result";
import { defineTool } from "./tools/types";

/** Tools made for these tests: one that reads, one that files something, one that refuses. */
let ran: string[] = [];
const look = defineTool({
  key: "look",
  label: "Look",
  explains: "",
  description: "Look at something.",
  input: z.object({ what: z.string() }),
  reads: ["task"],
  changes: "nothing",
  loosest: "auto",
  async run(_ctx, input) {
    ran.push(input.what);
    return { ok: true, text: `saw ${input.what}` };
  },
});
const fileThing = defineTool({
  key: "file_thing",
  label: "File a thing",
  explains: "",
  description: "File a thing.",
  input: z.object({}),
  reads: ["task"],
  changes: "files_draft",
  loosest: "auto",
  async run() {
    ran.push("filed");
    return { ok: true, text: "Filed.", resultRef: "things:1", audit: { action: "create", entity: "things", entityId: "1" } };
  },
});
const TEST_TOOLS = [submitResult, look, fileThing];

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
beforeEach(async () => {
  ran = [];
  w = await aiWorld({ tools: TEST_TOOLS, verify: async (ref) => (ref === "things:1" ? "Found the thing that was filed." : null) });
});

const kinds = async (taskId: string) => (await w.steps(taskId)).map((s) => [s.kind, s.tool, s.outcome].filter(Boolean).join(":"));
const transient = () => new RuntimeError("the provider did not answer", false);

describe("starting a task", () => {
  it("publishes the version, opens a session with the task's limit, sends the brief, and waits", async () => {
    const hired = await w.hire({ name: "Content assistant" });
    const task = await w.give(hired, { title: "Blog draft", brief: { audience: "adults in work" } });
    w.runtime.script({ pause: true });

    assert.deepEqual(await w.advance(task.id), { did: "advanced", state: "working" });

    const [spec] = w.runtime.published;
    assert.equal(w.runtime.published.length, 1);
    assert.match(spec.label, /^ai-employee-[0-9a-f]{8}$/);
    assert.equal(JSON.stringify(spec).includes("Content assistant"), false, "the AI employee's name is not sent");
    assert.deepEqual(spec.tools.map((t) => t.name).sort(), ["file_thing", "look", "submit_result"]);

    const after = await w.task(task.id);
    const session = w.runtime.session(after.sessionId!);
    assert.equal(session.budgetCents, 500);
    // The first message is written by code: the brief, then the date, what counts as finishing, and the limits.
    assert.equal(w.runtime.messages.length, 1);
    assert.equal(w.runtime.messages[0].sessionId, after.sessionId);
    assert.equal(
      w.runtime.messages[0].text,
      [
        "Task: Blog draft",
        "Who it is for: adults in work",
        "",
        "Today's date: 23 December 2026",
        "",
        "What counts as finishing this task:",
        "- Then call submit_result once, with a short plain account of what you did and anything the reader should check.",
        "",
        "Limits on this task:",
        "- At most 40 steps in all.",
      ].join("\n")
    );
    assert.equal(after.runtime, "scripted");
    assert.ok(after.startedAt);
    assert.equal(after.leaseId, null, "the lease is released");

    const [row] = await w.usage();
    assert.equal(row.feature, LEDGER_FEATURE);
    assert.equal(row.sessionId, after.sessionId);
    assert.equal(row.aiEmployeeId, hired.employee.id);
  });

  it("shows the model only the tools its version grants", async () => {
    const hired = await w.hire({ tools: { look: "auto", file_thing: "off" } });
    const task = await w.give(hired);
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    assert.deepEqual(w.runtime.published[0].tools.map((t) => t.name), ["look"]);
  });

  it("publishes a version once, however many tasks run on it", async () => {
    const hired = await w.hire();
    for (const title of ["one", "two"]) {
      w.runtime.script({ pause: true });
      await w.advance((await w.give(hired, { title })).id);
    }
    assert.equal(w.runtime.published.length, 1);
    assert.equal(w.runtime.sessions.size, 2);
  });

  it("ends up with one provider record when two first tasks start at the same moment", async () => {
    const hired = await w.hire();
    const [one, two] = [await w.give(hired, { title: "one" }), await w.give(hired, { title: "two" })];
    w.runtime.script({ pause: true }).script({ pause: true });

    await Promise.all([w.advance(one.id), w.advance(two.id)]);

    assert.equal(w.runtime.published.length, 2, "both callers got as far as publishing");
    const [employee] = await w.db.select().from(w.schema.aiEmployees).where(eq(w.schema.aiEmployees.id, hired.employee.id));
    assert.ok(employee.remoteAgentId);
    assert.equal(w.runtime.retired.length, 1, "the record nobody uses is put out of use");
    assert.notEqual(w.runtime.retired[0], employee.remoteAgentId);
    assert.deepEqual([(await w.task(one.id)).state, (await w.task(two.id)).state], ["working", "working"]);
    assert.equal(w.runtime.sessions.size, 2);
  });

  it("looks at a session that is still running less and less often, then leaves it to the webhook", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true });
    assert.deepEqual(await w.advance(task.id), { did: "advanced", state: "working" });
    assert.deepEqual(w.sleeps, [1, 2, 4, 4, 4]);
  });

  it("does not send the brief twice when the first send was cut short", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true });
    w.runtime.failNext = { on: "sendMessage", error: transient() };

    assert.deepEqual(await w.advance(task.id), { did: "retry" });
    const held = await w.task(task.id);
    assert.equal(held.state, "queued");
    assert.ok(held.sessionId, "the session is kept");

    // The send did reach the provider after all.
    await w.runtime.sendMessage(held.sessionId!, "the brief");
    await w.advance(task.id);
    assert.equal((await w.task(task.id)).state, "working");
    assert.equal(w.runtime.messages.length, 1);
    assert.equal(w.runtime.sessions.size, 1, "no second session");
  });

  it("ends the task when the provider refuses the request, and leaves it when the provider is away", async () => {
    const hired = await w.hire();
    const away = await w.give(hired);
    w.runtime.failNext = { on: "publishVersion", error: transient() };
    assert.deepEqual(await w.advance(away.id), { did: "retry" });
    assert.equal((await w.task(away.id)).state, "queued");

    const refused = await w.give(hired, { title: "other" });
    w.runtime.failNext = { on: "publishVersion", error: new RuntimeError("refused (400)", true) };
    assert.deepEqual(await w.advance(refused.id), { did: "advanced", state: "failed" });
    assert.equal((await w.task(refused.id)).stateReason, "provider_error");
  });
});

describe("working through a task", () => {
  it("runs each tool call once, checks the result for itself, and finishes as done", async () => {
    const hired = await w.hire();
    const task = await w.give(hired);
    w.runtime.script({ say: "On it.", costCents: 20 }, { call: "look", input: { what: "the brief" }, costCents: 30 }, { call: "file_thing" }, { call: "submit_result", input: { summary: "Filed a thing." }, costCents: 10 });

    assert.deepEqual(await w.advance(task.id), { did: "advanced", state: "done" });

    assert.deepEqual(ran, ["the brief", "filed"]);
    assert.deepEqual(await kinds(task.id), ["state", "state", "message", "tool:look:ok", "tool:file_thing:ok", "tool:submit_result:ok", "state:verified"]);
    const done = await w.task(task.id);
    assert.equal(done.stateReason, "verified");
    assert.equal(done.resultRef, "things:1");
    assert.equal(done.verifiedDetail, "Found the thing that was filed.");
    assert.equal(done.toolCalls, 3);
    assert.equal(done.costMicroUsd, 600_000);
    assert.equal(done.finishedAt?.toISOString(), "2026-12-23T10:00:00.000Z");
    assert.equal(done.remoteDeleteAfter?.toISOString(), "2026-12-30T10:00:00.000Z");

    // What was said is kept apart from the log, and has a date to be deleted on.
    const content = await w.content(task.id);
    assert.deepEqual(content.map((c) => c.kind).sort(), ["message", "tool_input", "tool_input", "tool_input", "tool_result", "tool_result", "tool_result"]);
    assert.ok(content.every((c) => c.purgeAfter.toISOString() === "2027-01-22T10:00:00.000Z"));
    const logged = JSON.stringify(await w.steps(task.id));
    assert.equal(logged.includes("On it.") || logged.includes("Filed a thing."), false, "the log holds nothing the model wrote");

    // One ledger row for the session, brought up to date.
    const usage = await w.usage();
    assert.equal(usage.length, 1);
    assert.equal(usage[0].costMicroUsd, 600_000);
    assert.equal(usage[0].outcome, "ok");

    // The AI employee's actions are audited as its own.
    assert.deepEqual(
      w.audits.map((a) => `${a.action} ${a.entity} ${a.detail}`),
      ["view ai_tasks tool look: ok", "create things tool file_thing: ok", "view ai_tasks tool submit_result: ok", "update ai_tasks task done: verified"]
    );
    assert.ok(w.audits.every((a) => a.aiEmployeeId === hired.employee.id));
  });

  it("does nothing when called again after the task has ended", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ call: "file_thing" });
    await w.advance(task.id);
    const before = { steps: (await w.steps(task.id)).length, results: w.runtime.results.length, audits: w.audits.length };

    assert.deepEqual(await w.advance(task.id), { did: "finished", state: "done" });
    assert.deepEqual({ steps: (await w.steps(task.id)).length, results: w.runtime.results.length, audits: w.audits.length }, before);
    assert.deepEqual(ran, ["filed"]);
  });

  it("returns at once while another caller holds the task", async () => {
    const task = await w.give(await w.hire());
    await w.db.update(w.schema.aiTasks).set({ leaseId: "someone-else", leaseUntil: sql`now() + interval '60 seconds'` }).where(eq(w.schema.aiTasks.id, task.id));
    assert.deepEqual(await w.advance(task.id), { did: "busy", state: "queued" });
    assert.equal(w.runtime.sessions.size, 0);

    // A caller that died leaves a lease that runs out.
    await w.db.update(w.schema.aiTasks).set({ leaseUntil: sql`now() - interval '1 second'` }).where(eq(w.schema.aiTasks.id, task.id));
    w.runtime.script({ pause: true });
    assert.equal((await w.advance(task.id)).state, "working");
  });

  it("says nothing happened for a task that does not exist", async () => {
    assert.deepEqual(await w.advance("00000000-0000-4000-8000-000000000000"), { did: "missing" });
  });

  it("does nothing at all while the feature is switched off", async () => {
    const task = await w.give(await w.hire());
    w.switches.enabled = false;
    assert.deepEqual(await w.advance(task.id), { did: "off" });
    assert.equal((await w.task(task.id)).state, "queued");
    assert.equal(w.runtime.sessions.size, 0);
  });

  it("records each event once, however often it is read", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ say: "First thoughts." }, { pause: true });
    await w.advance(task.id);
    await w.advance(task.id);
    await w.advance(task.id);
    assert.equal((await w.steps(task.id)).filter((s) => s.kind === "message").length, 1);
    assert.equal((await w.content(task.id)).length, 1);
  });

  it("is not_confirmed when the AI employee says it finished and nothing can be checked", async () => {
    const hired = await w.hire();
    const said = await w.give(hired, { title: "says so" });
    w.runtime.script({ call: "submit_result", input: { summary: "All done." } });
    assert.equal((await w.advance(said.id)).state, "not_confirmed");
    assert.equal((await w.task(said.id)).stateReason, "nothing_to_check");

    const silent = await w.give(hired, { title: "just stops" });
    w.runtime.script({ say: "I think that is everything." });
    assert.equal((await w.advance(silent.id)).state, "not_confirmed");
    assert.equal((await w.task(silent.id)).stateReason, "no_result");
  });

  it("is not_confirmed when what it says it filed is not there", async () => {
    const gone = await aiWorld({ tools: TEST_TOOLS, verify: async () => null });
    const task = await gone.give(await gone.hire());
    gone.runtime.script({ call: "file_thing" }, { call: "submit_result", input: { summary: "Filed." } });
    assert.equal((await gone.advance(task.id)).state, "not_confirmed");
    const after = await gone.task(task.id);
    assert.equal(after.stateReason, "result_not_found");
    assert.equal(after.verifiedAt, null);
  });

  it("ends as declined when the model refuses, and as failed when the provider gives up", async () => {
    const hired = await w.hire();
    const declined = await w.give(hired, { title: "declined" });
    w.runtime.script({ end: "declined" });
    assert.equal((await w.advance(declined.id)).state, "declined");
    assert.equal((await w.usage()).find((u) => u.aiTaskId === declined.id)?.outcome, "refused");

    const failed = await w.give(hired, { title: "failed" });
    w.runtime.script({ error: "model_overloaded_error" }, { end: "failed" });
    assert.equal((await w.advance(failed.id)).state, "failed");
    assert.equal((await w.task(failed.id)).stateReason, "provider_error");
    assert.ok((await kinds(failed.id)).includes("error:model_overloaded_error"));
    assert.equal((await w.usage()).find((u) => u.aiTaskId === failed.id)?.outcome, "error");
  });

  it("ends as failed when the session no longer exists", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    w.runtime.sessions.clear();
    assert.equal((await w.advance(task.id)).state, "failed");
    assert.equal((await w.task(task.id)).stateReason, "session_gone");
  });

  it("leaves a working task alone when the provider is away, to be looked at again", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    w.runtime.failNext = { on: "readProgress", error: transient() };
    assert.deepEqual(await w.advance(task.id), { did: "retry" });
    const after = await w.task(task.id);
    assert.equal(after.state, "working");
    assert.equal(after.leaseId, null);
  });
});

describe("tool calls are never run twice", () => {
  it("sends a recorded result again instead of running the tool again", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ call: "look", input: { what: "once" } }, { pause: true });
    w.runtime.failNext = { on: "sendToolResults", error: transient() };

    assert.deepEqual(await w.advance(task.id), { did: "retry" });
    assert.deepEqual(ran, ["once"]);
    assert.equal(w.runtime.results.length, 0);

    await w.advance(task.id);
    assert.deepEqual(ran, ["once"], "not run a second time");
    assert.equal(w.runtime.results.length, 1);
    assert.deepEqual(
      w.runtime.results[0].results.map((r) => [r.text, r.isError]),
      [["saw once", false]]
    );
    assert.equal((await w.task(task.id)).toolCalls, 1);
  });

  it("leaves a call that was started and never finished until its time limit, then reports it as failed", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true }, { call: "look", input: { what: "never" } }, { pause: true });
    await w.advance(task.id);
    const sessionId = (await w.task(task.id)).sessionId!;
    w.runtime.resume(sessionId);
    const [call] = w.runtime.session(sessionId).pending;

    // An earlier call wrote that it had started, and was then cut off.
    await w.db.insert(w.schema.aiTaskSteps).values({ taskId: task.id, at: w.clock.now, kind: "tool", tool: "look", outcome: "started", remoteEventId: call.id, deadline: new Date(w.clock.now.getTime() + 60_000) });

    assert.deepEqual(await w.advance(task.id), { did: "advanced", state: "working" });
    assert.equal(w.runtime.results.length, 0, "nothing is sent while it may still be running");

    w.pass(2);
    await w.advance(task.id);
    assert.deepEqual(ran, [], "the tool is not run");
    assert.equal(w.runtime.results[0].results[0].isError, true);
    assert.match(w.runtime.results[0].results[0].text, /did not finish in time/);
    assert.ok((await kinds(task.id)).includes("tool:look:failed"));
  });

  it("runs several calls asked for at once, in order", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ calls: [{ name: "look", input: { what: "a" } }, { name: "look", input: { what: "b" } }, { name: "look", input: { what: "c" } }] });
    await w.advance(task.id);
    assert.deepEqual(ran, ["a", "b", "c"]);
    assert.equal(w.runtime.results[0].results.length, 3);
  });
});

describe("limits on one task", () => {
  it("refuses a tool the version does not grant, asks a person after three refusals, and ends the task after five", async () => {
    const hired = await w.hire({ tools: { look: "off", submit_result: "auto" } });
    const task = await w.give(hired);
    w.runtime.script(...Array.from({ length: TASK_LIMITS.refusals + 2 }, () => ({ call: "look", input: { what: "x" } })));

    // The third refusal of the same thing: the task waits, and a person is asked whether it should keep trying.
    assert.equal((await w.advance(task.id)).state, "waiting");
    const waiting = await w.task(task.id);
    assert.equal(waiting.stateReason, "tool_refused");
    assert.equal(waiting.refusals, TASK_LIMITS.sameToolRefusals);
    const [asked] = await w.requests(task.id);
    assert.equal(asked.trigger, "tool_refused");
    assert.match(asked.ask, /"Look" three times .*it is not allowed to do that \(3 times\)/);
    assert.equal(w.runtime.results.length, TASK_LIMITS.sameToolRefusals - 1, "the third refusal is not sent until a person answers");

    await w.answer(asked.id, 0);
    assert.equal((await w.advance(task.id)).state, "failed");
    const after = await w.task(task.id);
    assert.equal(after.stateReason, "too_many_refusals");
    assert.equal(after.refusals, TASK_LIMITS.refusals);
    assert.deepEqual(ran, [], "the tool never ran");
    assert.ok(w.runtime.stopped.includes(after.sessionId!), "the session is interrupted");
    assert.equal(w.audits.filter((a) => a.action === "permission_denied" && a.detail === "tool look: not_allowed").length, TASK_LIMITS.refusals);

    const notice = (await w.requests(task.id)).find((r) => r.trigger === "too_many_refusals")!;
    assert.equal(notice.raisedBy, "system");
    assert.equal(notice.state, "open", "the notice stays for a person to read");
  });

  it("records a tool the system does not have as unknown, never under the model's name for it", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ call: "delete_all_clients; drop table users", input: {} }, { pause: true });
    await w.advance(task.id);
    const tool = (await w.steps(task.id)).find((s) => s.kind === "tool")!;
    assert.equal(tool.tool, "unknown");
    assert.equal(tool.outcome, "refused");
    assert.equal(tool.detail, "not_allowed");
  });

  it("ends a task that takes more steps than a task is allowed", async () => {
    const task = await w.give(await w.hire());
    await w.db.update(w.schema.aiTasks).set({ toolCalls: TASK_LIMITS.toolCalls }).where(eq(w.schema.aiTasks.id, task.id));
    w.runtime.script({ call: "look", input: { what: "one more" } });
    assert.equal((await w.advance(task.id)).state, "failed");
    assert.equal((await w.task(task.id)).stateReason, "tool_limit");
    assert.deepEqual(ran, []);
    assert.equal((await w.requests(task.id))[0].trigger, "tool_limit");
  });
});

describe("a task that reaches its spending limit", () => {
  const reach = async () => {
    const hired = await w.hire({ taskBudgetCents: 500 });
    const task = await w.give(hired);
    w.runtime.script({ say: "Half way.", costCents: 500 }, { say: "The rest.", costCents: 100 });
    assert.equal((await w.advance(task.id)).state, "waiting");
    const [request] = await w.requests(task.id);
    return { task, request, hired };
  };

  it("waits, and asks a person in words the code wrote", async () => {
    const { task, request } = await reach();
    assert.equal((await w.task(task.id)).stateReason, "budget_reached");
    assert.equal(request.kind, "budget");
    assert.equal(request.raisedBy, "system");
    assert.equal(request.ask, "This task reached its spending limit of $5.00 before it finished.");
    assert.deepEqual(request.options, [
      { label: "Let it carry on, with up to $5.00 more", means: "continue" },
      { label: "Stop the task", means: "stop" },
    ]);
    assert.equal(request.recommended, 1, "stopping is the recommended answer");
    assert.equal(request.ifNoAnswer, "stop_task");
    assert.equal(request.answerBy.toISOString(), "2026-12-26T10:00:00.000Z");

    // Looking again changes nothing, and asks nothing new.
    assert.equal((await w.advance(task.id)).state, "waiting");
    assert.equal((await w.requests(task.id)).length, 1);
  });

  it("carries on once a person raises the limit, and delivers that answer once", async () => {
    const { task, request } = await reach();
    await w.answer(request.id, 0);
    assert.equal((await w.advance(task.id)).state, "not_confirmed");

    const after = await w.task(task.id);
    assert.equal(after.budgetCents, 1000);
    assert.deepEqual(w.runtime.raised, [{ sessionId: after.sessionId, budgetCents: 1000 }]);
    assert.equal(w.runtime.messages.length, 2);
    assert.match(w.runtime.messages[1].text, /limit for this task has been raised/);
    assert.ok((await w.requests(task.id))[0].deliveredAt);
    assert.equal(after.costMicroUsd, 6_000_000);
  });

  it("stops when a person says to", async () => {
    const { task, request } = await reach();
    await w.answer(request.id, 1);
    assert.equal((await w.advance(task.id)).state, "stopped");
    const after = await w.task(task.id);
    assert.equal(after.stateReason, "stopped_by_person");
    assert.ok(w.runtime.stopped.includes(after.sessionId!));
    assert.equal(w.runtime.raised.length, 0);
  });

  it("takes only an answer the request offers, and only while it is open", async () => {
    const { request } = await reach();
    assert.equal(await w.answer(request.id, 2), false, "there is no third option");
    assert.equal(await w.answer(request.id, -1), false);
    assert.equal(await w.answer(request.id, 0), true);
    assert.equal(await w.answer(request.id, 1), false, "it has been answered");
    assert.deepEqual((await w.requests(request.taskId!))[0].answer, { choice: 0 });
  });

  it("stops when the answer on record cannot be read, whatever it is", async () => {
    for (const answer of [{ choice: 9 }, {}, { choice: "0" }]) {
      const { task, request } = await reach();
      await w.db.update(w.schema.aiRequests).set({ state: "answered", answer, answeredAt: w.clock.now }).where(eq(w.schema.aiRequests.id, request.id));
      assert.equal((await w.advance(task.id)).state, "stopped", JSON.stringify(answer));
      assert.equal(w.runtime.raised.length, 0, "the limit is never raised on an answer that cannot be read");
    }
  });

  it("stops by itself when nobody answers in time", async () => {
    const { task } = await reach();
    w.pass(3 * 24 * 60 - 1);
    assert.equal((await w.advance(task.id)).state, "waiting");
    w.pass(1);
    assert.equal((await w.advance(task.id)).state, "stopped");
    assert.equal((await w.task(task.id)).stateReason, "no_answer");
    assert.equal((await w.requests(task.id))[0].state, "expired");
  });

  it("does not carry on when the month's limit has no room for more", async () => {
    const { task, request } = await reach();
    await saveSettings(w.db, { teamMonthlyCapCents: 800 }, w.clock.now);
    await w.answer(request.id, 0);
    assert.equal((await w.advance(task.id)).state, "failed");
    assert.equal((await w.task(task.id)).stateReason, "team_limit");
    assert.equal(w.runtime.raised.length, 0);
  });
});

describe("the month's limits", () => {
  const spent = (employeeId: string, cents: number, at = w.clock.now) =>
    w.db.insert(w.schema.aiUsage).values({ feature: LEDGER_FEATURE, provider: "anthropic", model: "m", aiEmployeeId: employeeId, costMicroUsd: cents * 10_000, outcome: "ok", createdAt: at });

  it("does not start a task that would take the AI employee past its month", async () => {
    const hired = await w.hire({ monthlyBudgetCents: 2500, taskBudgetCents: 500 });
    await spent(hired.employee.id, 2100);
    const task = await w.give(hired);
    assert.equal((await w.advance(task.id)).state, "failed");
    const after = await w.task(task.id);
    assert.equal(after.stateReason, "employee_limit");
    assert.equal(after.sessionId, null);
    assert.equal(w.runtime.sessions.size, 0, "nothing was opened, so nothing was spent");
  });

  it("does not start a task that would take the team past its month", async () => {
    await saveSettings(w.db, { teamMonthlyCapCents: 4000 }, w.clock.now);
    const other = await w.hire({ name: "Checker" });
    await spent(other.employee.id, 3600);
    const task = await w.give(await w.hire());
    assert.equal((await w.advance(task.id)).state, "failed");
    assert.equal((await w.task(task.id)).stateReason, "team_limit");
  });

  it("counts what unfinished tasks may still spend, so several given at once cannot pass the limit together", async () => {
    await saveSettings(w.db, { teamMonthlyCapCents: 1000 }, w.clock.now);
    const hired = await w.hire({ taskBudgetCents: 500 });
    const tasks = [await w.give(hired, { title: "one" }), await w.give(hired, { title: "two" }), await w.give(hired, { title: "three" })];
    w.runtime.script({ pause: true }).script({ pause: true }).script({ pause: true });
    const states = [];
    for (const t of tasks) states.push((await w.advance(t.id)).state);
    assert.deepEqual(states.sort(), ["failed", "working", "working"]);
    assert.equal(w.runtime.sessions.size, 2);
  });

  it("starts afresh each month, UK time, and ignores the rest of the app's AI spending", async () => {
    const hired = await w.hire({ monthlyBudgetCents: 2500 });
    await spent(hired.employee.id, 2500, new Date("2026-11-30T23:59:00Z"));
    await w.db.insert(w.schema.aiUsage).values({ feature: "blog_outline", provider: "anthropic", model: "m", costMicroUsd: 90_000_000, outcome: "ok", createdAt: w.clock.now });
    const task = await w.give(hired);
    w.runtime.script({ pause: true });
    assert.equal((await w.advance(task.id)).state, "working");
  });
});

describe("stopping", () => {
  it("ends a working task and interrupts its session once the stop switch is on", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);

    assert.deepEqual(await w.advance(task.id), { did: "advanced", state: "stopped" });
    const after = await w.task(task.id);
    assert.equal(after.stateReason, "stop_all");
    assert.deepEqual(w.runtime.stopped, [after.sessionId]);
    assert.equal((await w.usage())[0].outcome, "stopped");
  });

  it("never starts a queued task while the stop switch is on", async () => {
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    const task = await w.give(await w.hire());
    assert.equal((await w.advance(task.id)).state, "stopped");
    assert.equal(w.runtime.sessions.size, 0);
    assert.equal(w.runtime.published.length, 0);
  });

  it("ends the tasks of an AI employee that is paused or switched off", async () => {
    for (const status of ["paused", "off"] as const) {
      const hired = await w.hire({ name: status });
      const task = await w.give(hired);
      w.runtime.script({ pause: true });
      await w.advance(task.id);
      await w.db.update(w.schema.aiEmployees).set({ status }).where(eq(w.schema.aiEmployees.id, hired.employee.id));
      assert.equal((await w.advance(task.id)).state, "stopped");
      assert.equal((await w.task(task.id)).stateReason, `employee_${status}`);
    }
  });

  it("refuses the rest of a batch of tool calls once the switch goes on part-way through", async () => {
    const flip = defineTool({
      ...look,
      key: "flip",
      input: z.object({}),
      async run(ctx) {
        ran.push("flip");
        await saveSettings(ctx.db, { stoppedAt: ctx.now() }, ctx.now());
        return { ok: true, text: "done" };
      },
    });
    const world = await aiWorld({ tools: [...TEST_TOOLS, flip] });
    const task = await world.give(await world.hire());
    world.runtime.script({ calls: [{ name: "flip" }, { name: "look", input: { what: "after the stop" } }] }, { call: "look", input: { what: "later" } });

    assert.equal((await world.advance(task.id)).state, "stopped");
    assert.deepEqual(ran, ["flip"], "nothing ran after the switch went on");
    const tools = (await world.steps(task.id)).filter((s) => s.kind === "tool").map((s) => `${s.tool}:${s.outcome}:${s.detail}`);
    assert.deepEqual(tools, ["flip:ok:ok", "look:refused:stopped"]);
  });
});
