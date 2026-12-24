import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { briefForModel, briefRows } from "./brief";
import { TOOLS, toolWords } from "./tools/registry";
import { TASK_BADGE, agoWords, dollars, employeeBadge, ifNoAnswerLine, maskContacts, onlyCan, onlyCanStart, reasonWords, requestTitle, spentOf, stepLine, stoppedLine, taskNow, whenWords } from "./words";

const now = new Date("2026-12-23T16:30:00Z");

describe("the AI team's sentences", () => {
  it("says when in UK time, today or by date", () => {
    assert.equal(whenWords(new Date("2026-12-23T14:02:00Z"), now), "today at 14:02");
    assert.equal(whenWords(new Date("2026-12-21T09:05:00Z"), now), "on 21 Dec at 09:05");
    // 23:30 UTC in June is half past midnight the next day in the UK.
    assert.equal(whenWords(new Date("2026-06-30T23:30:00Z"), new Date("2026-07-01T08:00:00Z")), "today at 00:30");
  });
  it("says who stopped the team, to the person reading", () => {
    const at = new Date("2026-12-23T14:02:00Z");
    assert.equal(stoppedLine({ byId: "dana", byName: "  Dana Reid ", at }, "ama", now), "Stopped by Dana today at 14:02.");
    assert.equal(stoppedLine({ byId: "dana", byName: "Dana Reid", at }, "dana", now), "Stopped by you today at 14:02.");
    // Someone whose account has gone is not "you", whoever is reading.
    assert.equal(stoppedLine({ byId: null, byName: null, at: new Date("2026-12-20T14:02:00Z") }, undefined, now), "Stopped by a colleague on 20 Dec at 14:02.");
  });
  it("says who may start it again", () => {
    assert.equal(onlyCanStart(["Ama Owusu T."], false), "Only Ama can start them again.");
    assert.equal(onlyCanStart(["Ama Owusu T."], true), "Only you can start them again.");
    assert.equal(onlyCanStart(["Ama B", "Kofi K"], true), "Only Ama or Kofi can start them again.");
    assert.equal(onlyCanStart(["Ama B", null], false), "Only Ama or a colleague can start them again.");
    assert.equal(onlyCanStart([], false, "the AI team"), "Only the founder can start the AI team again.");
  });
  it("says where an unfinished task stands", () => {
    assert.equal(taskNow({ state: "waiting", startedAt: new Date("2026-12-23T13:40:00Z") }), "Waiting for an answer.");
    assert.equal(taskNow({ state: "working", startedAt: new Date("2026-12-23T13:40:00Z") }), "Started at 13:40.");
    assert.equal(taskNow({ state: "queued", startedAt: null }), "Not started yet.");
  });
});

describe("money and time on the AI team's pages", () => {
  it("writes amounts as people say them", () => {
    assert.equal(dollars(5), "$5");
    assert.equal(dollars(1.4), "$1.40");
    assert.equal(spentOf(1_420_000, 500), "$1.42 of $5");
    assert.equal(spentOf(0, 2500), "$0 of $25");
    assert.equal(spentOf(3_204_999, 2500), "$3.20 of $25");
  });
  it("says how long ago", () => {
    const at = (iso: string) => agoWords(new Date(iso), now);
    assert.equal(at("2026-12-23T16:29:40Z"), "just now");
    assert.equal(at("2026-12-23T16:29:00Z"), "1 minute ago");
    assert.equal(at("2026-12-23T15:45:00Z"), "45 minutes ago");
    assert.equal(at("2026-12-23T14:20:00Z"), "2 hours ago");
    assert.equal(at("2026-12-22T20:00:00Z"), "yesterday");
    assert.equal(at("2026-12-19T10:00:00Z"), "on 19 Dec");
  });
  it("says who may do what only the founder may", () => {
    assert.equal(onlyCan(["Ama Owusu T."], false, "switch it on"), "Only Ama can switch it on.");
    assert.equal(onlyCan(["Ama Owusu T."], true, "hire one"), "Only you can hire one.");
  });
});

describe("badges", () => {
  it("has one for every state a task can be in", () => {
    for (const state of ["queued", "working", "waiting", "done", "not_confirmed", "failed", "declined", "stopped"]) assert.ok(TASK_BADGE[state], state);
    assert.equal(TASK_BADGE.declined.label, "Declined by the AI");
  });
  it("puts an AI employee's own status before what its tasks are doing", () => {
    assert.equal(employeeBadge({ status: "draft", waiting: 2, working: 1 }).label, "Not switched on yet");
    assert.equal(employeeBadge({ status: "paused", waiting: 0, working: 1 }).label, "Paused");
    assert.equal(employeeBadge({ status: "on", waiting: 1, working: 1 }).label, "Waiting for you");
    assert.equal(employeeBadge({ status: "on", waiting: 0, working: 1 }).label, "Working");
    assert.equal(employeeBadge({ status: "on", waiting: 0, working: 0 }).label, "Free");
  });
});

describe("inbox items in words", () => {
  it("titles an item by who raised it", () => {
    assert.equal(requestTitle({ raisedBy: "system", trigger: "budget_reached", kind: "budget" }, "Content assistant"), "A task reached its spending limit");
    assert.equal(requestTitle({ raisedBy: "system", trigger: "tool_limit", kind: "blocked" }, "Content assistant"), "A task was ended");
    assert.equal(requestTitle({ raisedBy: "ai_employee", trigger: "ask", kind: "question" }, "Content assistant"), "Question from Content assistant");
  });
  it("says what silence means, and nothing for an item that asks nothing", () => {
    const answerBy = new Date("2026-12-26T10:00:00Z");
    assert.equal(ifNoAnswerLine({ ifNoAnswer: "stop_task", answerBy }), "If nobody answers by Sat 26 Dec, the task stops. Nothing is lost.");
    assert.equal(ifNoAnswerLine({ ifNoAnswer: "nothing", answerBy }), null);
  });
});

describe("why a task ended, in words", () => {
  it("says plainly when a task that claimed to finish filed nothing", () => {
    assert.equal(reasonWords("nothing_to_check", "Content assistant"), "Content assistant said it finished, but the system found no draft. Treat this as not done.");
    assert.equal(reasonWords("result_not_found", "Content assistant"), "Content assistant said it finished, but the system found no draft. Treat this as not done.");
  });
  it("has words for every reason a task can end with, and none for a checked result", () => {
    const reasons = ["stop_all", "employee_paused", "employee_off", "no_answer", "stopped_by_person", "task_budget", "employee_limit", "team_limit", "session_gone", "provider_error", "tool_limit", "too_many_refusals", "model_declined", "nothing_to_check", "no_result", "budget_reached"];
    for (const reason of reasons) assert.ok(reasonWords(reason, "Content assistant"), reason);
    assert.equal(reasonWords("verified", "Content assistant"), null);
    assert.equal(reasonWords(null, "Content assistant"), null);
  });
});

describe("the log in words", () => {
  const tools = toolWords(TOOLS);
  const step = (tool: string | null, outcome: string | null, detail: string | null = null, kind = "tool") => stepLine({ kind, tool, outcome, detail }, tools);

  it("says what each tool did when it worked", () => {
    assert.deepEqual(step("research", "ok", "ok"), { text: "Researched a question on the trusted websites.", outcome: "ok" });
    assert.deepEqual(step("file_blog_draft", "ok", "ok"), { text: "Filed a blog draft.", outcome: "ok" });
    for (const tool of TOOLS) assert.ok(tool.did, `${tool.key} says what it did`);
  });
  it("says what was tried and why the system refused it, from the code alone", () => {
    assert.equal(step("file_blog_draft", "refused", "draft_refused")?.text, "Tried to file a blog draft. The system refused it: the draft did not pass the blog's checks.");
    assert.equal(step("research", "refused", "limit_reached")?.text, "Tried to research on trusted websites. The system refused it: it had done that as many times as a task allows.");
    assert.equal(step("research", "failed", "timeout")?.text, "Tried to research on trusted websites. It took too long and was stopped.");
    assert.equal(step("research", "started")?.outcome, "none");
  });
  it("never repeats a name the model made up for a tool", () => {
    const line = step("send_email_to_everyone", "refused", "not_allowed");
    assert.equal(line?.text, "Tried something this system cannot do. The system refused it: it is not allowed to do that.");
  });
  it("shows the system's own notes and leaves out the AI employee's messages", () => {
    assert.deepEqual(step(null, null, "Started.", "state"), { text: "Started.", outcome: "ok" });
    assert.equal(step(null, null, "The AI employee wrote a message.", "message"), null);
    assert.equal(step(null, "overloaded", "The provider reported an error.", "error")?.text, "The AI provider reported an error.");
  });
});

describe("stored detail", () => {
  it("hides email addresses and phone numbers and leaves other numbers alone", () => {
    assert.equal(maskContacts("Write to sam.jones@elsewhere.test or call 07700 900123."), "Write to [email address] or call [phone number].");
    assert.equal(maskContacts("Call +44 7700 900123 today"), "Call [phone number] today");
    assert.equal(maskContacts("Published 2026-12-23, 800 to 1,100 words, 116 123"), "Published 2026-12-23, 800 to 1,100 words, 116 123");
  });
});

describe("a brief in words", () => {
  const brief = { topic: "Sleep and stress", audience: "workplace", takeaway: "", length: "short", notes: "Keep it gentle." };
  it("gives each part its label and spells out the choices", () => {
    assert.deepEqual(briefRows(brief), [
      { label: "Topic", value: "Sleep and stress" },
      { label: "Who it is for", value: "Workplace Wellbeing" },
      { label: "Length", value: "Short read (about 3 minutes), 450 to 700 words" },
      { label: "Notes", value: "Keep it gentle." },
    ]);
  });
  it("keeps the order the parts are asked in, whatever order they were stored in", () => {
    const stored = { notes: "Keep it gentle.", length: "short", extra: "x", audience: "workplace", topic: "Sleep and stress" };
    assert.deepEqual(briefRows(stored).map((r) => r.label), ["Topic", "Who it is for", "Length", "Notes", "extra"]);
  });
  it("sends the AI employee the same words staff see", () => {
    assert.deepEqual(briefForModel(brief), { Topic: "Sleep and stress", "Who it is for": "Workplace Wellbeing", Length: "Short read (about 3 minutes), 450 to 700 words", Notes: "Keep it gentle." });
    assert.deepEqual(briefForModel({ request: "Check the pricing page." }), { "What to do": "Check the pricing page." });
  });
});
