import type { MetadataRoute } from "next";
import { policyLinks, resources } from "@/data/site";
import { policies as policyText } from "@/data/policies";
import { getPublishedPosts } from "@/lib/queries/blog";
import { SITE_URL } from "@/lib/seo";

/** Rebuilt hourly, and straight away when a post is published or taken down. */
export const revalidate = 3600;

/**
 * `lastModified` is given only where the date is real: when a post was last
 * published and when a policy's current version took effect. Search engines
 * learn to ignore a sitemap that claims every page changed in the last hour,
 * so pages without a recorded date leave it out.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const core: MetadataRoute.Sitemap = [
    { url: SITE_URL, changeFrequency: "monthly", priority: 1 },
    { url: `${SITE_URL}/about`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE_URL}/team`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/services`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE_URL}/how-it-works`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/pricing`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE_URL}/book`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE_URL}/faq`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE_URL}/resources`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${SITE_URL}/contact`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/blog`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${SITE_URL}/reviews`, changeFrequency: "weekly", priority: 0.6 },
  ];

  const content: MetadataRoute.Sitemap = [
    ...resources.map((r) => ({ url: `${SITE_URL}/resources/${r.slug}`, priority: 0.6 })),
  ];

  // A database hiccup should cost the sitemap its articles, not the whole sitemap.
  const posts = await getPublishedPosts().catch((err) => {
    console.error("[sitemap] blog posts unavailable", err);
    return [];
  });
  const articles: MetadataRoute.Sitemap = posts.map((p) => ({
    url: `${SITE_URL}/blog/${p.slug}`,
    lastModified: p.publishedAt,
    priority: 0.6,
  }));

  // Policies are low priority for search but should still be discoverable.
  const policies: MetadataRoute.Sitemap = policyLinks.map((p) => ({
    url: `${SITE_URL}${p.href}`,
    lastModified: policyText[p.href.slice(1)]?.effectiveFrom,
    changeFrequency: "yearly" as const,
    priority: 0.3,
  }));

  return [...core, ...content, ...articles, ...policies];
}
