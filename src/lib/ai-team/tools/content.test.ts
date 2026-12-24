import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { RESEARCH } from "../config";
import { MIND, NHS, draft, finding } from "../testing/content";
import { aiWorld } from "../testing/setup";
import { CALL_MICRO_USD } from "../research";
import { linkProblems } from "./file-blog-draft";
import { runTool } from "./run";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
let setter: string;
let hired: Awaited<ReturnType<W["hire"]>>;
let task: Awaited<ReturnType<W["give"]>>;

beforeEach(async () => {
  w = await aiWorld();
  setter = (await w.staff("dana")).userId;
  hired = await w.hire();
  task = await w.give(hired, { setBy: setter, brief: { topic: "Sleep and stress", audience: "general", takeaway: "", length: "standard", notes: "" } });
});

let n = 0;
const call = (name: string, input: unknown = {}, on = task) =>
  runTool({ db: w.db, now: w.ctx.now, task: on, employee: hired.employee, version: hired.version, research: w.ctx.research, tools: w.ctx.tools, audit: w.ctx.audit }, { id: `toolu_${++n}`, name, input });

/** Research that returned these addresses, as an earlier step of the task would have. */
async function researched(...urls: string[]) {
  w.researchAnswers.push({ findings: urls.map((u) => finding(u)) });
  const out = await call("research", { question: "What helps adults sleep better?" });
  assert.equal(out.outcome, "ok");
}
const posts = () => w.db.select().from(w.schema.blogPosts);

describe("what the content assistant may read", () => {
  it("the brand kit and writing rules, in the words every AI feature is given", async () => {
    const out = await call("get_brand_kit");
    assert.equal(out.outcome, "ok");
    assert.match(out.text, /Rules you always follow/);
    assert.match(out.text, /Never write, invent, paraphrase or edit a testimonial/);
  });

  it("the services and prices as the website shows them", async () => {
    await w.db.delete(w.schema.pricePlans);
    await w.db.delete(w.schema.services);
    await w.db.insert(w.schema.services).values([
      { slug: "one-to-one", name: "One-to-one wellbeing support", summary: "A calm space to talk.", description: "Longer text.", durationMinutes: 50, sortOrder: 1 },
      { slug: "retired", name: "A service no longer offered", description: "Old.", active: false, sortOrder: 2 },
    ]);
    await w.db.insert(w.schema.pricePlans).values([
      { slug: "single", name: "Single session", amountPence: 3500, sessions: 1, sortOrder: 1 },
      { slug: "old", name: "Old plan", amountPence: 9900, active: false, sortOrder: 2 },
    ]);
    const out = await call("get_service_facts");
    assert.equal(out.outcome, "ok");
    assert.match(out.text, /One-to-one wellbeing support: A calm space to talk\. \(50 minutes\)/);
    assert.match(out.text, /Single session: £35/);
    assert.equal(out.text.includes("no longer offered"), false);
    assert.equal(out.text.includes("Old plan"), false);
    assert.match(out.text, /non-clinical/);
  });

  it("the titles of published posts, and nothing that is still a draft", async () => {
    assert.match((await call("list_post_titles")).text, /No posts are published/);
    const add = async (slug: string, title: string, published: boolean) => {
      const [post] = await w.db.insert(w.schema.blogPosts).values({ slug, status: published ? "published" : "draft" }).returning();
      const [version] = await w.db.insert(w.schema.blogPostVersions).values({ postId: post.id, number: 1, title, category: "Self-care", contentHash: "h", origin: "human_edit" }).returning();
      await w.db.update(w.schema.blogPosts).set({ currentVersionId: version.id, ...(published ? { publishedVersionId: version.id, publishedAt: w.clock.now } : {}) }).where(eq(w.schema.blogPosts.id, post.id));
    };
    await add("rest-well", "Rest well", true);
    await add("not-ready", "A draft nobody has approved", false);
    const out = await call("list_post_titles");
    assert.match(out.text, /Rest well \(Self-care\): https:\/\/thrivsphere\.org\/blog\/rest-well/);
    assert.equal(out.text.includes("nobody has approved"), false);
  });
});

describe("research", () => {
  it("passes the question on, returns findings marked as outside material, and records what it cost", async () => {
    w.researchAnswers.push({ findings: [finding(NHS)], searches: 2, usage: { input: 20_000, output: 1_000, cacheRead: 0, cacheWrite: 0 } });
    const out = await call("research", { question: "What helps adults sleep better?" });
    assert.equal(out.outcome, "ok");
    assert.deepEqual(w.questions, ["What helps adults sleep better?"]);
    assert.match(out.text, /outside material/);
    assert.equal(out.text.includes(NHS), true);

    const [row] = await w.usage();
    assert.equal(row.aiTaskId, task.id);
    assert.equal(row.aiEmployeeId, hired.employee.id);
    assert.equal(row.actorId, setter);
    assert.equal(row.sessionId, null);
    assert.equal(row.webSearches, 2);
    assert.equal(row.costMicroUsd, 20_000 * 4 + 1_000 * 20 + 20_000);
    assert.equal(row.outcome, "ok");
  });

  it("looks nothing up when the question holds personal details", async () => {
    const out = await call("research", { question: "What should I tell my client called Sam about sleep?" });
    assert.deepEqual([out.outcome, out.code], ["refused", "personal_data"]);
    assert.deepEqual(w.questions, []);
    assert.deepEqual(await w.usage(), []);
  });

  it("says so when the research step declines or fails, and still records the cost", async () => {
    w.researchAnswers.push({ outcome: "refused" }, { outcome: "error" });
    assert.equal((await call("research", { question: "A question it declines to look up." })).code, "research_declined");
    assert.equal((await call("research", { question: "A question that fails to come back." })).code, "research_failed");
    assert.deepEqual((await w.usage()).map((u) => u.outcome).sort(), ["error", "refused"]);
  });

  it("allows only so many requests in a task, counting the ones that failed", async () => {
    for (let i = 0; i < RESEARCH.callsPerTask; i++) {
      w.researchAnswers.push({ outcome: "error" });
      assert.equal((await call("research", { question: `Question number ${i} about sleep.` })).code, "research_failed");
    }
    const over = await call("research", { question: "One more question about sleep." });
    assert.deepEqual([over.outcome, over.code], ["refused", "limit_reached"]);
    assert.equal(w.questions.length, RESEARCH.callsPerTask);
  });
});

describe("research and the money held back for it", () => {
  it("counts and charges a call that was cut off before it answered", async () => {
    w.ctx.research = async () => {
      throw new Error("cut off");
    };
    const out = await call("research", { question: "What helps adults sleep better?" });
    assert.equal(out.outcome, "failed");
    const [row, ...more] = await w.usage();
    assert.deepEqual(more, []);
    assert.deepEqual([row.outcome, row.costMicroUsd, row.aiTaskId], ["error", CALL_MICRO_USD, task.id]);
  });

  it("charges what a call really used once it answers, not what was held for it", async () => {
    w.researchAnswers.push({ findings: [finding(NHS)], searches: 1, usage: { input: 1_000, output: 100, cacheRead: 0, cacheWrite: 0 } });
    await call("research", { question: "What helps adults sleep better?" });
    const [row] = await w.usage();
    assert.equal(row.costMicroUsd, 1_000 * 4 + 100 * 20 + 10_000);
  });

  it("stops once the money held back for research is spent, even with questions left", async () => {
    // One very dear request: 600,000 tokens in is $2.40 at the dearest price, past the $2 held back.
    w.researchAnswers.push({ findings: [finding(NHS)], usage: { input: 600_000, output: 0, cacheRead: 0, cacheWrite: 0 }, searches: 0 });
    assert.equal((await call("research", { question: "What helps adults sleep better?" })).outcome, "ok");
    const next = await call("research", { question: "A second question about sleep." });
    assert.deepEqual([next.outcome, next.code], ["refused", "limit_reached"]);
    assert.equal(w.questions.length, 1);
  });
});

describe("filing a blog draft", () => {
  it("files a draft that belongs to the person who gave the task, marked as an AI draft", async () => {
    await researched(NHS);
    const out = await call("file_blog_draft", draft());
    assert.equal(out.outcome, "ok", out.text);

    const [post] = await posts();
    assert.equal(out.resultRef, `blog_posts:${post.id}`);
    assert.equal(post.status, "draft");
    assert.equal(post.authorId, setter);
    assert.equal(post.createdBy, setter);
    assert.equal(post.approvedVersionId, null);
    assert.equal(post.publishedVersionId, null);
    assert.equal(post.slug, "sleep-and-stress-small-steps-that-help");
    assert.equal(post.brief?.topic, "Sleep and stress");

    const [version] = await w.db.select().from(w.schema.blogPostVersions).where(eq(w.schema.blogPostVersions.postId, post.id));
    assert.equal(post.currentVersionId, version.id);
    assert.equal(version.origin, "ai_draft");
    assert.equal(version.createdBy, setter);
    assert.match(version.note ?? "", /^Drafted by Content assistant, an AI employee\. Task [0-9a-f]{8}\.$/);
    assert.deepEqual(version.sources.map((s) => [s.url, s.publisher, s.accessed]), [[NHS, "NHS", "2026-12-23"]]);

    const audit = w.audits.at(-1)!;
    assert.deepEqual([audit.action, audit.entity, audit.entityId, audit.aiEmployeeId], ["create", "blog_posts", post.id, hired.employee.id]);
  });

  it("files one draft a task, and gives a second post its own address", async () => {
    await researched(NHS);
    assert.equal((await call("file_blog_draft", draft())).outcome, "ok");
    await w.db.insert(w.schema.aiTaskSteps).values({ taskId: task.id, kind: "tool", tool: "file_blog_draft", outcome: "ok" });
    assert.equal((await call("file_blog_draft", draft())).code, "limit_reached");

    const other = await w.give(hired, { setBy: setter });
    w.researchAnswers.push({ findings: [finding(NHS)] });
    await call("research", { question: "What helps adults sleep better?" }, other);
    assert.equal((await call("file_blog_draft", draft(), other)).outcome, "ok");
    assert.deepEqual((await posts()).map((p) => p.slug).sort(), ["sleep-and-stress-small-steps-that-help", "sleep-and-stress-small-steps-that-help-2"]);
  });

  const refusals: [string, Record<string, unknown>, RegExp][] = [
    ["a title over the blog's limit", { title: "A".repeat(121) }, /The title is 121 characters/],
    ["a category the blog does not have", { category: "Miracle cures" }, /Choose a category from the list/],
    ["a post too short to review", { body: "Too short to be a post." }, /Write at least 150 words/],
    ["no sources at all", { sources: [] }, /List the sources/],
    ["a source that is not on the trusted list", { sources: [{ title: "Sleep hacks", url: "https://sleep-hacks.example.com/post" }] }, /sleep-hacks\.example\.com is not on the trusted list/],
    ["a trusted source that research did not return in this task", { sources: [{ title: "Sleep problems", publisher: "Mind", url: MIND }] }, /did not come back from research in this task/],
    ["a source with no real address", { sources: [{ title: "A book about sleep", url: "not an address" }] }, /could not be read|has no web address/],
    ["a link in the text that is not a listed source", { body: `${draft().body}\n\nSee [this](https://elsewhere.example.org/page).` }, /links to elsewhere\.example\.org, which is not in the sources list/],
    ["an email address in the text", { body: `${draft().body}\n\nWrite to sam.jones@elsewhere.test for more.` }, /includes an email address/],
    ["something about a client", { body: `${draft().body}\n\nOne of my clients told me this helped.` }, /includes something about a client/],
  ];
  for (const [what, change, why] of refusals) {
    it(`refuses ${what}, says why, and files nothing`, async () => {
      await researched(NHS);
      const out = await call("file_blog_draft", draft(change));
      assert.equal(out.outcome, "refused");
      assert.match(out.text, /^The draft was not filed\./);
      assert.match(out.text, why);
      assert.deepEqual(await posts(), []);
    });
  }

  // Every way markdown can make a link, each pointing somewhere that is not a listed source.
  const ELSEWHERE = "elsewhere.example.org";
  const tricks: [string, string][] = [
    ["an address in angle brackets", `See <https://${ELSEWHERE}/page> for more.`],
    ["an address written out in the text", `See https://${ELSEWHERE}/page for more.`],
    ["an address that starts with www", `See www.${ELSEWHERE} for more.`],
    ["a link defined on a line of its own", `See [this page][1] for more.\n\n[1]: https://${ELSEWHERE}/page`],
    ["a link defined on a line of its own with no scheme", `See [this page][1] for more.\n\n[1]: //${ELSEWHERE}/page`],
    ["an address inside angle brackets inside a link", `See [this page](<https://${ELSEWHERE}/page>) for more.`],
    ["a space before the address", `See [this page]( https://${ELSEWHERE}/page) for more.`],
    ["a title after the address", `See [this page](${NHS} "https://${ELSEWHERE}") for more.`],
    ["an address with no scheme", `See [this page](//${ELSEWHERE}/page) for more.`],
    ["a backslash that hides where the address goes", `See [this page](https://thrivsphere.org\\@${ELSEWHERE}) for more.`],
    ["a backslash inside the scheme", `See https\\://${ELSEWHERE}/page for more.`],
    ["a character code inside the scheme", `See [this page](https&colon;//${ELSEWHERE}/page) for more.`],
    ["a numbered character code", `See [this page](https&#58;//${ELSEWHERE}/page) for more.`],
    ["a name and password before the address", `See [this page](https://thrivsphere.org@${ELSEWHERE}/page) for more.`],
    ["the website's name as part of another address", `See [this page](https://thrivsphere.org.${ELSEWHERE}/page) for more.`],
    ["an address that is not a web page", `See [this page](javascript:alert(1)) for more.`],
    ["a phone link", `Ring [this number](tel:+440000000000) for more.`],
    ["a path that leaves the website", `See [this page](/..//${ELSEWHERE}) for more.`],
  ];
  for (const [what, added] of tricks) {
    it(`refuses a link made with ${what}`, async () => {
      await researched(NHS);
      const out = await call("file_blog_draft", draft({ body: `${draft().body}\n\n${added}` }));
      assert.equal(out.outcome, "refused", added);
      assert.match(out.text, /^The draft was not filed\./);
      assert.deepEqual(await posts(), []);
    });
  }

  it("says what is wrong with a link in words the AI employee can act on", () => {
    const listed = new Set([NHS.replace(/\/+$/, "").toLowerCase()]);
    assert.deepEqual(linkProblems(`Read [the guide](${NHS}) and [book a chat](/book).`, listed), []);
    assert.deepEqual(linkProblems(`Read [the guide](${NHS.toUpperCase().replace("HTTPS", "https")}#top).`, listed), [], "the same page, written a little differently");
    assert.deepEqual(linkProblems("See https://elsewhere.example.org for more.", listed), ["A web address is written out in the text. Give it as a link, [words](address), or leave it to the sources list."]);
    assert.deepEqual(linkProblems("Rock \\& roll.", listed), ["Take the backslashes out of the text."]);
    assert.deepEqual(linkProblems("Fish &amp; chips.", listed), ["Write every character as itself, not as a code such as &amp;."]);
    assert.deepEqual(linkProblems("Fish & chips, R&D; and 3 < 5 > 2.", listed), [], "ordinary writing is left alone");
  });

  it("refuses a very long run of characters before any slower check reads it", async () => {
    await researched(NHS);
    const began = Date.now();
    const out = await call("file_blog_draft", draft({ body: `${draft().body}\n\n${"a".repeat(90_000)}` }));
    assert.equal(out.outcome, "refused");
    assert.match(out.text, /very long run of characters/);
    assert.ok(Date.now() - began < 2_000, "it did not grind through the text");
  });

  it("finds the draft a cut-off call left behind, and never files a second", async () => {
    await researched(NHS);
    // The first call saved the draft and was cut off before the task was told: no step says it happened.
    assert.equal((await call("file_blog_draft", draft())).outcome, "ok");
    const again = await call("file_blog_draft", draft({ title: "Sleep and stress, written again" }));
    assert.equal(again.outcome, "ok");
    assert.match(again.text, /already filed/);
    const [post, ...more] = await posts();
    assert.deepEqual(more, []);
    assert.equal(again.resultRef, `blog_posts:${post.id}`);
  });

  it("does not accept a source that only another task researched", async () => {
    const other = await w.give(hired, { setBy: setter });
    w.researchAnswers.push({ findings: [finding(NHS)] });
    await call("research", { question: "What helps adults sleep better?" }, other);
    const out = await call("file_blog_draft", draft());
    assert.equal(out.outcome, "refused");
    assert.match(out.text, /did not come back from research in this task/);
  });

  it("may link to the website's own pages without listing them", async () => {
    await researched(NHS);
    const out = await call("file_blog_draft", draft({ body: `${draft().body}\n\nYou can [book a free chat](https://thrivsphere.org/book).` }));
    assert.equal(out.outcome, "ok", out.text);
  });

  it("cannot be used by an AI employee that was not given it", async () => {
    const reader = await w.hire({ name: "Reader", tools: { submit_result: "auto", research: "auto" } });
    const theirs = await w.give(reader, { setBy: setter });
    const out = await runTool({ db: w.db, now: w.ctx.now, task: theirs, employee: reader.employee, version: reader.version, research: w.ctx.research, tools: w.ctx.tools, audit: w.ctx.audit }, { id: "toolu_x", name: "file_blog_draft", input: draft() });
    assert.deepEqual([out.outcome, out.code], ["refused", "not_allowed"]);
    assert.deepEqual(await posts(), []);
  });
});
