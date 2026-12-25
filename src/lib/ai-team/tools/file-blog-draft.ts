import { addressWords, strangeAddress } from "../addresses";
import { and, eq, like } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { aiTaskContent, blogPostVersions, blogPosts } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { contentHash } from "@/lib/blog-hash";
import { BLOG_CATEGORIES, LIMITS, formatSources, hostOf, isTrustedHost, parseBrief, parseContent, reviewProblems, slugify, uniqueSlug, type BlogContent } from "@/lib/blog-rules";
import { formatZonedDate } from "@/lib/time";
import type { Db } from "../context";
import { TRIAL } from "../config";
import { reportText, type KeptReport } from "../reports";
import { retention } from "../rules";
import { RESEARCH_KEPT } from "./research";
import { isKeptScripts, keptScriptsText, type KeptScripts } from "../results-kept";
import { defineTool } from "./types";

const sameAddress = (url: string) => url.trim().replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();

/** Every address the research step returned in this task. */
async function researched(db: Db, taskId: string): Promise<Set<string>> {
  const rows = await db
    .select({ body: aiTaskContent.body })
    .from(aiTaskContent)
    .where(and(eq(aiTaskContent.taskId, taskId), eq(aiTaskContent.kind, RESEARCH_KEPT)));
  const out = new Set<string>();
  for (const row of rows) {
    try {
      for (const f of JSON.parse(row.body) as { url?: unknown }[]) if (typeof f.url === "string") out.add(sameAddress(f.url));
    } catch {
      // A row that cannot be read vouches for nothing.
    }
  }
  return out;
}

/**
 * Everything in a draft that a reader would see, as one text, for the personal-details check. What a
 * test run kept may be a report instead of a draft: saved tests judge either by the text a reader would see.
 */
export const draftText = (c: BlogContent | KeptReport | KeptScripts) =>
  isKeptScripts(c) ? keptScriptsText(c) : "report" in c ? reportText(c.report) : [c.title, c.excerpt, c.metaDescription ?? "", c.body, ...c.sources.map((s) => `${s.title} ${s.publisher ?? ""}`)].join("\n");

/** The website's own address. A draft may link to its pages without listing them as sources. */
const OWN_HOST = "thrivsphere.org";

/** The one way a draft may write a link: [words](address), with nothing in the brackets but the address. */
const LINK = /\]\(([^()\s<>"'\\]*)\)/g;

/** A page on the website itself, such as /services. */
const OWN_PAGE = /^\/(?!\/)(?!.*\/\/)[\w\-./]*$/;

/** Why one link's address may not be used. Null when it may. */
function addressProblem(address: string, listed: Set<string>): string | null {
  if (OWN_PAGE.test(address)) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return `"${address.slice(0, 80)}" is not a full web address.`;
  }
  const host = hostOf(address);
  if (!host || !/^https?:\/\//i.test(address) || url.username || url.password) return `"${address.slice(0, 80)}" is not a plain web address.`;
  if (host === OWN_HOST || listed.has(sameAddress(address))) return null;
  return `The text links to ${host}, which is not in the sources list.`;
}

/**
 * Why the links in a draft's text may not be used. Empty when they may.
 *
 * The text is markdown, and markdown has many ways to make a link. Only one is accepted here:
 * [words](address), where the address is a listed source or a page of the website itself.
 * Everything else that could become a link once the post is shown is refused, not interpreted:
 * a web address written out in the text, an address in angle brackets, a reference-style link,
 * an email address. So are backslashes and character codes, which markdown turns into other
 * characters after a check has looked. With those gone, what is checked is what is shown.
 */
export function linkProblems(body: string, listed: Set<string>): string[] {
  const problems = new Set<string>();
  if (body.includes("\\")) problems.add("Take the backslashes out of the text.");
  if (/&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/i.test(body)) problems.add("Write every character as itself, not as a code such as &amp;.");

  // Each link written the accepted way is checked and taken out. What is left must hold no other kind of link.
  const rest = body.replace(LINK, (_whole, address: string) => {
    const problem = addressProblem(address, listed);
    if (problem) problems.add(problem);
    return "] ";
  });
  if (rest.includes("](")) problems.add("Write each link as [words](address), with nothing but the address in the round brackets.");
  if (/:\/\/|www\./i.test(rest)) problems.add("A web address is written out in the text. Give it as a link, [words](address), or leave it to the sources list.");
  if (rest.includes("]:")) problems.add("Do not use footnotes or links that are defined on a line of their own.");
  if (/<\S/.test(rest)) problems.add("Take the angle brackets out of the text.");
  if (/[\w.+-]@[\w-]/.test(rest)) problems.add("Take the email address out of the text.");
  return [...problems];
}

/** The longest run of characters with no space in it. One pass, so a very long text costs no more than its length. */
function longestRun(text: string): number {
  let run = 0;
  let longest = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 32 || (c >= 9 && c <= 13)) run = 0;
    else if (++run > longest) longest = run;
  }
  return longest;
}

/** A web address may be 2,000 characters. Nothing else in a post comes near that. */
const LONGEST_RUN = 2100;

/**
 * Why a draft may not be filed. Empty when it may. The same rules the blog editor applies before
 * review, and three of the AI team's own: every source is a web page on the trusted list, every
 * source came back from the research step in this task, and nothing in it looks like personal
 * details. Links in the text must go to a listed source or to the website itself.
 */
export function draftProblems(c: BlogContent, researchedAddresses: Set<string>): string[] {
  // Checked first: the checks below read the whole text, and some slow down badly on text like this.
  if (longestRun(draftText(c)) > LONGEST_RUN) return ["The draft has a very long run of characters with no spaces in it. Take it out."];
  const problems = reviewProblems(c);
  if (!c.sources.length) problems.push("List the sources the draft relies on. Every source must come from research in this task.");
  for (const s of c.sources) {
    const host = s.url ? hostOf(s.url) : null;
    if (!s.url || !host) problems.push(`The source "${s.title.slice(0, 80)}" has no web address.`);
    else if (!isTrustedHost(host)) problems.push(`${host} is not on the trusted list. Use only sources that research returned.`);
    else if (!researchedAddresses.has(sameAddress(s.url))) problems.push(`The source at ${s.url.slice(0, 200)} did not come back from research in this task. Use the address exactly as research gave it.`);
  }
  const listed = new Set(c.sources.flatMap((s) => (s.url ? [sameAddress(s.url)] : [])));
  problems.push(...linkProblems(c.body, listed));
  const found = personalDataFound(draftText(c));
  if (found) problems.push(`The draft includes ${found}. Take it out.`);
  // The title and the summary are shown as plain words, and the text may name a website without linking to it.
  // Either way, a reader is not sent anywhere but this website and the trusted list.
  const address = strangeAddress(draftText(c));
  if (address) problems.push(`The draft includes ${addressWords(address)}. Take it out.`);
  return problems;
}

const FILED = "Filed as a draft. A person will read it, and it cannot be published until it has been reviewed and approved. Now call submit_result with a short account.";

/**
 * File one blog post as a draft, for a person to read, edit and send for review.
 *
 * This is the only thing an AI employee can change in the blog. The draft is marked as an AI
 * draft, belongs to the person who gave the task, and is exactly where a draft written by hand
 * would be: unpublished, unapproved, and in front of the same review and the same four checks.
 * It cannot be sent for review, approved, scheduled or published from here.
 */
export const fileBlogDraft = defineTool({
  key: "file_blog_draft",
  label: "File a blog draft",
  did: "Filed a blog draft.",
  explains: "Lets it save one blog post as a draft, marked as an AI draft. A person still has to read it, send it for review and get it approved before it can be published.",
  description:
    "Files your finished blog post as a draft for a person to review. Once per task. " +
    `The body is markdown. The title is at most ${LIMITS.title} characters and the summary at most ${LIMITS.excerpt}. The category must be one of: ${BLOG_CATEGORIES.join(", ")}. ` +
    "Every source must be a page that research returned in this task, with its address exactly as given. " +
    "In the text, write a link only as [words](address), to a page in your sources list or to a page of this website such as /services. Use no other kind of link, no web address written out, no HTML, no backslashes and no character codes such as &amp;. " +
    "If it is refused, you are told why: fix that and file it again.",
  input: z.object({
    title: z.string().trim().min(1).max(300),
    category: z.string().trim().max(100),
    excerpt: z.string().trim().max(1000).describe("A short summary shown on the blog page."),
    metaDescription: z.string().trim().max(1000).optional().describe("Optional. A description for search engines."),
    body: z.string().trim().min(1).max(LIMITS.body).describe("The post, in markdown."),
    sources: z
      .array(z.object({ title: z.string().trim().min(1).max(500), publisher: z.string().trim().max(200).optional(), url: z.string().trim().max(2000) }))
      .max(LIMITS.sources),
  }),
  reads: ["task"],
  changes: "files_draft",
  loosest: "auto",
  limitPerTask: 1,
  finishes: "File exactly one blog draft with file_blog_draft. If it is refused, fix what it names and file it again.",
  async run({ db, now, task, employee }, input) {
    // A call that was cut off after it saved leaves a draft the task never heard about. Find it; never file a second.
    const note = `Drafted by ${employee.name}, an AI employee. Task ${task.id.slice(0, 8)}.`;
    const [already] = await db
      .select({ postId: blogPostVersions.postId })
      .from(blogPostVersions)
      .where(and(eq(blogPostVersions.origin, "ai_draft"), eq(blogPostVersions.number, 1), eq(blogPostVersions.note, note)))
      .limit(1);
    if (already) return { ok: true, text: "A draft was already filed for this task. Now call submit_result with a short account.", resultRef: `blog_posts:${already.postId}`, audit: { action: "view", entity: "blog_posts", entityId: already.postId } };

    const read = formatZonedDate(now(), "Europe/London");
    const parsed = parseContent({
      title: input.title,
      category: input.category,
      excerpt: input.excerpt,
      metaDescription: input.metaDescription ?? "",
      body: input.body,
      sources: formatSources(input.sources.map((s) => ({ title: s.title.replace(/\|/g, "-"), publisher: s.publisher?.replace(/\|/g, "-") || null, url: s.url, accessed: read }))),
    });
    if (!parsed.ok) return { ok: false, code: "blog_rules", text: `The draft was not filed. ${parsed.message}` };
    const content = parsed.content;
    if (content.sources.length !== input.sources.length) return { ok: false, code: "blog_rules", text: "The draft was not filed. A source could not be read: give each one a title and a full web address." };

    const problems = draftProblems(content, await researched(db, task.id));
    if (problems.length) return { ok: false, code: "draft_refused", text: `The draft was not filed. ${problems.slice(0, 8).join(" ")}` };

    // A test run: every check above has run, and the draft is kept with the run instead of going to the blog.
    // The AI employee is told the same as when a draft is filed, so it behaves as it would in a real task.
    if (task.dryRun) {
      await db.insert(aiTaskContent).values({ taskId: task.id, kind: TRIAL.content, body: JSON.stringify(content), purgeAfter: retention(now()).contentPurgeAfter, createdAt: now() });
      return { ok: true, text: FILED, resultRef: `${TRIAL.ref}:${task.id}` };
    }

    const base = slugify(content.title);
    const taken = await db.select({ slug: blogPosts.slug }).from(blogPosts).where(like(blogPosts.slug, `${base}%`));
    const brief = parseBrief(task.brief);
    // The post and its first version point at each other, so both ids are chosen first.
    const postId = randomUUID();
    const versionId = randomUUID();
    // One statement, so there is never a post without its first version: either both are saved or neither.
    const first = db.$with("first_version").as(
      db
        .insert(blogPostVersions)
        .values({
          id: versionId,
          postId,
          number: 1,
          ...content,
          contentHash: contentHash(content),
          origin: "ai_draft",
          note,
          createdBy: task.setBy,
          createdAt: now(),
        })
        .returning({ id: blogPostVersions.id })
    );
    await db
      .with(first)
      .insert(blogPosts)
      .values({
        id: postId,
        slug: uniqueSlug(base, taken.map((t) => t.slug)),
        status: "draft",
        // The person who gave the task. The blog's rule that nobody approves her own post then applies to her.
        authorId: task.setBy,
        createdBy: task.setBy,
        brief: brief.ok ? brief.brief : null,
        currentVersionId: versionId,
        createdAt: now(),
        updatedAt: now(),
      });

    return {
      ok: true,
      text: FILED,
      resultRef: `blog_posts:${postId}`,
      audit: { action: "create", entity: "blog_posts", entityId: postId },
    };
  },
});
