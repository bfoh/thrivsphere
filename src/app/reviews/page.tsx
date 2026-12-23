import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { PageShell } from "@/components/PageShell";
import { pageGraph } from "@/lib/structured-data";
import { pageMetadata } from "@/lib/seo";
import { getPublishedReviews } from "@/lib/queries/ratings";
import { SUMMARY_MIN, reviewContext, reviewsLabel, starsLabel, summarise } from "@/lib/rating-rules";
import { bookCta } from "@/data/site";

// Publishing or removing a review refreshes this page straight away; this is only a backstop.
export const revalidate = 300;

const TITLE = "Client reviews";
const DESCRIPTION =
  "Reviews from people who have had sessions with ThriveSphere Wellbeing. Every review is from a client, about a session they attended, and published with their consent.";

export const metadata: Metadata = pageMetadata({ path: "/reviews", title: TITLE, description: DESCRIPTION });

/*
 * No Review or AggregateRating structured data: Google doesn't show star ratings a business
 * publishes about itself, and a review snippet here would read as marketing a health outcome.
 */
const graph = pageGraph({ path: "/reviews", name: TITLE, description: DESCRIPTION, trail: [{ name: TITLE, path: "/reviews" }] });

const published = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });

export default async function ReviewsPage() {
  const reviews = await getPublishedReviews();
  const s = summarise(reviews.map((r) => r.stars));

  return (
    <PageShell eyebrow="In their words" title={TITLE} intro="What people who have had sessions with us say. Every review here is from a client, about a session they attended.">
      <JsonLd data={graph} />

      <div style={{ display: "grid", gridTemplateColumns: "1fr 280px", gap: 40, alignItems: "start" }} className="two-col">
        <div>
          {reviews.length === 0 ? (
            <div className="card" style={{ padding: 28 }}>
              <p style={{ margin: 0, fontSize: 15.5, lineHeight: 1.65, color: "var(--ink)" }}>
                No reviews have been published yet. Clients can review a session from their account after they attend, and
                we publish every review that meets our{" "}
                <Link href="/review-policy" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>Review Policy</Link>.
              </p>
            </div>
          ) : (
            <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 16 }}>
              {reviews.map((r) => (
                // The homepage links here for a review it had to shorten.
                <li key={r.id} id={`review-${r.id}`} className="card" style={{ padding: "22px 24px", scrollMarginTop: 130 }}>
                  <article>
                    <Stars n={r.stars} />
                    {r.comment && (
                      <p style={{ margin: "10px 0 0", fontSize: 15.5, lineHeight: 1.65, color: "var(--ink)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                        {r.comment}
                      </p>
                    )}
                    <p style={{ margin: "12px 0 0", fontSize: 13.5, color: "var(--navy-soft)" }}>
                      <strong style={{ color: "var(--navy)" }}>{r.publicName}</strong> · {reviewContext(r.kind, r.sessionAt)} · published{" "}
                      {published(r.publishedAt)}
                    </p>
                  </article>
                </li>
              ))}
            </ol>
          )}
        </div>

        <aside style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {s.count >= SUMMARY_MIN && s.average !== null && (
            <div className="card" style={{ padding: 22 }}>
              <p style={{ margin: 0, fontSize: 34, fontWeight: 800, color: "var(--navy)" }}>
                {s.average.toFixed(1)}
                <span style={{ fontSize: 16, fontWeight: 700, color: "var(--navy-soft)" }}> out of 5</span>
              </p>
              <p style={{ margin: "4px 0 14px", fontSize: 13.5, color: "var(--navy-soft)" }}>
                From all {reviewsLabel(s.count)} published here
              </p>
              <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
                {s.distribution.map((d) => (
                  <li key={d.stars} style={{ display: "grid", gridTemplateColumns: "50px 1fr 28px", gap: 8, alignItems: "center", fontSize: 12.5, color: "var(--navy-soft)" }}>
                    <span>{d.stars} star{d.stars === 1 ? "" : "s"}</span>
                    <span style={{ height: 7, borderRadius: 4, background: "rgba(31,58,95,0.08)", overflow: "hidden" }}>
                      <span style={{ display: "block", height: "100%", width: `${(d.n / s.count) * 100}%`, background: "#bd951f" }} />
                    </span>
                    <span style={{ textAlign: "right" }}>{d.n}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card" style={{ padding: 22 }}>
            <h2 style={{ margin: "0 0 8px", fontSize: 15, color: "var(--navy)" }}>How reviews are checked</h2>
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: "var(--ink)" }}>
              Only clients can leave a review, after a session they attended. We read each one before it goes up and publish
              it whatever its rating. We never edit what someone wrote.{" "}
              <Link href="/review-policy" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>Our Review Policy</Link>
            </p>
          </div>

          <Link href={bookCta.href} className="pill pill-gold" style={{ padding: "12px 20px", fontSize: 14.5, textAlign: "center" }}>
            {bookCta.label}
          </Link>
        </aside>
      </div>

      <p style={{ margin: "28px 0 0", fontSize: 13, lineHeight: 1.6, color: "var(--navy-soft)", maxWidth: 760 }}>
        Reviews describe people&apos;s own experience of our sessions. ThriveSphere is a non-clinical wellbeing service: we
        don&apos;t diagnose or treat, and everyone&apos;s experience is different.
      </p>
    </PageShell>
  );
}

function Stars({ n }: { n: number }) {
  return (
    <span role="img" aria-label={starsLabel(n)} style={{ fontSize: 19, letterSpacing: 2, color: "#bd951f" }}>
      {"★".repeat(n)}
      <span style={{ color: "rgba(31,58,95,0.18)" }}>{"★".repeat(5 - n)}</span>
    </span>
  );
}
