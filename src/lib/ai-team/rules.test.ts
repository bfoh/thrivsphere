import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { aiTeamEnabled, aiTeamOpenTo } from "./config";
import { answerMeans } from "./requests";
import { briefText, budgetAmount, canMove, canonical, configHash, haltReason, hashOf, isFinished, ledgerOutcome, mayStart, mayUse, monthKey, monthStart, retention, spendLevel, versionProblems, type ToolFacts } from "./rules";
import { TEMPLATES } from "./templates";
import { TOOLS, remoteTools, toolFacts } from "./tools/registry";

describe("the developer's switch", () => {
  it("is on only for exactly 1", () => {
    assert.equal(aiTeamEnabled("1"), true);
    for (const off of [undefined, "", "0", "true", "yes", " 1"]) assert.equal(aiTeamEnabled(off), false, String(off));
  });

  it("can be kept to named accounts before launch", () => {
    const open = (userId: string, onlyFor?: string, enabled = "1") => aiTeamOpenTo(userId, { enabled, onlyFor });
    // No names: everyone the access rules allow.
    for (const none of [undefined, "", " ", " , "]) assert.equal(open("u-1", none), true, String(none));
    // Names: those accounts and nobody else.
    assert.equal(open("u-1", "u-1"), true);
    assert.equal(open("u-2", "u-1"), false);
    assert.equal(open("u-2", " u-1 , u-2 "), true);
    assert.equal(open("u-", "u-1"), false);
    // Named or not, nobody while the feature is off.
    assert.equal(open("u-1", "u-1", "0"), false);
    assert.equal(open("u-1", undefined, "0"), false);
  });
});

describe("what an AI employee may use", () => {
  const version = { tools: { read: "auto", file: "ask", gone: "off" } as const };
  it("is the setting on its version", () => {
    assert.equal(mayUse(version, "read"), "auto");
    assert.equal(mayUse(version, "file"), "ask");
  });
  it("is nothing for a tool that is off, not named, or oddly set", () => {
    assert.equal(mayUse(version, "gone"), null);
    assert.equal(mayUse(version, "never_heard_of_it"), null);
    assert.equal(mayUse({ tools: { odd: "yes" as never } }, "odd"), null);
  });
  it("is not fooled by names every object has", () => {
    for (const key of ["constructor", "toString", "__proto__", "hasOwnProperty"]) assert.equal(mayUse({ tools: {} }, key), null, key);
  });
});

describe("saving a version", () => {
  const known: ToolFacts[] = [
    { key: "read_site", loosest: "auto", changes: "nothing" },
    { key: "file_draft", loosest: "ask", changes: "files_draft" },
    { key: "read_enquiry", loosest: "auto", changes: "nothing", rawOutsiderText: true },
    { key: "save_note", loosest: "auto", changes: "own_notes" },
  ];
  it("accepts settings at or under each tool's ceiling", () => {
    assert.deepEqual(versionProblems({ read_site: "auto", file_draft: "ask", save_note: "off" }, known), []);
  });
  it("refuses a tool set looser than its ceiling", () => {
    const problems = versionProblems({ file_draft: "auto" }, known);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /must ask first/);
  });
  it("refuses a tool the system does not have, unless it is off", () => {
    assert.equal(versionProblems({ delete_everything: "auto" }, known).length, 1);
    assert.deepEqual(versionProblems({ delete_everything: "off" }, known), []);
  });
  it("refuses a setting it does not know", () => {
    assert.equal(versionProblems({ read_site: "always" as never }, known).length, 1);
  });
  it("refuses reading an outsider's own words together with changing anything", () => {
    assert.match(versionProblems({ read_enquiry: "auto", file_draft: "ask" }, known).join(" "), /cannot both/);
    assert.match(versionProblems({ read_enquiry: "ask", save_note: "auto" }, known).join(" "), /cannot both/);
    assert.deepEqual(versionProblems({ read_enquiry: "auto", read_site: "auto", file_draft: "off" }, known), []);
  });
  it("refuses reading the business's figures together with writing that other people read", () => {
    const figures: ToolFacts[] = [
      { key: "get_totals", loosest: "auto", changes: "nothing", forSetter: true },
      { key: "file_summary", loosest: "auto", changes: "files_report", forSetter: true },
      { key: "file_findings", loosest: "auto", changes: "files_report" },
      { key: "file_draft", loosest: "auto", changes: "files_draft" },
      { key: "save_note", loosest: "auto", changes: "own_notes" },
      { key: "read_notes", loosest: "auto", changes: "nothing" },
      { key: "ask_person", loosest: "auto", changes: "raises_request" },
    ];
    // The report writer's own set: the figures, a summary of them, and a question to a person.
    assert.deepEqual(versionProblems({ get_totals: "auto", file_summary: "auto", ask_person: "auto", read_notes: "auto" }, figures), []);
    for (const other of ["file_findings", "file_draft", "save_note"]) {
      assert.match(versionProblems({ get_totals: "auto", [other]: "auto" }, figures).join(" "), new RegExp(`cannot both read the business's figures \\(get_totals\\) and file or keep words that other people read \\(${other}\\)`), other);
      assert.match(versionProblems({ file_summary: "auto", [other]: "auto" }, figures).join(" "), /cannot both read the business's figures/, other);
      assert.deepEqual(versionProblems({ get_totals: "auto", [other]: "off" }, figures), []);
    }
    // Without the figures, each of them is allowed.
    assert.deepEqual(versionProblems({ file_findings: "auto", file_draft: "auto", save_note: "auto" }, figures), []);
  });
  it("passes for every ready-made role, and no tool this system has returns an outsider's own words", () => {
    const facts = toolFacts(TOOLS);
    assert.equal(facts.some((t) => t.rawOutsiderText), false);
    assert.ok(TEMPLATES.length >= 3);
    for (const template of TEMPLATES) assert.deepEqual(versionProblems(template.tools, facts), [], template.key);
  });
  it("names the real abilities that cannot go with the business's figures", () => {
    const facts = toolFacts(TOOLS);
    const all = Object.fromEntries(facts.map((t) => [t.key, t.loosest]));
    const [problem, ...rest] = versionProblems(all, facts);
    assert.deepEqual(rest, []);
    assert.equal(problem, "One AI employee cannot both read the business's figures (get_business_totals, file_summary) and file or keep words that other people read (file_blog_draft, file_findings, propose_video, submit_video, save_note).");
  });
});

describe("the tools the model is shown", () => {
  it("are only the ones the version grants, with a plain input schema", () => {
    assert.deepEqual(remoteTools({ submit_result: "off" }, TOOLS), []);
    assert.deepEqual(remoteTools({}, TOOLS), []);
    const [tool] = remoteTools({ submit_result: "auto" }, TOOLS);
    assert.equal(tool.name, "submit_result");
    assert.equal(tool.inputSchema.type, "object");
    assert.equal("$schema" in tool.inputSchema, false);
    assert.deepEqual(tool.inputSchema.required, ["summary"]);
  });
});

describe("task states", () => {
  it("move only forward", () => {
    assert.equal(canMove("queued", "working"), true);
    assert.equal(canMove("working", "waiting"), true);
    assert.equal(canMove("waiting", "working"), true);
    assert.equal(canMove("working", "done"), true);
    assert.equal(canMove("queued", "done"), false);
    assert.equal(canMove("waiting", "done"), false);
  });
  it("never change once a task has ended", () => {
    for (const ended of ["done", "not_confirmed", "failed", "declined", "stopped"] as const) {
      assert.equal(isFinished(ended), true);
      for (const to of ["queued", "working", "waiting", "done", "failed", "stopped"] as const) assert.equal(canMove(ended, to), false, `${ended} -> ${to}`);
    }
  });
  it("are marked in the ledger by how they ended", () => {
    assert.equal(ledgerOutcome("done", "verified"), "ok");
    assert.equal(ledgerOutcome("declined", "model_declined"), "refused");
    assert.equal(ledgerOutcome("stopped", "stop_all"), "stopped");
    assert.equal(ledgerOutcome("failed", "team_limit"), "over_budget");
    assert.equal(ledgerOutcome("failed", "provider_error"), "error");
  });
});

describe("hashing", () => {
  it("gives the same text whatever order the keys came in", () => {
    assert.equal(canonical({ b: 1, a: [2, { d: 3, c: null }] }), canonical({ a: [2, { c: null, d: 3 }], b: 1 }));
    assert.equal(canonical({ a: undefined, b: 1 }), canonical({ b: 1 }));
    assert.equal(hashOf({ x: "1" }) === hashOf({ x: 1 }), false);
  });
  it("changes when any setting of a version changes", () => {
    const base = { role: "r", duties: ["d"], instructions: "i", tools: { a: "auto" } as const, knowledge: [], model: "m", effort: "high", taskBudgetCents: 500 };
    const hash = configHash(base);
    assert.equal(configHash({ ...base }), hash);
    assert.notEqual(configHash({ ...base, tools: { a: "ask" } }), hash);
    assert.notEqual(configHash({ ...base, taskBudgetCents: 600 }), hash);
    assert.notEqual(configHash({ ...base, instructions: "i." }), hash);
  });
});

describe("spending", () => {
  it("warns from 80% of a limit and stops at all of it", () => {
    assert.equal(spendLevel(31_990_000, 4000), "ok");
    assert.equal(spendLevel(32_000_000, 4000), "warn");
    assert.equal(spendLevel(39_999_999, 4000), "warn");
    assert.equal(spendLevel(40_000_000, 4000), "stop");
    assert.equal(spendLevel(0, 0), "stop");
  });
  it("lets a task start only if its whole limit fits under both limits", () => {
    const room = { spentMicroUsd: 0, capCents: 2500 };
    assert.deepEqual(mayStart({ taskBudgetCents: 500, employee: room, team: { spentMicroUsd: 0, capCents: 4000 } }), { ok: true });
    assert.deepEqual(mayStart({ taskBudgetCents: 500, employee: { spentMicroUsd: 20_000_001, capCents: 2500 }, team: { spentMicroUsd: 0, capCents: 4000 } }), { ok: false, reason: "employee_limit" });
    assert.deepEqual(mayStart({ taskBudgetCents: 500, employee: room, team: { spentMicroUsd: 36_000_000, capCents: 4000 } }), { ok: false, reason: "team_limit" });
    assert.deepEqual(mayStart({ taskBudgetCents: 500, employee: room, team: { spentMicroUsd: 35_000_000, capCents: 4000 } }), { ok: true });
    for (const bad of [0, -5, 1.5, Number.NaN]) assert.deepEqual(mayStart({ taskBudgetCents: bad, employee: room, team: room }), { ok: false, reason: "task_budget" });
  });
  it("writes a session budget as whole cents", () => {
    assert.equal(budgetAmount(500), "500");
    for (const bad of [0, -1, 2.5]) assert.throws(() => budgetAmount(bad));
  });
  it("counts a month in UK time, summer and winter", () => {
    assert.equal(monthStart(new Date("2026-12-23T10:00:00Z")).toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(monthStart(new Date("2026-06-15T10:00:00Z")).toISOString(), "2026-05-31T23:00:00.000Z");
    // 23:30 UTC on 30 June is already 1 July in the UK.
    assert.equal(monthStart(new Date("2026-06-30T23:30:00Z")).toISOString(), "2026-06-30T23:00:00.000Z");
    assert.equal(monthKey(new Date("2026-06-30T23:30:00Z")), "2026-07");
    assert.equal(monthKey(new Date("2026-12-31T23:59:00Z")), "2026-12");
  });
});

describe("whether a task must stop now", () => {
  it("stops for the stop switch before anything else, and for an AI employee that is paused or off", () => {
    assert.equal(haltReason(true, "on"), "stop_all");
    assert.equal(haltReason(true, "paused"), "stop_all");
    assert.equal(haltReason(false, "paused"), "employee_paused");
    assert.equal(haltReason(false, "off"), "employee_off");
    assert.equal(haltReason(false, "on"), null);
    assert.equal(haltReason(false, "draft"), null);
  });
});

describe("what an answer means", () => {
  const options = [{ label: "Carry on", means: "continue" as const }, { label: "Stop", means: "stop" as const }, { label: "Old option" }];
  it("is what the chosen option says it means", () => {
    assert.equal(answerMeans({ options, answer: { choice: 0 } }), "continue");
    assert.equal(answerMeans({ options, answer: { choice: 1 } }), "stop");
  });
  it("is stop for anything else: no such option, no meaning given, no answer", () => {
    for (const answer of [{ choice: 2 }, { choice: 3 }, { choice: -1 }, { choice: 0.5 }, { choice: "0" }, {}, null, "0"]) {
      assert.equal(answerMeans({ options, answer }), "stop", JSON.stringify(answer));
    }
  });
});

describe("keeping and deleting", () => {
  it("sets the dates from when the task finished", () => {
    const due = retention(new Date("2026-12-23T10:00:00Z"));
    assert.equal(due.remoteDeleteAfter.toISOString(), "2026-12-30T10:00:00.000Z");
    assert.equal(due.contentPurgeAfter.toISOString(), "2027-01-22T10:00:00.000Z");
  });
});

describe("the brief", () => {
  it("is the title and each part on its own line, leaving out what is empty", () => {
    assert.equal(briefText({ title: "Blog draft", brief: { audience: "adults", length: 800, notes: "", extra: null } }), "Task: Blog draft\naudience: adults\nlength: 800");
  });
});
