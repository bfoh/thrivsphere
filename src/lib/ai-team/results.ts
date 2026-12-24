import { and, desc, eq } from "drizzle-orm";
import { aiTaskContent, blogPostVersions, blogPosts } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { hostOf, isTrustedHost, reviewProblems, type BlogContent } from "@/lib/blog-rules";
import { TRIAL } from "./config";
import type { Db } from "./context";
import { draftText } from "./tools/file-blog-draft";

/**
 * Checking a result. An AI employee saying it has finished proves nothing, so when a task ends
 * the system looks for what was filed and checks it again, from the stored record. A task is
 * `done` only when this finds what it should; otherwise it is `not_confirmed`.
 */

/**
 * What a filed result is, read from the reference a tool recorded: `table:id`. A test run files
 * nothing: its reference names the run's own task, where the draft it would have filed is kept.
 */
export function resultOf(ref: string | null): { kind: "blog_draft" | "trial"; id: string } | null {
  const [table, id] = (ref ?? "").split(":");
  if (!/^[0-9a-f-]{36}$/i.test(id ?? "")) return null;
  if (table === "blog_posts") return { kind: "blog_draft", id: id! };
  return table === TRIAL.ref ? { kind: "trial", id: id! } : null;
}

/** What a test run would have filed, as it was kept with the run. Null when it kept nothing readable. */
export async function trialContent(db: Db, taskId: string): Promise<BlogContent | null> {
  const [kept] = await db
    .select({ body: aiTaskContent.body })
    .from(aiTaskContent)
    .where(and(eq(aiTaskContent.taskId, taskId), eq(aiTaskContent.kind, TRIAL.content)))
    .orderBy(desc(aiTaskContent.createdAt))
    .limit(1);
  try {
    const content = kept ? (JSON.parse(kept.body) as BlogContent | null) : null;
    return content && typeof content.body === "string" && Array.isArray(content.sources) ? content : null;
  } catch {
    return null;
  }
}

/** The checks every filed draft is put through again, from the stored record. Null when one fails. */
function checkedLine(content: BlogContent, lead: string): string | null {
  if (reviewProblems(content).length) return null;
  const trusted = content.sources.every((s) => {
    const host = s.url ? hostOf(s.url) : null;
    return host !== null && isTrustedHost(host);
  });
  if (!content.sources.length || !trusted) return null;
  if (personalDataFound(draftText(content))) return null;
  const n = content.sources.length;
  return `${lead} · it passed the blog checks · ${n} ${n === 1 ? "source" : "sources"}, all on the trusted list · no personal details found`;
}

/** A stored version as the blog's own rules read it. (The blog's helper for this lives in a server-only file.) */
const contentOf = (v: typeof blogPostVersions.$inferSelect): BlogContent => ({
  title: v.title,
  category: v.category,
  excerpt: v.excerpt,
  metaDescription: v.metaDescription,
  body: v.body,
  sources: v.sources ?? [],
  coverImage: v.coverImage,
  coverAlt: v.coverAlt,
});

/** The line shown under a checked result, or null when it cannot be confirmed. */
export async function verifyResult(db: Db, ref: string): Promise<string | null> {
  const result = resultOf(ref);
  if (!result) return null;
  if (result.kind === "trial") {
    const kept = await trialContent(db, result.id);
    return kept ? checkedLine(kept, "A test run: the draft was checked and not filed") : null;
  }

  const [row] = await db
    .select({ post: blogPosts, version: blogPostVersions })
    .from(blogPosts)
    .innerJoin(blogPostVersions, eq(blogPostVersions.id, blogPosts.currentVersionId))
    .where(eq(blogPosts.id, result.id))
    .limit(1);
  // It must be there, still a draft, and nothing may have been published from it.
  if (!row || row.post.publishedVersionId !== null || row.version.origin !== "ai_draft") return null;

  return checkedLine(contentOf(row.version), "A draft was filed");
}
