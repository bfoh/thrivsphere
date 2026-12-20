import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { coreGraph, offerCatalogue } from "@/lib/structured-data";
import { coreMetadata } from "@/lib/seo";
import { PageShell } from "@/components/PageShell";
import { Icon } from "@/components/icons";
import { brand, introChat, plans as planCopy } from "@/data/site";
import { CurrencyProvider, CurrencySwitch, Price } from "@/components/Currency";
import { getExchangeRates } from "@/lib/queries/exchange-rates";
import { toPricingCard } from "@/lib/pricing";
import { getActivePlans } from "@/lib/queries/catalogue";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";
import Link from "next/link";

export const metadata: Metadata = coreMetadata("/pricing");

// Prices live in the database. The page is rebuilt at most every five minutes,
// so a price change shows here without a redeploy.
export const revalidate = 300;

/** Packages are bought from the client's account; single appointments are booked. */
const ctaHref = (sessions: number) => (sessions > 1 ? "/portal/purchase" : "/book");

export default async function PricingPage() {
  const copy = new Map(planCopy.map((p) => [p.slug, p]));
  const [rows, rates] = await Promise.all([getActivePlans(), getExchangeRates()]);
  const plans = rows.map((row) => toPricingCard(row, copy.get(row.slug)));

  const catalogue = offerCatalogue(plans);
  const graph = coreGraph("/pricing", { extra: { mainEntity: { "@id": catalogue["@id"] } }, nodes: [catalogue] });

  return (
    <PageShell
      eyebrow="Pricing and Packages"
      watermark="Pricing"
      title="Clear, simple pricing"
      intro="Every session is 50 minutes, online. The Initial Wellbeing Needs Review is charged separately from the packages. Packages are optional — you can continue with individual appointments without purchasing one."
    >
      <JsonLd data={graph} />
      <div className="card" style={{ padding: "18px 24px", marginBottom: 24, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
        <p style={{ margin: 0, flex: "1 1 380px", fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)" }}>
          <strong style={{ color: "var(--navy)" }}>{introChat.title}, free.</strong> {introChat.text}
        </p>
        <Link href="/book" className="pill pill-teal" style={{ padding: "11px 22px", fontSize: 14 }}>
          {introChat.cta} <Icon name="arrow" size={16} />
        </Link>
      </div>
      <CurrencyProvider rates={rates}>
      <CurrencySwitch />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 18 }} className="prog-grid">
        {plans.map((p) => (
          <div key={p.slug} className={`price-card${p.featured ? " featured" : ""}`}>
            <h2 style={{ margin: "0 0 6px", fontSize: 19, color: "var(--navy)" }}>{p.name}</h2>
            <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: 6, margin: "10px 0" }}>
              <Price pence={p.amountPence} large style={{ fontSize: 34, fontWeight: 800, color: "var(--teal-deep)" }} />
              <span style={{ fontSize: 13.5, color: "var(--navy-soft)" }}>{p.unit}</span>
            </div>
            <p style={{ margin: "0 0 16px", fontSize: 14, lineHeight: 1.5, color: "var(--ink)" }}>{p.blurb}</p>
            <ul style={{ listStyle: "none", margin: "0 0 22px", padding: 0, display: "flex", flexDirection: "column", gap: 9 }}>
              {p.features.map((f) => (
                <li key={f} style={{ display: "flex", gap: 8, fontSize: 14, color: "var(--ink)" }}>
                  <span style={{ flex: "0 0 auto" }}>
                    <Icon name="check" size={17} stroke="var(--teal)" />
                  </span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <Link
              href={ctaHref(p.sessions)}
              className={`pill ${p.featured ? "pill-gold" : "pill-teal"}`}
              // marginTop:auto pins every CTA to the foot of its card so the
              // row of buttons lines up even though the cards differ in height.
              style={{
                width: "100%",
                marginTop: "auto",
                padding: "13px 16px",
                fontSize: 13.5,
                textAlign: "center",
              }}
            >
              {p.cta} <Icon name="arrow" size={16} />
            </Link>
          </div>
        ))}
      </div>
      </CurrencyProvider>

      <p style={{ marginTop: 22, fontSize: 14, color: "var(--navy-soft)", textAlign: "center", lineHeight: 1.6 }}>
        {brand.availabilityLine} Support is not limited to a fixed number of sessions — see{" "}
        <Link href="/how-it-works" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
          How It Works
        </Link>
        . Payments, cancellations and refunds are covered by our{" "}
        <Link href="/payments" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
          Cancellation and Refund Policy
        </Link>
        .
      </p>

      <NotCrisisNotice style={{ marginTop: 34 }} />

      <p style={{ margin: "22px 0 0", fontSize: 14.5, color: "var(--navy-soft)", textAlign: "center" }}>
        Already a client?{" "}
        <Link href="/sign-in" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
          Sign in
        </Link>{" "}
        to book or buy sessions from your account. Questions? Read our{" "}
        <Link href="/faq" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
          FAQ
        </Link>
        .
      </p>
    </PageShell>
  );
}
