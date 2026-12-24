import { eq } from "drizzle-orm";
import { blogPostVersions, blogPosts } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { hostOf, isTrustedHost, reviewProblems, type BlogContent } from "@/lib/blog-rules";
import type { Db } from "./context";
import { draftText } from "./tools/file-blog-draft";

/**
 * Checking a result. An AI employee saying it has finished proves nothing, so when a task ends
 * the system looks for what was filed and checks it again, from the stored record. A task is
 * `done` only when this finds what it should; otherwise it is `not_confirmed`.
 */

/** What a filed result is, read from the reference a tool recorded: `table:id`. */
export function resultOf(ref: string | null): { kind: "blog_draft"; id: string } | null {
  const [table, id] = (ref ?? "").split(":");
  return table === "blog_posts" && /^[0-9a-f-]{36}$/i.test(id ?? "") ? { kind: "blog_draft", id: id! } : null;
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

  const [row] = await db
    .select({ post: blogPosts, version: blogPostVersions })
    .from(blogPosts)
    .innerJoin(blogPostVersions, eq(blogPostVersions.id, blogPosts.currentVersionId))
    .where(eq(blogPosts.id, result.id))
    .limit(1);
  // It must be there, still a draft, and nothing may have been published from it.
  if (!row || row.post.publishedVersionId !== null || row.version.origin !== "ai_draft") return null;

  const content = contentOf(row.version);
  if (reviewProblems(content).length) return null;
  const trusted = content.sources.every((s) => {
    const host = s.url ? hostOf(s.url) : null;
    return host !== null && isTrustedHost(host);
  });
  if (!content.sources.length || !trusted) return null;
  if (personalDataFound(draftText(content))) return null;

  const n = content.sources.length;
  return `A draft was filed · it passed the blog checks · ${n} ${n === 1 ? "source" : "sources"}, all on the trusted list · no personal details found`;
}
