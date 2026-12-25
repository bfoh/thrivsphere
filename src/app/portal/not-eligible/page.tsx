import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { UNDER_18 } from "@/lib/registration-words";

export const metadata: Metadata = {
  title: "Support for under-18s",
  robots: { index: false, follow: false },
};

/**
 * Shown when the age gate refuses someone under 18.
 *
 * A refusal should still leave them somewhere useful. Someone who reached a
 * wellbeing service and was turned away is, if anything, more in need of a
 * next step than the average visitor — so this page is signposting, not a
 * closed door.
 */
export default function NotEligiblePage() {
  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "48px 24px 72px" }}>
      <h1 style={{ margin: "0 0 12px", fontSize: "clamp(24px,5vw,32px)", fontWeight: 800, color: "var(--navy)" }}>
        {UNDER_18.title}
      </h1>
      <div style={{ marginBottom: 30, display: "flex", flexDirection: "column", gap: 10 }}>
        {UNDER_18.words.map((w) => (
          <p key={w} style={{ margin: 0, fontSize: 16, lineHeight: 1.65, color: "var(--ink)" }}>{w}</p>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {UNDER_18.options.map((o) => (
          <div
            key={o.name}
            className="card"
            style={{ padding: "18px 22px", borderLeft: `4px solid ${o.urgent ? "var(--gold)" : "var(--teal)"}` }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 14, flexWrap: "wrap", alignItems: "baseline" }}>
              <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, color: "var(--navy)" }}>{o.name}</h2>
              {o.phone && (
                <span style={{ fontSize: 16, fontWeight: 800, color: "var(--teal-deep)" }}>{o.phone}</span>
              )}
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 14.5, lineHeight: 1.55, color: "var(--ink)" }}>{o.detail}</p>
            {o.url && (
              <a href={o.url} target="_blank" rel="noopener noreferrer" className="tile-arrow" style={{ marginTop: 8 }}>
                Visit website <Icon name="arrow" size={15} stroke="var(--teal-deep)" />
              </a>
            )}
          </div>
        ))}
      </div>

      <p style={{ margin: "28px 0 0", fontSize: 13.5 }}>
        <Link href="/" style={{ color: "var(--teal-deep)", fontWeight: 700, textDecoration: "none" }}>
          Back to the ThriveSphere website
        </Link>
      </p>
    </div>
  );
}
