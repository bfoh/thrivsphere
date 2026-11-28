import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageShell } from "@/components/PageShell";
import { ArticleView } from "@/components/blog/ArticleView";
import { JsonLd } from "@/components/JsonLd";
import { blogPosting, ids, pageGraph, people, postPageExtra, teamMemberNamed } from "@/lib/structured-data";
import { teamPortraits } from "@/data/photos";
import { Engagement } from "@/components/blog/Engagement";
import { getApprovedComments, getPublishedPost, type PublicPost } from "@/lib/queries/blog";
import { isValidSlug, TEAM_AUTHOR } from "@/lib/blog-rules";
import { pageMetadata } from "@/lib/seo";

/**
 * One article. Only a post's published version is ever read, so a draft or a
 * version still waiting for review returns "not found" to the public.
 * Approved comments are part of the cached page and refreshed when a comment
 * is approved or hidden; the like count is read by the browser.
 */
export const revalidate = 300;

/** Nothing is built in advance: each article is made on its first visit, then cached. */
export function generateStaticParams() {
  return [];
}

async function load(slug: string) {
  return isValidSlug(slug) ? getPublishedPost(slug) : null;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const post = await load(slug);
  if (!post) return { title: "Article not found", robots: { index: false, follow: false } };
  return pageMetadata({
    path: `/blog/${post.slug}`,
    title: post.title,
    description: post.metaDescription || post.excerpt,
    type: "article",
    // The preview picture is drawn by opengraph-image.tsx, cover photo included.
    ownImage: true,
    article: {
      publishedTime: post.firstPublishedAt.toISOString(),
      modifiedTime: post.publishedAt.toISOString(),
      section: post.category,
      ...(post.authorName === TEAM_AUTHOR ? {} : { authors: [post.authorName] }),
    },
  });
}

/** The article, who wrote and reviewed it, and the practitioners named, for search engines and AI assistants. */
function structuredData(post: PublicPost) {
  const path = `/blog/${post.slug}`;
  const input = { ...post, description: post.metaDescription || post.excerpt };
  const named = [teamMemberNamed(post.authorName), teamMemberNamed(post.reviewerName)].filter((m) => m !== undefined);
  const practitioners = people(teamPortraits).filter((p) => named.some((m) => p["@id"] === ids.person(m.slug)));
  return pageGraph(
    {
      path,
      name: post.title,
      description: input.description,
      trail: [
        { name: "Blog", path: "/blog" },
        { name: post.title, path },
      ],
      extra: postPageExtra(input),
    },
    [blogPosting(input), ...practitioners],
  );
}

export default async function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = await load(slug);
  if (!post) notFound();
  const comments = await getApprovedComments(post.id);

  return (
    <PageShell eyebrow={post.category} title={post.title} watermark="Article">
      <JsonLd data={structuredData(post)} />
      <ArticleView
        title={post.title}
        body={post.body}
        sources={post.sources}
        coverSrc={post.coverImage ? `/blog/images/${post.coverImage}` : null}
        coverAlt={post.coverAlt}
        authorName={post.authorName}
        reviewerName={post.reviewerName}
        firstPublishedAt={post.firstPublishedAt}
        publishedAt={post.publishedAt}
        readTime={post.readTime}
        engagement={<Engagement slug={post.slug} comments={comments} />}
      />
    </PageShell>
  );
}
