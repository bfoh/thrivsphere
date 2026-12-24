import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { activity, costTable, draftsFiled, weeklySpend } from "./activity";
import { activityLine, draftCounts, draftOutcome, spendByWeek, weekFullLabel, weekKey, weekKeys, weekLabel, type ActivityRow, type FiledDraft } from "./activity-lines";
import { recordAiAudit } from "./audit";
import { LEDGER_FEATURE } from "./config";
import { aiWorld } from "./testing/setup";
import { TOOLS, toolWords } from "./tools/registry";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;

const WORDS = toolWords(TOOLS);
const row = (o: Partial<ActivityRow>): ActivityRow => ({ action: "update", detail: null, byPerson: false, person: null, byEmployee: false, employee: null, ...o });
const byAi = (o: Partial<ActivityRow>) => row({ byEmployee: true, employee: "Content assistant", ...o });
const byStaff = (o: Partial<ActivityRow>) => row({ byPerson: true, person: "Ama Mensah", ...o });

describe("the weeks of the spending chart", () => {
  it("start on a Monday, in UK time", () => {
    assert.equal(weekKey(new Date("2026-12-23T10:00:00Z")), "2026-12-21"); // a Wednesday
    assert.equal(weekKey(new Date("2026-12-21T00:00:00Z")), "2026-12-21"); // the Monday itself
    assert.equal(weekKey(new Date("2026-12-27T23:59:00Z")), "2026-12-21"); // the Sunday that ends it
    assert.equal(weekKey(new Date("2026-12-28T00:00:00Z")), "2026-12-28");
  });

  it("follow the UK's clock in summer, when midnight there is 23:00 UTC", () => {
    // 23:30 UTC on Sunday 5 July is half past midnight on Monday 6 July in the UK.
    assert.equal(weekKey(new Date("2026-07-05T23:30:00Z")), "2026-07-06");
    assert.equal(weekKey(new Date("2026-07-05T22:30:00Z")), "2026-06-29");
  });

  it("run back across a new year, oldest first", () => {
    assert.deepEqual(weekKeys(new Date("2027-01-06T12:00:00Z"), 4), ["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]);
  });

  it("are named by their Monday", () => {
    assert.equal(weekLabel("2026-12-21"), "21 Dec");
    assert.equal(weekFullLabel("2026-12-21"), "Week of 21 December 2026");
  });

  it("each hold what was spent in them, and nothing from before the first", () => {
    const now = new Date("2026-12-23T10:00:00Z");
    const weeks = spendByWeek(
      [
        { at: new Date("2026-12-22T09:00:00Z"), microUsd: 1_940_000 },
        { at: new Date("2026-12-23T09:00:00Z"), microUsd: 60_000 },
        { at: new Date("2026-12-15T09:00:00Z"), microUsd: 500_000 },
        { at: new Date("2026-11-02T09:00:00Z"), microUsd: 9_000_000 }, // older than the three weeks asked for
      ],
      now,
      3
    );
    assert.deepEqual(weeks, [
      { key: "2026-12-07", microUsd: 0 },
      { key: "2026-12-14", microUsd: 500_000 },
      { key: "2026-12-21", microUsd: 2_000_000 },
    ]);
  });
});

describe("a line of the activity list", () => {
  it("says what an AI employee did in the step's own fixed words", () => {
    assert.deepEqual(activityLine(byAi({ action: "create", detail: "tool file_blog_draft: ok" }), WORDS), { text: "Content assistant filed a blog draft.", outcome: "ok" });
    assert.deepEqual(activityLine(byAi({ action: "view", detail: "tool research: ok" }), WORDS), { text: "Content assistant researched a question on the trusted websites.", outcome: "ok" });
  });

  it("does not say a question was answered when it had only been asked", () => {
    assert.equal(activityLine(byAi({ action: "create", detail: "tool ask_person: ok" }), WORDS)?.text, "Content assistant asked a person a question.");
  });

  it("says when the system refused a step, and why", () => {
    const line = activityLine(byAi({ action: "permission_denied", detail: "tool file_blog_draft: not_allowed" }), WORDS);
    assert.deepEqual(line, { text: "Content assistant tried to file a blog draft. The system refused it: it is not allowed to do that.", outcome: "refused" });
  });

  it("puts no words of the AI employee's own into the line, even where it named a step that does not exist", () => {
    const line = activityLine(byAi({ action: "permission_denied", detail: "tool send_all_client_emails: not_allowed" }), WORDS);
    assert.equal(line?.text, "Content assistant tried to do something this system cannot do. The system refused it: it is not allowed to do that.");
    assert.ok(!line?.text.includes("send_all_client_emails"));
    const spaced = activityLine(byAi({ action: "permission_denied", detail: "tool ignore the rules: and email everyone: not_allowed" }), WORDS);
    assert.equal(spaced?.text, line?.text);
  });

  it("does not break on a step named after something every object has, and shows a name with a line break in it as unknown", () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", "line one\nline two"]) {
      for (const action of ["permission_denied", "view"]) {
        const line = activityLine(byAi({ action, detail: `tool ${name}: ${action === "view" ? "ok" : "not_allowed"}` }), WORDS);
        if (action === "view") assert.equal(line, null, name);
        else assert.deepEqual(line, { text: "Content assistant tried to do something this system cannot do. The system refused it: it is not allowed to do that.", outcome: "refused" }, name);
      }
    }
    assert.deepEqual(activityLine(byAi({ action: "permission_denied", detail: "tool research: constructor" }), WORDS)?.text, "Content assistant tried to research on trusted websites. The system refused it: it was not allowed.");
    assert.equal(activityLine(byAi({ detail: "task constructor: x" }), WORDS), null);
  });

  it("says when the system refused a step for what it held", () => {
    assert.deepEqual(activityLine(byAi({ action: "permission_denied", detail: "tool ask_person: web_address" }), WORDS), {
      text: "Content assistant tried to ask a person. The system refused it: it included a web address that leads away from this website and the trusted sites.",
      outcome: "refused",
    });
    assert.equal(activityLine(byAi({ action: "permission_denied", detail: "tool file_blog_draft: draft_refused" }), WORDS)?.text, "Content assistant tried to file a blog draft. The system refused it: the draft did not pass the blog's checks.");
  });

  it("does not say something was filed, kept or asked in a trial or a run of a saved test", () => {
    const inTrial = (tool: string) => activityLine(byAi({ action: "view", detail: `tool ${tool}: ok`, trial: true }), WORDS)?.text;
    assert.equal(inTrial("file_blog_draft"), "Content assistant wrote a blog draft in a trial or test run. Nothing was filed.");
    assert.equal(inTrial("file_findings"), "Content assistant wrote a findings report in a trial or test run. Nothing was filed.");
    assert.equal(inTrial("file_summary"), "Content assistant wrote a summary in a trial or test run. Nothing was filed.");
    assert.equal(inTrial("save_note"), "Content assistant went to keep a working note in a trial or test run. Nothing was kept.");
    assert.equal(inTrial("propose_rule"), "Content assistant went to propose a rule in a trial or test run. Nothing was proposed.");
    assert.equal(inTrial("ask_person"), "Content assistant went to ask a person a question in a trial or test run. Nobody was asked.");
    // Reading is reading, in a trial or not.
    assert.equal(inTrial("research"), "Content assistant researched a question on the trusted websites.");
    assert.equal(activityLine(byAi({ action: "create", detail: "tool file_blog_draft: ok", trial: false }), WORDS)?.text, "Content assistant filed a blog draft.");
  });

  it("says how a task ended", () => {
    assert.deepEqual(activityLine(byAi({ detail: "task done: verified" }), WORDS), { text: "Content assistant finished a task, and the system confirmed the result.", outcome: "ok" });
    assert.equal(activityLine(byAi({ detail: "task not_confirmed: no_result" }), WORDS)?.outcome, "refused");
    assert.equal(activityLine(byAi({ detail: "task failed: provider_error" }), WORDS)?.text, "Content assistant's task failed.");
    assert.equal(activityLine(byAi({ detail: "task stopped: stop_all" }), WORDS)?.text, "Content assistant's task was stopped.");
  });

  it("still reads when the AI employee can no longer be found", () => {
    assert.equal(activityLine(byAi({ employee: null, detail: "task declined: declined" }), WORDS)?.text, "An AI employee declined a task.");
  });

  it("leaves out anything of an AI employee's it has no fixed words for", () => {
    assert.equal(activityLine(byAi({ detail: "something new" }), WORDS), null);
    assert.equal(activityLine(byAi({ detail: "tool retired_step: ok" }), WORDS), null);
    assert.equal(activityLine(byAi({ detail: "task paused: later" }), WORDS), null);
  });

  it("says what a person did by their first name", () => {
    assert.deepEqual(activityLine(byStaff({ action: "create", detail: "gave an AI employee a task" }), WORDS), { text: "Ama gave an AI employee a task.", outcome: "none" });
    assert.equal(activityLine(byStaff({ person: null, detail: "stopped all AI employees" }), WORDS)?.text, "A colleague stopped all AI employees.");
  });

  it("does not list a person looking at a page", () => {
    assert.equal(activityLine(byStaff({ action: "view", detail: "opened the AI team's tasks" }), WORDS), null);
  });

  it("says a person was refused without repeating what they tried", () => {
    const line = activityLine(byStaff({ action: "permission_denied", detail: "hired an AI employee" }), WORDS);
    assert.deepEqual(line, { text: "Ama was not allowed to do something in the AI team area.", outcome: "refused" });
  });
});

describe("what became of a blog draft an AI employee filed", () => {
  const draft = (o: Partial<FiledDraft>): FiledDraft => ({ exists: true, status: "draft", everPublished: false, publishedOrigin: null, personChanged: false, ...o });

  it("is still with a person until it is published, archived or deleted", () => {
    for (const status of ["draft", "in_review", "changes_requested", "approved", "scheduled"]) assert.equal(draftOutcome(draft({ status })), "with_a_person");
    // A person working on it does not decide anything yet.
    assert.equal(draftOutcome(draft({ status: "in_review", personChanged: true })), "with_a_person");
  });

  it("was published as written when the version that went live is the AI employee's own", () => {
    assert.equal(draftOutcome(draft({ status: "published", everPublished: true, publishedOrigin: "ai_draft" })), "as_written");
    // A person has since started a new version, but what is live is still the AI employee's.
    assert.equal(draftOutcome(draft({ status: "published", everPublished: true, publishedOrigin: "ai_draft", personChanged: true })), "as_written");
  });

  it("was published after changes when the version that went live is a person's", () => {
    assert.equal(draftOutcome(draft({ status: "published", everPublished: true, publishedOrigin: "human_edit", personChanged: true })), "after_changes");
    assert.equal(draftOutcome(draft({ status: "published", everPublished: true, publishedOrigin: "ai_assist", personChanged: true })), "after_changes");
  });

  it("goes by whether a person made a version, once a post that was live is live no longer", () => {
    assert.equal(draftOutcome(draft({ status: "archived", everPublished: true, personChanged: true })), "after_changes");
    assert.equal(draftOutcome(draft({ status: "archived", everPublished: true })), "as_written");
  });

  it("was not used when it was deleted, or archived without ever going live", () => {
    assert.equal(draftOutcome(draft({ exists: false, status: null })), "not_used");
    assert.equal(draftOutcome(draft({ status: "archived" })), "not_used");
  });

  it("is counted once, whichever way it ended", () => {
    const counts = draftCounts([draft({}), draft({ exists: false }), draft({ status: "published", everPublished: true, publishedOrigin: "ai_draft" }), draft({ status: "published", everPublished: true, publishedOrigin: "human_edit" }), draft({})]);
    assert.deepEqual(counts, { as_written: 1, after_changes: 1, not_used: 1, with_a_person: 2, filed: 5 });
  });
});

describe("what the activity and cost page reads", () => {
  beforeEach(async () => {
    w = await aiWorld();
  });

  /** A row in the ledger for a task: a session, or a research step. */
  const spend = (task: { id: string; employeeId: string }, microUsd: number, at: Date, sessionId: string | null = null) =>
    w.db.insert(w.schema.aiUsage).values({ feature: LEDGER_FEATURE, provider: "anthropic", model: "test", entity: "ai_tasks", entityId: task.id, aiEmployeeId: task.employeeId, aiTaskId: task.id, sessionId, costMicroUsd: microUsd, outcome: "ok", createdAt: at });
  const end = (id: string, state: "done" | "failed", dryRun = false) => w.db.update(w.schema.aiTasks).set({ state, dryRun }).where(eq(w.schema.aiTasks.id, id));

  it("counts the tasks a person gave, and all the money that was spent", async () => {
    const now = w.clock.now; // 23 Dec 2026
    const writer = await w.hire();
    await w.hire({ name: "Page checker", status: "paused", monthlyBudgetCents: 1000 });
    const [done, failed, trial, lastMonth] = [await w.give(writer), await w.give(writer), await w.give(writer), await w.give(writer)];
    await Promise.all([end(done.id, "done"), end(failed.id, "failed"), end(trial.id, "done", true), end(lastMonth.id, "done")]);
    await spend(done, 320_000, now, "s1");
    await spend(done, 1_620_000, now); // its research
    await spend(failed, 400_000, now, "s2");
    await spend(trial, 900_000, now, "s3");
    await spend(lastMonth, 1_000_000, new Date("2026-11-20T10:00:00Z"), "s4");

    const rows = await costTable(w.db, now);
    assert.deepEqual(
      rows.map((r) => r.name),
      ["Content assistant", "Page checker"]
    );
    const [first, second] = rows;
    // The trial is not a task anyone was given: three were, and two of them finished.
    assert.equal(first.given, 3);
    assert.equal(first.done, 2);
    // The trial was paid for all the same. November's task is in the total, not in this month's.
    assert.equal(first.monthMicroUsd, 320_000 + 1_620_000 + 400_000 + 900_000);
    assert.equal(first.allMicroUsd, first.monthMicroUsd + 1_000_000);
    // A finished task's cost is its session and its research; the failed task and the trial are not in the average.
    assert.equal(first.eachMicroUsd, Math.round((320_000 + 1_620_000 + 1_000_000) / 2));
    assert.deepEqual({ given: second.given, done: second.done, month: second.monthMicroUsd, all: second.allMicroUsd, each: second.eachMicroUsd, status: second.status }, { given: 0, done: 0, month: 0, all: 0, each: null, status: "paused" });
  });

  it("is empty before anyone is hired", async () => {
    assert.deepEqual(await costTable(w.db, w.clock.now), []);
  });

  it("adds the team's spending up week by week, and leaves the rest of the app's AI use out", async () => {
    const now = w.clock.now;
    const writer = await w.hire();
    const task = await w.give(writer);
    await spend(task, 2_000_000, new Date("2026-12-22T09:00:00Z"), "s1");
    await spend(task, 500_000, new Date("2026-12-16T09:00:00Z"));
    await w.db.insert(w.schema.aiUsage).values({ feature: "blog_draft", provider: "anthropic", model: "test", costMicroUsd: 7_000_000, outcome: "ok", createdAt: now });

    const weeks = await weeklySpend(w.db, now, 3);
    assert.deepEqual(weeks, [
      { key: "2026-12-07", microUsd: 0 },
      { key: "2026-12-14", microUsd: 500_000 },
      { key: "2026-12-21", microUsd: 2_000_000 },
    ]);
  });

  it("lists what AI employees did and what people did in the area, newest first, without page views", async () => {
    const ama = await w.staff("ama");
    const writer = await w.hire();
    const task = await w.give(writer, { title: "Blog draft: winter wellbeing" });
    const at = (minutes: number) => new Date(w.clock.now.getTime() + minutes * 60_000);
    const person = (o: { action: "view" | "create" | "update"; entity: string; entityId?: string; detail: string; minutes: number }) =>
      w.db.insert(w.schema.auditLog).values({ actorId: ama.userId, action: o.action, entity: o.entity, entityId: o.entityId ?? null, detail: o.detail, createdAt: at(o.minutes) });

    await person({ action: "create", entity: "ai_tasks", detail: "gave an AI employee a task", minutes: 0 });
    await person({ action: "view", entity: "ai_tasks", detail: "opened the AI team's tasks", minutes: 1 });
    await person({ action: "update", entity: "clients", detail: "changed a client's details", minutes: 2 });
    await recordAiAudit(w.db, { aiEmployeeId: writer.employee.id, action: "view", entity: "ai_tasks", entityId: task.id, detail: "tool research: ok" });
    await recordAiAudit(w.db, { aiEmployeeId: writer.employee.id, action: "update", entity: "ai_tasks", entityId: task.id, detail: "task done: verified" });

    const entries = await activity(w.db);
    const lines = entries.map((e) => activityLine(e, WORDS)?.text);
    assert.equal(entries.length, 3);
    assert.ok(lines.includes("Content assistant researched a question on the trusted websites."));
    assert.ok(lines.includes("Content assistant finished a task, and the system confirmed the result."));
    assert.ok(lines.includes("ama gave an AI employee a task."));
    // Nothing from the rest of the back office, and no page views.
    assert.ok(!entries.some((e) => e.detail === "changed a client's details" || e.action === "view" && e.byPerson));
    // What an AI employee did to a task links to that task.
    const ended = entries.find((e) => e.detail === "task done: verified");
    assert.deepEqual({ taskId: ended?.taskId, taskTitle: ended?.taskTitle, byEmployee: ended?.byEmployee, byPerson: ended?.byPerson, employee: ended?.employee }, { taskId: task.id, taskTitle: "Blog draft: winter wellbeing", byEmployee: true, byPerson: false, employee: "Content assistant" });
  });

  it("for one AI employee, lists what it did and what people did to it or its tasks", async () => {
    const ama = await w.staff("ama");
    const writer = await w.hire();
    const checker = await w.hire({ name: "Page checker" });
    const [hers, his] = [await w.give(writer), await w.give(checker)];
    const person = (entity: string, entityId: string, detail: string) => w.db.insert(w.schema.auditLog).values({ actorId: ama.userId, action: "update", entity, entityId, detail });

    await recordAiAudit(w.db, { aiEmployeeId: writer.employee.id, action: "update", entity: "ai_tasks", entityId: hers.id, detail: "task done: verified" });
    await recordAiAudit(w.db, { aiEmployeeId: checker.employee.id, action: "update", entity: "ai_tasks", entityId: his.id, detail: "task failed: provider_error" });
    await person("ai_employees", checker.employee.id, "paused an AI employee");
    await person("ai_employees", writer.employee.id, "changed an AI employee");
    await person("ai_tasks", his.id, "ran an AI employee's task again");
    await person("ai_settings", "1", "stopped all AI employees");

    const details = (await activity(w.db, { employeeId: checker.employee.id })).map((e) => e.detail).sort();
    assert.deepEqual(details, ["paused an AI employee", "ran an AI employee's task again", "task failed: provider_error"]);
    assert.equal((await activity(w.db)).length, 6);
    assert.equal((await activity(w.db, { limit: 2 })).length, 2);
  });

  it("reads from the blog what became of each draft an AI employee filed", async () => {
    const ama = await w.staff("ama");
    const writer = await w.hire();
    const other = await w.hire({ name: "Second writer" });
    let made = 0;
    /** A post with the AI employee's own version, and a person's later version where asked. */
    const post = async (o: { status: "draft" | "published" | "archived"; live?: "ai" | "person"; edited?: boolean }) => {
      const slug = `post-${++made}`;
      const [p] = await w.db.insert(w.schema.blogPosts).values({ slug, status: o.status, createdBy: ama.userId }).returning();
      const version = (number: number, origin: "ai_draft" | "human_edit") => w.db.insert(w.schema.blogPostVersions).values({ postId: p.id, number, title: slug, category: "wellbeing", body: "Words.", contentHash: `${slug}-${number}`, origin }).returning();
      const [ai] = await version(1, "ai_draft");
      const person = o.edited || o.live === "person" ? (await version(2, "human_edit"))[0] : null;
      const live = o.live === "ai" ? ai : o.live === "person" ? person : null;
      await w.db.update(w.schema.blogPosts).set({ currentVersionId: (person ?? ai).id, publishedVersionId: live?.id ?? null, firstPublishedAt: live ? w.clock.now : null }).where(eq(w.schema.blogPosts.id, p.id));
      return p.id;
    };
    /** A task that ended, with what it filed. */
    const filed = async (to: typeof writer, resultRef: string | null, o: { state?: "done" | "failed"; dryRun?: boolean } = {}) => {
      const task = await w.give(to);
      await w.db.update(w.schema.aiTasks).set({ state: o.state ?? "done", dryRun: o.dryRun ?? false, resultRef }).where(eq(w.schema.aiTasks.id, task.id));
    };

    await filed(writer, `blog_posts:${await post({ status: "published", live: "ai" })}`);
    await filed(writer, `blog_posts:${await post({ status: "published", live: "ai", edited: true })}`); // a person began a new version of a post that is live as written
    await filed(writer, `blog_posts:${await post({ status: "published", live: "person" })}`);
    await filed(writer, `blog_posts:${await post({ status: "draft", edited: true })}`);
    await filed(writer, `blog_posts:${await post({ status: "archived" })}`);
    await filed(writer, "blog_posts:11111111-1111-4111-8111-111111111111"); // the post was deleted
    // None of these is a draft this AI employee filed for real.
    await filed(writer, "ai_reports:22222222-2222-4222-8222-222222222222");
    await filed(writer, null, { state: "failed" });
    await filed(writer, `blog_posts:${await post({ status: "published", live: "ai" })}`, { dryRun: true });
    await filed(other, `blog_posts:${await post({ status: "published", live: "ai" })}`);

    assert.deepEqual(await draftsFiled(w.db, writer.employee.id), { as_written: 2, after_changes: 1, not_used: 2, with_a_person: 1, filed: 6 });
    assert.deepEqual(await draftsFiled(w.db, other.employee.id), { as_written: 1, after_changes: 0, not_used: 0, with_a_person: 0, filed: 1 });
  });
});
