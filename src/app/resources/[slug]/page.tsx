import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { guideArticle, ids, pageGraph } from "@/lib/structured-data";
import { notFound } from "next/navigation";
import { PageShell } from "@/components/PageShell";
import { ProseBody } from "@/components/ProseBody";
import { Icon } from "@/components/icons";
import { resources } from "@/data/site";
import { resourceMetadata } from "@/lib/seo";
import Link from "next/link";

export function generateStaticParams() {
  return resources.map((r) => ({ slug: r.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  return resourceMetadata((await params).slug);
}

export default async function ResourcePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = resources.find((r) => r.slug === slug);
  if (!res) notFound();

  const path = `/resources/${res.slug}`;
  const graph = pageGraph(
    {
      path,
      name: res.title,
      description: res.seoDescription,
      trail: [
        { name: "Resource Centre", path: "/resources" },
        { name: res.title, path },
      ],
      extra: { mainEntity: { "@id": ids.article(path) } },
    },
    [guideArticle(res)],
  );

  return (
    <PageShell eyebrow={res.category} title={res.title} intro={res.desc} watermark="Resource">
      <JsonLd data={graph} />
      <div style={{ maxWidth: 720 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 22, fontSize: 13.5, color: "var(--navy-soft)" }}>
          <Link href="/resources" style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--teal-deep)", fontWeight: 700, textDecoration: "none" }}>
            <span style={{ display: "inline-flex", transform: "rotate(180deg)" }}>
              <Icon name="arrow" size={15} stroke="var(--teal-deep)" />
            </span>
            Resource Centre
          </Link>
          <span>·</span>
          <span>{res.type}</span>
        </div>

        <ProseBody body={res.body} />

        <div style={{ marginTop: 36, padding: "26px 24px", borderRadius: 16, background: "linear-gradient(135deg,#eef6f4,#e2efe9)", textAlign: "center" }}>
          <h3 style={{ margin: "0 0 8px", fontSize: 20, color: "var(--navy)" }}>Want to go deeper?</h3>
          <p style={{ margin: "0 auto 16px", maxWidth: 460, fontSize: 15, lineHeight: 1.55, color: "var(--ink)" }}>
            Work one-to-one with our team to put these tools into practice, at a pace that feels right for you.
          </p>
          <Link href="/book" className="pill pill-teal" style={{ padding: "13px 26px", fontSize: 14.5 }}>
            Book a Session <Icon name="arrow" size={16} />
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
