import type { Metadata } from "next";
import { coreMetadata } from "@/lib/seo";
import { HomeDeck } from "@/components/HomeDeck";
import { getPublishedServices } from "@/lib/queries/catalogue";
import { getPublishedReviews } from "@/lib/queries/ratings";
import { forHomepage } from "@/lib/rating-rules";
import { JsonLd } from "@/components/JsonLd";
import { coreGraph, ids, people } from "@/lib/structured-data";
import { teamPortraits } from "@/data/photos";

// Service wording is edited in the back office, and reviews are published
// there; both refresh this page straight away, so this is only a backstop.
export const revalidate = 300;

export const metadata: Metadata = coreMetadata("/");

/**
 * Who runs the site and who the practitioners are, for search engines and AI
 * assistants. Google reads the business name, logo and contact details from
 * the homepage in particular.
 */
const graph = coreGraph("/", { extra: { about: { "@id": ids.organisation } }, nodes: people(teamPortraits) });

export default async function Home() {
  const [services, reviews] = await Promise.all([getPublishedServices(), getPublishedReviews()]);
  return (
    <>
      <JsonLd data={graph} />
      <HomeDeck services={services} reviews={forHomepage(reviews)} />
    </>
  );
}
