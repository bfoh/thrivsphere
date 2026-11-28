import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { coreGraph, itemList } from "@/lib/structured-data";
import { coreMetadata } from "@/lib/seo";
import { PageShell } from "@/components/PageShell";
import { Icon } from "@/components/icons";
import { bookCta, resources } from "@/data/site";
import { SignpostList } from "@/components/SignpostList";
import Link from "next/link";

export const metadata: Metadata = coreMetadata("/resources");

export default function ResourcesPage() {
  const graph = coreGraph("/resources", {
    type: "CollectionPage",
    extra: { mainEntity: itemList(resources.map((r) => ({ name: r.title, path: `/resources/${r.slug}` }))) },
  });

  return (
    <PageShell
      eyebrow="Resource Centre"
      watermark="Resources"
      title="Free wellbeing resources, whenever you need them"
      intro="A growing library of trusted guides, exercises and articles to support your wellbeing between sessions — free to explore."
      aura="teal"
    >
      <JsonLd data={graph} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 20 }} className="two-col">
        {resources.map((r) => (
          <Link key={r.slug} href={`/resources/${r.slug}`} className="tile" style={{ padding: 26, display: "flex", gap: 16 }}>
            <span className="tile-icon">
              <Icon name={r.icon} size={24} stroke="#fff" />
            </span>
            <div>
              <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--gold)" }}>
                {r.category}
              </span>
              <h3 style={{ margin: "4px 0 6px", fontSize: 17, color: "var(--navy)", lineHeight: 1.25 }}>{r.title}</h3>
              <p style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, color: "var(--ink)" }}>{r.desc}</p>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span style={{ fontSize: 12.5, color: "var(--navy-soft)" }}>{r.type}</span>
                <span className="tile-arrow">
                  Read resource <Icon name="arrow" size={15} stroke="var(--teal-deep)" />
                </span>
              </div>
            </div>
          </Link>
        ))}
      </div>

      <h2 style={{ margin: "52px 0 6px", fontSize: 26, fontWeight: 800, color: "var(--navy)" }}>
        Where else you can turn
      </h2>
      <p style={{ margin: "0 0 26px", fontSize: 15.5, lineHeight: 1.6, color: "var(--ink)", maxWidth: 700 }}>
        ThriveSphere is a non-clinical service and is not an emergency or crisis service. If what you
        need sits outside what we offer, these organisations can help.
      </p>
      <SignpostList />

      <div style={{ marginTop: 34, textAlign: "center", background: "linear-gradient(135deg,#f2f6ee,#e6efe1)", borderRadius: 18, padding: "34px 24px" }}>
        <h3 style={{ margin: "0 0 8px", fontSize: 21, color: "var(--navy)" }}>Looking for personalised support?</h3>
        <p style={{ margin: "0 auto 18px", maxWidth: 480, fontSize: 15, lineHeight: 1.55, color: "var(--ink)" }}>
          Support begins with an Initial Wellbeing Needs Review — a 50-minute online conversation
          about your concerns, strengths and personal wellbeing goals.
        </p>
        <Link href={bookCta.href} className="pill pill-gold" style={{ padding: "13px 26px", fontSize: 14.5 }}>
          {bookCta.label} <Icon name="arrow" size={16} />
        </Link>
      </div>
    </PageShell>
  );
}
