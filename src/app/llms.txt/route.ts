import { llmsText } from "@/lib/llms";
import { getActivePlans } from "@/lib/queries/catalogue";
import { getPublishedPosts } from "@/lib/queries/blog";
import { displayPrice } from "@/lib/money";

/** A plain summary of the site for AI assistants. Rebuilt hourly, like the sitemap. */
export const revalidate = 3600;

export async function GET() {
  // A database hiccup should cost the summary its prices or posts, not the whole file.
  const [plans, posts] = await Promise.all([
    getActivePlans().catch(() => []),
    getPublishedPosts().catch(() => []),
  ]);
  const body = llmsText({
    prices: plans.map((p) => ({ name: p.name, label: displayPrice(p.amountPence) })),
    posts: posts.map((p) => ({ title: p.title, slug: p.slug, excerpt: p.excerpt })),
  });
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
}
