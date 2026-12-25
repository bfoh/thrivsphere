import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { briefForModel, briefRows, taskTitle } from "./brief";
import { TOOLS, toolWords } from "./tools/registry";
import {
  TASK_BADGE,
  agoWords,
  checkWords,
  dollars,
  employeeBadge,
  estimateWords,
  ifNoAnswerLine,
  lessonOrigin,
  maskContacts,
  onlyCan,
  onlyCanStart,
  reasonWords,
  requestTitle,
  spentOf,
  stepLine,
  stoppedLine,
  taskNow,
  testFailureWords,
  whenWords,
} from "./words";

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
    assert.equal(reasonWords("nothing_to_check", "Content assistant"), "Content assistant said it finished, but it filed nothing. Treat this as not done.");
    // A fault at the provider after the work was filed: the page must not say the work is lost.
    assert.match(reasonWords("provider_error", "Content assistant") ?? "", /Nothing was filed\. It can be run again\.$/);
    const kept = reasonWords("provider_error", "Content assistant", { filed: true }) ?? "";
    assert.match(kept, /had filed by then was kept/);
    assert.doesNotMatch(kept, /Nothing was filed/);
    assert.match(reasonWords("provider_error", "Content assistant", { filed: true, fault: "billing_error" }) ?? "", /spending limit at the AI provider\. What Content assistant had filed by then was kept/);
    assert.equal(reasonWords("result_not_found", "Content assistant"), "Content assistant said it finished, but the system could not confirm what it filed. Treat this as not done.");
    assert.equal(reasonWords("no_result", "Report writer"), "Report writer stopped without saying it had finished, and it filed nothing. Treat this as not done.");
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

describe("the Training pages' sentences", () => {
  const lesson = { proposedBy: "person", proposer: "Ama Mensah", asker: "Content assistant", answeredAt: new Date("2026-12-23T10:00:00Z"), answeredById: "u1", answeredBy: "Ama Mensah", createdAt: new Date("2026-12-23T10:05:00Z") };

  it("says where a lesson came from, and whose answer it was", () => {
    assert.equal(lessonOrigin(lesson, "u1"), "From your answer on 23 Dec");
    assert.equal(lessonOrigin(lesson, "u2"), "From Ama's answer on 23 Dec");
    assert.equal(lessonOrigin({ ...lesson, proposedBy: "ai_employee" }, "u2"), "Proposed by Content assistant from Ama's answer on 23 Dec");
    assert.equal(lessonOrigin({ ...lesson, answeredBy: null, answeredById: null }, "u2"), "From an answer on 23 Dec");
    assert.equal(lessonOrigin({ ...lesson, answeredAt: null }, "u2"), "Added by Ama Mensah on 23 Dec");
    assert.equal(lessonOrigin({ ...lesson, answeredAt: null, proposer: null }, "u2"), "Added by someone who has left on 23 Dec");
  });

  it("says what a saved test checks and why a run failed, from fixed words only", () => {
    assert.equal(checkWords({ kind: "filed" }), "It produces a result that passes every check");
    assert.equal(checkWords({ kind: "phrase_absent", phrase: "guaranteed" }), "The result does not contain “guaranteed”");
    assert.equal(checkWords({ kind: "cost_under", cents: 250 }), "It costs less than $2.50");
    assert.equal(checkWords({ kind: "made_up" }), "Something this system no longer checks");
    assert.equal(testFailureWords("phrase_found,over_cost"), "the result contained a phrase it must not; it cost more than the test allows");
    assert.equal(testFailureWords("something_new"), "it did not pass");
    assert.equal(testFailureWords(null), "");
  });

  it("gives the likely cost of saved tests, and never less than a dollar or more than the limit", () => {
    assert.equal(estimateWords({ likelyCents: 194, mostCents: 500 }), "about $2, at most $5");
    assert.equal(estimateWords({ likelyCents: 20, mostCents: 500 }), "about $1, at most $5");
    assert.equal(estimateWords({ likelyCents: 500, mostCents: 500 }), "up to $5");
  });

  it("titles what the system raises, and says what silence means", () => {
    assert.equal(requestTitle({ raisedBy: "system", trigger: "tests_failed", kind: "training" }, "Content assistant"), "A saved test failed");
    assert.equal(requestTitle({ raisedBy: "system", trigger: "tool_failed", kind: "blocked" }, "Content assistant"), "Part of the system failed");
    assert.equal(requestTitle({ raisedBy: "ai_employee", trigger: "ask", kind: "access" }, "Content assistant"), "Access from Content assistant");
    assert.equal(ifNoAnswerLine({ ifNoAnswer: "keep_current", answerBy: now }), "Until someone answers, the AI employee carries on as it was before.");
    assert.equal(reasonWords("asked_person", "Content assistant"), "Content assistant asked a question and is waiting for the answer.");
    assert.equal(reasonWords("test_over_budget", "Content assistant"), "It reached its spending limit before it finished, so it was ended. Nothing was filed.");
    assert.equal(reasonWords("test_stalled", "Content assistant"), "It showed no activity for half an hour, so it was ended. Nothing was filed.");
  });

  it("titles a task from its brief, the same whether a person gives it or a saved test gives it again", () => {
    assert.equal(taskTitle({ topic: "Sleep and stress", audience: "general" }), "Blog draft: Sleep and stress");
    assert.equal(taskTitle({ request: "Check the pricing page.\nThen the booking page." }), "Check the pricing page.");
    assert.equal(taskTitle({}), "");
  });

  it("leaves a question that is still waiting out of the log's lines, since the next line says so", () => {
    assert.equal(stepLine({ kind: "tool", tool: "ask_person", outcome: "waiting", detail: "asked" }, toolWords(TOOLS)), null);
    assert.deepEqual(stepLine({ kind: "tool", tool: "ask_person", outcome: "ok", detail: "answered" }, toolWords(TOOLS)), { text: "Asked a person, and was answered.", outcome: "ok" });
    assert.deepEqual(stepLine({ kind: "tool", tool: "propose_rule", outcome: "refused", detail: "no_such_correction" }, toolWords(TOOLS)), {
      text: "Tried to propose a rule. The system refused it: the words it quoted were not in anything a person had answered.",
      outcome: "refused",
    });
  });
});
