import { toJsonLd } from "@/lib/structured-data";

/**
 * Structured data for search engines and AI assistants, as the Next.js guide
 * recommends: a script tag in the page, with `<` escaped
 * (node_modules/next/dist/docs/01-app/02-guides/json-ld.md).
 */
export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLd(data) }} />;
}
