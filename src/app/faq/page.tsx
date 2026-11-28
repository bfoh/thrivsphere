import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { coreGraph, faqEntities } from "@/lib/structured-data";
import { coreMetadata } from "@/lib/seo";
import Link from "next/link";
import { PageShell } from "@/components/PageShell";
import { FaqList } from "@/components/FaqList";

export const metadata: Metadata = coreMetadata("/faq");

export default function FaqPage() {
  const graph = coreGraph("/faq", { type: "FAQPage", extra: { mainEntity: faqEntities() } });

  return (
    <PageShell eyebrow="FAQ" watermark="FAQ" title="Frequently asked questions">
      <JsonLd data={graph} />
      <FaqList />
      <p style={{ margin: "30px 0 0", fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>
        Still have a question?{" "}
        <Link href="/contact" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
          Contact us
        </Link>
        .
      </p>
    </PageShell>
  );
}
