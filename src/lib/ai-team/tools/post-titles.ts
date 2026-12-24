import { desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { blogPostVersions, blogPosts } from "@/db/schema";
import { defineTool } from "./types";

/** The posts already on the public blog, so a new draft does not repeat one. Titles and addresses only. */
export const listPostTitles = defineTool({
  key: "list_post_titles",
  label: "See which blog posts are already published",
  did: "Looked at which blog posts are already published.",
  explains: "Lets it see the titles of posts already on the blog, so it does not write the same one twice.",
  description: "Returns the titles and addresses of the posts already published on the blog. Check it so that your draft does not repeat one, and link to a post only by an address listed here.",
  input: z.object({}),
  reads: ["public_pages"],
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 2,
  async run({ db }) {
    const posts = await db
      .select({ slug: blogPosts.slug, title: blogPostVersions.title, category: blogPostVersions.category })
      .from(blogPosts)
      .innerJoin(blogPostVersions, eq(blogPostVersions.id, blogPosts.publishedVersionId))
      .where(isNotNull(blogPosts.publishedVersionId))
      .orderBy(desc(blogPosts.publishedAt))
      .limit(200);
    if (!posts.length) return { ok: true, text: "No posts are published on the blog yet." };
    return { ok: true, text: ["Posts already published on the blog:", ...posts.map((p) => `- ${p.title} (${p.category}): https://thrivsphere.org/blog/${p.slug}`)].join("\n") };
  },
});
