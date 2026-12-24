"use client";

import Link from "next/link";
import { Section } from "../Section";
import { PillButton } from "../PillButton";
import { FancyHeadline } from "../FancyHeadline";
import { bookCta } from "@/data/site";
import type { HomeReviews } from "@/lib/rating-rules";

const CREAM = "#efd98a";
const GOLD = "#bd951f";

/**
 * Client reviews on the homepage (owner's request, 23 December 2026).
 *
 * The most recent published reviews, whatever their rating: they are never chosen by stars (see
 * `forHomepage`). The section isn't rendered at all until a review has been published, so the
 * homepage never shows an empty or made-up one.
 */
export function Reviews({ reviews }: { reviews: HomeReviews }) {
  const { cards, count, average } = reviews;
  const light = { color: "#fff", fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3 } as const;

  return (
    <Section id="reviews" aura="teal" background="linear-gradient(160deg,#4fa8a8 0%,#3d8a8a 100%)" watermark="Reviews">
      <FancyHeadline
        lines={[
          [
            { t: "in their", size: 13, weight: 700, color: CREAM },
            { t: "OWN", size: 19, weight: 900, italic: true, color: "#fff" },
            { t: "words", size: 13, weight: 700, color: CREAM },
          ],
          [{ t: "CLIENT REVIEWS", size: 54, weight: 900, color: "#fff" }],
        ]}
      />
      <p style={{ margin: "14px 0 0", fontSize: 16.5, lineHeight: 1.6, maxWidth: 720, color: "#e9f4f4" }}>
        {average !== null && (
          <>
            <strong style={{ color: "#fff" }}>{average.toFixed(1)} out of 5</strong>, from all {count} published reviews.{" "}
          </>
        )}
        Every review is from a client, about a session they attended. {cards.length > 1 ? "These are the most recent" : "This is the most recent"},
        whatever the rating.
      </p>

      {/* Clients' own words. The mark keeps them out of what the AI team's page checker reads (src/lib/ai-team/page-text.ts). */}
      <ul
        data-written-by="clients"
        className="reviews-grid"
        style={{ listStyle: "none", margin: "32px 0 0", padding: 0, ["--n" as string]: cards.length, maxWidth: cards.length === 1 ? 540 : cards.length === 2 ? 860 : undefined }}
      >
        {cards.map((r) => (
          <li key={r.id} className="review-card">
            <figure style={{ margin: 0, display: "flex", flexDirection: "column", height: "100%" }}>
              <span role="img" aria-label={r.starsText} style={{ fontSize: 19, letterSpacing: 2, lineHeight: 1, color: GOLD }}>
                {"★".repeat(r.stars)}
                <span style={{ color: "rgba(31,58,95,0.18)" }}>{"★".repeat(5 - r.stars)}</span>
              </span>
              {r.text ? (
                <blockquote style={{ margin: "12px 0 0", fontSize: 15, lineHeight: 1.6, color: "var(--ink)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {r.text}
                  {r.cut && (
                    <>
                      {" "}
                      <Link href={`/reviews#review-${r.id}`} style={{ color: "var(--teal-deep)", fontWeight: 700, whiteSpace: "nowrap" }}>
                        Read in full
                      </Link>
                    </>
                  )}
                </blockquote>
              ) : (
                <p style={{ margin: "12px 0 0", fontSize: 15, lineHeight: 1.6, color: "var(--navy-soft)" }}>Rated {r.starsText}.</p>
              )}
              <figcaption style={{ marginTop: "auto", paddingTop: 16, fontSize: 13.5, lineHeight: 1.45, color: "var(--navy-soft)" }}>
                <strong style={{ display: "block", fontSize: 14.5, color: "var(--navy)" }}>{r.name}</strong>
                {r.context}
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>

      <p
        style={{
          margin: "28px 0 0",
          background: "rgba(255,255,255,0.12)",
          border: "1px solid rgba(255,255,255,0.25)",
          borderRadius: 14,
          padding: "16px 20px",
          color: "#eef6f6",
          fontSize: 14,
          lineHeight: 1.55,
          maxWidth: 820,
        }}
      >
        <strong style={{ color: "#fff" }}>How reviews are checked.</strong> Only clients can leave one. We read each review
        before it goes up, publish it whatever its rating, and never edit what someone wrote.{" "}
        <Link href="/review-policy" style={light}>
          Our Review Policy
        </Link>
      </p>

      <div className="cta-stack" style={{ marginTop: 26, display: "flex", gap: 14, flexWrap: "wrap" }}>
        <PillButton variant="gold" size="lg" href={bookCta.href} icon="arrow">
          {bookCta.label}
        </PillButton>
        <PillButton variant="ghost" size="lg" href="/reviews" style={{ background: "rgba(255,255,255,0.9)", borderColor: "rgba(255,255,255,0.6)" }}>
          {count > cards.length ? `Read all ${count} reviews` : "See the reviews page"}
        </PillButton>
      </div>
    </Section>
  );
}
