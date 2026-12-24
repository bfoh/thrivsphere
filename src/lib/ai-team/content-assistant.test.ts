import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { advanceTask } from "./advance";
import { giveTask, runAgain } from "./assign";
import { RESEARCH } from "./config";
import { hireFromTemplate, switchOn } from "./employees";
import { markRead, raiseSystemRequest } from "./requests";
import { resultOf, verifyResult } from "./results";
import { mayUse, minTaskBudgetCents, sessionBudgetCents, versionProblems } from "./rules";
import { saveSettings } from "./settings";
import { CONTENT_ASSISTANT, TEMPLATES, compileInstructions } from "./templates";
import { MIND, NHS, draft, finding } from "./testing/content";
import { aiWorld } from "./testing/setup";
import { TOOLS, toolFacts } from "./tools/registry";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
let founder: string;
const BRIEF = { topic: "Sleep and stress", audience: "general", takeaway: "Small steps help.", length: "standard", notes: "" };

beforeEach(async () => {
  w = await aiWorld({ verify: (ref) => verifyResult(w.db, ref) });
  founder = (await w.staff("ama")).userId;
});

const deps = () => ({ db: w.db, now: w.ctx.now, tools: w.ctx.tools, runtimeName: w.runtime.name });

/** The content assistant, hired from its template and switched on. */
async function hired() {
  const made = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
  assert.equal(made.ok, true);
  const id = made.ok ? made.employeeId : "";
  assert.equal(await switchOn(deps(), id), true);
  return id;
}
const employee = async (id: string) => (await w.db.select().from(w.schema.aiEmployees).where(eq(w.schema.aiEmployees.id, id)))[0];
const give = (employeeId: string, o: { brief?: Record<string, unknown>; budgetCents?: number } = {}) => giveTask(deps(), founder, { employeeId, brief: o.brief ?? BRIEF, budgetCents: o.budgetCents ?? 500 });

describe("the templates", () => {
  it("ask for nothing a tool does not allow, and name only tools that exist", () => {
    for (const t of TEMPLATES) assert.deepEqual(versionProblems(t.tools, toolFacts(TOOLS)), [], t.name);
    // Between them they hold everything this system can do, except keeping working notes, which no ready-made AI employee is given.
    assert.deepEqual([...new Set(TEMPLATES.flatMap((t) => Object.keys(t.tools)))].sort(), TOOLS.filter((t) => t.changes !== "own_notes" && t.key !== "read_notes").map((t) => t.key).sort());
    assert.deepEqual(Object.keys(CONTENT_ASSISTANT.tools).sort(), ["ask_person", "file_blog_draft", "get_brand_kit", "get_procedure", "get_service_facts", "list_post_titles", "propose_rule", "research", "submit_result"]);
    for (const t of TEMPLATES) for (const key of ["save_note", "read_notes"]) assert.equal(mayUse(t, key), null, `${t.name}: ${key}`);
  });

  it("give the content assistant no tool that sends, publishes or reads an outsider's own words", () => {
    const granted = TOOLS.filter((t) => CONTENT_ASSISTANT.tools[t.key] === "auto");
    // It files drafts. The other two only put something in front of a person: a question, and a rule for someone to decide on.
    assert.deepEqual(granted.filter((t) => t.changes !== "nothing").map((t) => t.key), ["file_blog_draft", "ask_person", "propose_rule"]);
    assert.deepEqual(granted.filter((t) => t.rawOutsiderText), []);
  });
});

describe("hiring from a template", () => {
  it("makes an AI employee that is not switched on yet, with one live version", async () => {
    const made = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    assert.equal(made.ok, true);
    const e = await employee(made.ok ? made.employeeId : "");
    assert.deepEqual([e.name, e.status, e.ownerId, e.createdBy, e.monthlyBudgetCents, e.weeklyItemLimit], ["Content assistant", "draft", founder, founder, 2500, 3]);
    const [version] = await w.db.select().from(w.schema.aiEmployeeVersions).where(eq(w.schema.aiEmployeeVersions.employeeId, e.id));
    assert.equal(e.currentVersionId, version.id);
    assert.deepEqual([version.number, version.state, version.authorId, version.taskBudgetCents], [1, "live", founder, 500]);
    // Every ability the system has is named: what the template grants, and the rest set to off.
    assert.deepEqual(Object.fromEntries(Object.entries(version.tools).filter(([, setting]) => setting !== "off")), CONTENT_ASSISTANT.tools);
    assert.deepEqual(Object.keys(version.tools).sort(), w.ctx.tools.map((tool) => tool.key).sort());
    assert.equal(version.remoteAgentVersion, null, "nothing is sent to the provider by hiring");
  });

  it("does not make the same AI employee twice", async () => {
    await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    const again = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    assert.deepEqual(again, { ok: false, message: "You already have an AI employee called Content assistant." });
  });

  it("refuses a template whose standing text names a person's details or reaches past a tool's ceiling", async () => {
    const withEmail = await hireFromTemplate(deps(), { ...CONTENT_ASSISTANT, role: "Drafts blog posts and copies sam.jones@elsewhere.test on everything it writes." }, founder);
    assert.equal(withEmail.ok, false);
    const unknown = await hireFromTemplate(deps(), { ...CONTENT_ASSISTANT, tools: { send_email: "auto" } }, founder);
    assert.deepEqual(unknown, { ok: false, message: '"send_email" is not an ability this system has.' });
    assert.deepEqual(await w.db.select().from(w.schema.aiEmployees), []);
  });

  it("switches on only an AI employee that is waiting to be switched on", async () => {
    const id = await hired();
    assert.equal((await employee(id)).status, "on");
    assert.equal(await switchOn(deps(), id), false);
  });
});

describe("giving a task", () => {
  it("stores a queued task with the brief, the limit and who gave it", async () => {
    const id = await hired();
    const given = await give(id);
    assert.equal(given.ok, true);
    const task = await w.task(given.ok ? given.taskId : "");
    assert.deepEqual([task.state, task.title, task.setBy, task.budgetCents, task.runtime], ["queued", "Blog draft: Sleep and stress", founder, 500, "scripted"]);
    assert.deepEqual(task.brief, BRIEF);
  });

  const refused = async (o: Parameters<typeof give>[1], why: RegExp, employeeId?: string) => {
    const out = await give(employeeId ?? (await hired()), o);
    assert.equal(out.ok, false);
    assert.match(out.ok ? "" : out.message, why);
    assert.deepEqual(await w.db.select().from(w.schema.aiTasks), []);
  };

  it("gives nothing while everything is stopped", async () => {
    const id = await hired();
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    await refused({}, /All AI employees are stopped/, id);
  });

  it("gives nothing to an AI employee that is not switched on", async () => {
    const made = await hireFromTemplate(deps(), CONTENT_ASSISTANT, founder);
    await refused({}, /is not switched on/, made.ok ? made.employeeId : "");
  });

  it("refuses a brief with no topic", () => refused({ brief: { ...BRIEF, topic: "" } }, /Say what the post is about/));

  it("sends nothing when the brief holds personal details, and says what was found", () =>
    refused({ brief: { ...BRIEF, notes: "Base it on my client called Sam, 07700 900123." } }, /^Nothing was sent: the text includes .+\. AI employees never receive details about clients or anyone else\./));

  it("keeps the spending limit between what research needs and the most a task may have", async () => {
    const id = await hired();
    await refused({ budgetCents: 250 }, /between \$3 and \$10/, id);
    await refused({ budgetCents: 1001 }, /between \$3 and \$10/, id);
    await refused({ budgetCents: 499.5 }, /between/, id);
  });

  it("stops at the weekly limit on what one AI employee may put in front of people", async () => {
    const id = await hired();
    for (let i = 0; i < 3; i++) assert.equal((await give(id)).ok, true);
    const fourth = await give(id);
    assert.match(fourth.ok ? "" : fourth.message, /given 3 tasks in the last seven days, which is its limit/);
    w.pass(8 * 24 * 60);
    assert.equal((await give(id)).ok, true, "the week has passed");
  });

  it("stops when the month's limit cannot cover the task", async () => {
    const id = await hired();
    await w.db.update(w.schema.aiEmployees).set({ monthlyBudgetCents: 900, weeklyItemLimit: 10 }).where(eq(w.schema.aiEmployees.id, id));
    assert.equal((await give(id)).ok, true);
    const second = await give(id);
    assert.match(second.ok ? "" : second.message, /Content assistant has not enough left of this month's spending limit/);
  });

  it("runs a finished task again as a new task, and not one that is still going", async () => {
    const id = await hired();
    const first = await give(id);
    const taskId = first.ok ? first.taskId : "";
    assert.deepEqual(await runAgain(deps(), founder, taskId), { ok: false, code: "brief", message: "That task has not ended yet." });
    await w.db.update(w.schema.aiTasks).set({ state: "failed" }).where(eq(w.schema.aiTasks.id, taskId));
    const again = await runAgain(deps(), founder, taskId);
    assert.equal(again.ok, true);
    const copy = await w.task(again.ok ? again.taskId : "");
    assert.notEqual(copy.id, taskId);
    assert.deepEqual([copy.state, copy.title, copy.budgetCents], ["queued", "Blog draft: Sleep and stress", 500]);
  });
});

describe("a task's spending limit", () => {
  it("holds part back for research, which is billed outside the session", () => {
    assert.equal(sessionBudgetCents(500, CONTENT_ASSISTANT.tools), 500 - RESEARCH.reserveCents);
    assert.equal(sessionBudgetCents(500, { submit_result: "auto" }), 500);
    assert.equal(sessionBudgetCents(500, { research: "off" }), 500);
    assert.equal(minTaskBudgetCents(CONTENT_ASSISTANT.tools), 300);
    assert.equal(minTaskBudgetCents({ submit_result: "auto" }), 100);
  });
});

describe("the content assistant, from brief to checked draft", () => {
  const start = async () => {
    const id = await hired();
    const given = await give(id);
    return given.ok ? given.taskId : "";
  };

  it("reads the kit, researches, files a draft, and the system confirms it for itself", async () => {
    const taskId = await start();
    w.researchAnswers.push({ findings: [finding(NHS)] });
    w.runtime.script(
      { call: "get_brand_kit", input: {} },
      { call: "research", input: { question: "What helps adults sleep better when stressed?" } },
      { call: "file_blog_draft", input: draft() },
      { call: "submit_result", input: { summary: "Filed a draft on sleep and stress." } },
      { end: "finished" }
    );
    assert.deepEqual(await w.advance(taskId), { did: "advanced", state: "done" });

    const task = await w.task(taskId);
    const [post] = await w.db.select().from(w.schema.blogPosts);
    assert.equal(task.resultRef, `blog_posts:${post.id}`);
    assert.equal(task.stateReason, "verified");
    assert.equal(task.verifiedDetail, "A draft was filed · it passed the blog checks · 1 source, all on the trusted list · no personal details found");
    assert.equal(post.status, "draft");
    assert.equal(post.authorId, founder);

    // The session was opened with what is left after the research reserve, and told the limits.
    assert.equal(w.runtime.session(task.sessionId!).budgetCents, 300);
    assert.match(w.runtime.messages[0].text, /^Task: Blog draft: Sleep and stress\nTopic: Sleep and stress\nWho it is for: Anyone looking after their wellbeing\n/);
    assert.match(w.runtime.messages[0].text, /\nLength: Standard read \(about 5 minutes\), 800 to 1,100 words\n/);
    // Filing comes before saying it is finished.
    assert.match(w.runtime.messages[0].text, /- File exactly one blog draft with file_blog_draft\. [^\n]+\n- Then call submit_result once/);
    assert.match(w.runtime.messages[0].text, /- At most 3 research questions\./);

    // The provider's record holds the instructions and tool definitions, and no name.
    const [spec] = w.runtime.published;
    assert.deepEqual(spec.tools.map((t) => t.name).sort(), Object.keys(CONTENT_ASSISTANT.tools).sort());
    // What a person wrote for it comes first, unchanged. Code then adds how to use what it holds.
    assert.ok(spec.instructions.startsWith(compileInstructions(CONTENT_ASSISTANT, CONTENT_ASSISTANT)));
    assert.match(spec.instructions, /Working with the people you work for:\n- If the task leaves out something only a person can know/);

    // Two rows in the cost ledger: the session, and the research request billed outside it.
    assert.deepEqual((await w.usage()).map((u) => (u.sessionId ? "session" : "research")).sort(), ["research", "session"]);
  });

  it("leaves a step that could outlast the call for the next call, and runs it then", async () => {
    const taskId = await start();
    w.runtime.script({ call: "research", input: { question: "What helps adults sleep better when stressed?" } }, { pause: true });
    const usual = w.ctx.pace;
    w.ctx.pace = { ...usual, routeMs: 1_000 };
    assert.deepEqual(await w.advance(taskId), { did: "advanced", state: "working" });
    assert.deepEqual(w.questions, [], "nothing was looked up");
    assert.equal((await w.steps(taskId)).some((s) => s.tool === "research"), false);

    w.ctx.pace = usual;
    await w.advance(taskId);
    assert.equal(w.questions.length, 1);
    assert.deepEqual((await w.steps(taskId)).filter((s) => s.tool === "research").map((s) => s.outcome), ["ok"]);
  });

  it("measures that from when the route began, not from when it reached this task", async () => {
    const taskId = await start();
    w.runtime.script({ call: "research", input: { question: "What helps adults sleep better when stressed?" } }, { pause: true });
    // The scheduled job has already spent most of its time on other tasks.
    w.ctx.pace = { ...w.ctx.pace, routeMs: 290_000 };
    await advanceTask(w.ctx, taskId, { poll: false, began: Date.now() - 200_000 });
    assert.deepEqual(w.questions, [], "a two-minute step is not begun with ninety seconds left");
    await advanceTask(w.ctx, taskId, { poll: false, began: Date.now() });
    assert.equal(w.questions.length, 1);
  });

  it("runs a task again within the most a task may be given, even after its limit was raised", async () => {
    const taskId = await start();
    await w.db.update(w.schema.aiTasks).set({ state: "stopped", budgetCents: 1100 }).where(eq(w.schema.aiTasks.id, taskId));
    const again = await runAgain(deps(), founder, taskId);
    assert.equal(again.ok, true, again.ok ? "" : again.message);
    if (again.ok) assert.equal((await w.task(again.taskId)).budgetCents, 1000);
  });

  it("is not confirmed when the AI employee says it finished and filed nothing", async () => {
    const taskId = await start();
    w.runtime.script({ call: "submit_result", input: { summary: "All done, the draft is filed." } }, { end: "finished" });
    assert.deepEqual(await w.advance(taskId), { did: "advanced", state: "not_confirmed" });
    assert.equal((await w.task(taskId)).stateReason, "nothing_to_check");
    assert.deepEqual(await w.db.select().from(w.schema.blogPosts), []);
  });

  it("refuses a source the AI employee did not research, and lets it put that right", async () => {
    const taskId = await start();
    w.researchAnswers.push({ findings: [finding(NHS)] });
    w.runtime.script(
      { call: "research", input: { question: "What helps adults sleep better when stressed?" } },
      { call: "file_blog_draft", input: draft({ sources: [{ title: "Sleep problems", publisher: "Mind", url: MIND }] }) },
      { call: "file_blog_draft", input: draft() },
      { call: "submit_result", input: { summary: "Filed after fixing the sources." } },
      { end: "finished" }
    );
    assert.deepEqual(await w.advance(taskId), { did: "advanced", state: "done" });
    const filing = (await w.steps(taskId)).filter((s) => s.tool === "file_blog_draft").map((s) => [s.outcome, s.detail]);
    assert.deepEqual(filing, [["refused", "draft_refused"], ["ok", "ok"]]);
    assert.equal((await w.db.select().from(w.schema.blogPosts)).length, 1);
    assert.equal((await w.task(taskId)).refusals, 1);
  });

  it("is not confirmed if the draft is no longer what was filed by the time it is checked", async () => {
    const taskId = await start();
    w.researchAnswers.push({ findings: [finding(NHS)] });
    w.runtime.script({ call: "research", input: { question: "What helps adults sleep better when stressed?" } }, { call: "file_blog_draft", input: draft() }, { pause: true }, { end: "finished" });
    await w.advance(taskId);
    const [post] = await w.db.select().from(w.schema.blogPosts);
    await w.db.delete(w.schema.blogPosts).where(eq(w.schema.blogPosts.id, post.id));
    w.runtime.resume((await w.task(taskId)).sessionId!);
    assert.deepEqual(await w.advance(taskId), { did: "advanced", state: "not_confirmed" });
    assert.equal((await w.task(taskId)).stateReason, "result_not_found");
  });
});

describe("checking a filed result", () => {
  it("reads only a reference to a blog post", () => {
    assert.deepEqual(resultOf("blog_posts:0b0f9a52-7d0e-4c55-9f8e-6f1f0c3a2b11"), { kind: "blog_draft", id: "0b0f9a52-7d0e-4c55-9f8e-6f1f0c3a2b11" });
    for (const ref of [null, "", "blog_posts:", "blog_posts:1; drop table users", "users:0b0f9a52-7d0e-4c55-9f8e-6f1f0c3a2b11"]) assert.equal(resultOf(ref), null);
  });

  it("confirms nothing for a post a person wrote, a published post, or one with an untrusted source", async () => {
    const add = async (o: { origin?: "ai_draft" | "human_edit"; published?: boolean; url?: string }) => {
      const d = draft();
      const [post] = await w.db.insert(w.schema.blogPosts).values({ slug: `p-${Math.random().toString(36).slice(2)}`, status: "draft" }).returning();
      const [version] = await w.db
        .insert(w.schema.blogPostVersions)
        .values({ postId: post.id, number: 1, title: d.title, category: d.category, excerpt: d.excerpt, body: d.body, sources: [{ title: "Sleep", publisher: "NHS", url: o.url ?? NHS, accessed: null }], contentHash: "h", origin: o.origin ?? "ai_draft" })
        .returning();
      await w.db.update(w.schema.blogPosts).set({ currentVersionId: version.id, publishedVersionId: o.published ? version.id : null }).where(eq(w.schema.blogPosts.id, post.id));
      return `blog_posts:${post.id}`;
    };
    assert.match((await verifyResult(w.db, await add({}))) ?? "", /^A draft was filed/);
    assert.equal(await verifyResult(w.db, await add({ origin: "human_edit" })), null);
    assert.equal(await verifyResult(w.db, await add({ published: true })), null);
    assert.equal(await verifyResult(w.db, await add({ url: "https://sleep-hacks.example.com/x" })), null);
    assert.equal(await verifyResult(w.db, "blog_posts:0b0f9a52-7d0e-4c55-9f8e-6f1f0c3a2b11"), null);
  });
});

describe("marking an inbox item as read", () => {
  it("closes something the system only told a person, and never a question", async () => {
    const hiredNow = await w.hire();
    const task = await w.give(hiredNow);
    await raiseSystemRequest(w.db, w.clock.now, task, { trigger: "tool_limit" });
    await raiseSystemRequest(w.db, w.clock.now, task, { trigger: "stalled" });
    const [notice, question] = await w.requests(task.id);
    assert.equal(await markRead(w.db, w.clock.now, question.id, founder), false);
    assert.equal(await markRead(w.db, w.clock.now, notice.id, founder), true);
    assert.equal(await markRead(w.db, w.clock.now, notice.id, founder), false, "only once");
    const after = await w.requests(task.id);
    assert.deepEqual(after.map((r) => [r.trigger, r.state]).sort(), [["stalled", "open"], ["tool_limit", "answered"]]);
    assert.equal(after.find((r) => r.trigger === "tool_limit")?.answeredBy, founder);
  });
});
