import type { Metadata } from "next";
import Link from "next/link";
import { requireCapability } from "@/lib/guard";
import { can } from "@/lib/authz";
import { Section, Empty } from "@/components/admin/RecordUI";
import { ReviewModeration } from "@/components/admin/ReviewModeration";
import { getAllRatings, getRatingsForPractitioner } from "@/lib/queries/ratings";
import { kindLabel } from "@/lib/allocation";
import { DECLINE_REASONS, NOT_A_REASON, isDeclineReason, starsLabel, summarise, type ReviewStatus } from "@/lib/rating-rules";

export const metadata: Metadata = { title: "Ratings", robots: { index: false, follow: false } };

const dt = (v: Date) =>
  v.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const day = (v: Date) => v.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" });
const month = (v: Date) => v.toLocaleDateString("en-GB", { timeZone: "Europe/London", month: "long", year: "numeric" });

const STATUS: Record<ReviewStatus, { label: string; tone: string }> = {
  private: { label: "Private", tone: "" },
  pending: { label: "To read", tone: "gold" },
  published: { label: "Published", tone: "ok" },
  declined: { label: "Not published", tone: "warn" },
  withdrawn: { label: "Removed by client", tone: "" },
};

const VIEWS = [
  { key: "queue", label: "To read" },
  { key: "published", label: "Published" },
  { key: "declined", label: "Not published" },
  { key: "all", label: "All ratings" },
] as const;
type View = (typeof VIEWS)[number]["key"];

/**
 * Session ratings (owner's decision, 23 December 2026).
 *
 * The founder and admins see every rating and vet the reviews clients asked to share. A
 * practitioner sees ratings of their own sessions, without the client's name. Opening the page is
 * logged.
 */
export default async function RatingsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const actor = await requireCapability("rating:read:own", { entity: "session_ratings", action: "view", detail: "viewed session ratings" });
  if (!can(actor, "review:moderate")) return <OwnRatings practitionerId={actor.userId} />;

  const asked = (await searchParams).view;
  const view: View = VIEWS.find((v) => v.key === asked)?.key ?? "queue";
  const all = await getAllRatings();
  const byStatus = (s: ReviewStatus) => all.filter((x) => x.r.status === s);
  const queue = byStatus("pending").sort((a, b) => Number(b.r.needsAttention) - Number(a.r.needsAttention));
  const attention = all.filter((x) => x.r.needsAttention && x.r.status !== "pending");
  const rows = view === "queue" ? queue : view === "all" ? all : byStatus(view);
  const counts: Record<View, number> = { queue: queue.length, published: byStatus("published").length, declined: byStatus("declined").length, all: all.length };

  const everything = summarise(all.map((x) => x.r.stars));
  const published = summarise(byStatus("published").map((x) => x.r.stars));

  return (
    <div className="adm-page">
      <div className="adm-head">
        <div className="adm-head-text">
          <h1 className="adm-title">Ratings</h1>
          <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.6, color: "var(--navy-soft)", maxWidth: 720 }}>
            Clients rate sessions they attended. Reviews they ask to share wait here until you publish them. {NOT_A_REASON} See the{" "}
            <Link href="/review-policy" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>Review Policy</Link>.
          </p>
        </div>
      </div>

      <div className="adm-stats">
        <Stat label="All ratings" value={everything.average === null ? "—" : `${everything.average.toFixed(1)} / 5`} hint={`${everything.count} rating${everything.count === 1 ? "" : "s"}, private and shared`} />
        <Stat label="On the website" value={published.average === null ? "—" : `${published.average.toFixed(1)} / 5`} hint={`${published.count} published`} />
        <Stat label="To read" value={String(queue.length)} hint="Shared by clients, waiting for you" tone={queue.some((x) => x.r.needsAttention) ? "danger" : undefined} />
      </div>

      {attention.length > 0 && (
        <Section title="Comments that may need follow-up" subtitle="Something in these suggests the client may be at risk. Follow the safeguarding procedure.">
          <List rows={attention} moderate={false} />
        </Section>
      )}

      <nav className="adm-tabs" aria-label="Ratings" style={{ margin: "4px 0 16px" }}>
        {VIEWS.map((v) => (
          <Link key={v.key} href={v.key === "queue" ? "/admin/ratings" : `/admin/ratings?view=${v.key}`} className="adm-tab" aria-current={view === v.key ? "page" : undefined}>
            {v.label} <span className="adm-tab-count">{counts[v.key]}</span>
          </Link>
        ))}
      </nav>

      <Section title={VIEWS.find((v) => v.key === view)!.label} subtitle={view === "all" ? "Every rating, newest first. Private ones are never published." : undefined}>
        {rows.length === 0 ? <Empty>{view === "queue" ? "Nothing waiting." : "None yet."}</Empty> : <List rows={rows} moderate />}
      </Section>

      <Section title="Stars, all ratings">
        <Distribution counts={everything.distribution} total={everything.count} />
      </Section>
    </div>
  );
}

type Row = Awaited<ReturnType<typeof getAllRatings>>[number];

function List({ rows, moderate }: { rows: Row[]; moderate: boolean }) {
  return (
    <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 12 }}>
      {rows.map(({ r, clientName, practitionerName, moderatorName }) => {
        const status = r.status as ReviewStatus;
        const urgent = r.needsAttention && (status === "pending" || !moderate);
        return (
          <li
            key={r.id}
            style={{
              border: `1px solid ${urgent ? "var(--a-danger-line)" : "var(--a-line)"}`,
              background: urgent ? "var(--a-danger-soft)" : "transparent",
              borderRadius: 12,
              padding: "14px 17px",
            }}
          >
            {r.needsAttention && (
              <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--a-danger)" }}>
                Possible risk: read and follow up
              </p>
            )}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 13, color: "var(--navy-soft)" }}>
              <Stars n={r.stars} />
              <span className="adm-badge" data-tone={STATUS[status].tone || undefined}>{STATUS[status].label}</span>
              <Link href={`/admin/clients/${r.clientId}`} style={{ fontSize: 14, fontWeight: 700, color: "var(--navy)" }}>{clientName}</Link>
              <span>· {kindLabel(r.kind)}, {day(r.sessionAt)}</span>
              {practitionerName && <span>· with {practitionerName}</span>}
              <span>· rated {dt(r.createdAt)}</span>
            </div>
            {r.comment ? (
              <p style={{ margin: "8px 0 10px", fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.comment}</p>
            ) : (
              <p style={{ margin: "8px 0 10px", fontSize: 13.5, color: "var(--navy-soft)", fontStyle: "italic" }}>No comment.</p>
            )}
            {r.flags.length > 0 && (
              <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--a-gold)", fontWeight: 700 }}>Noticed: {r.flags.join(" · ")}</p>
            )}
            {r.publicName && (status === "pending" || status === "published" || status === "declined") && (
              <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--navy-soft)" }}>
                Shown as “{r.publicName}” · {kindLabel(r.kind)}, {month(r.sessionAt)}
                {r.consentAt ? ` · consent given ${dt(r.consentAt)} (Review Policy v${r.consentPolicyVersion ?? "?"})` : ""}
              </p>
            )}
            {(status === "published" || status === "declined") && r.moderatedAt && (
              <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--navy-soft)" }}>
                {status === "published" ? "Published" : `Not published: ${r.declineReason && isDeclineReason(r.declineReason) ? DECLINE_REASONS[r.declineReason].label : r.declineReason}`}
                {` ${dt(r.moderatedAt)}`}
                {moderatorName ? ` by ${moderatorName}` : ""}
              </p>
            )}
            {status === "withdrawn" && r.withdrawnAt && (
              <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--navy-soft)" }}>Removed from the website by the client {dt(r.withdrawnAt)}.</p>
            )}
            {moderate && <ReviewModeration ratingId={r.id} status={status} />}
          </li>
        );
      })}
    </ol>
  );
}

/** A practitioner's own sessions: what clients said, not who said it. */
async function OwnRatings({ practitionerId }: { practitionerId: string }) {
  const rows = await getRatingsForPractitioner(practitionerId);
  const s = summarise(rows.map((r) => r.stars));
  return (
    <div className="adm-page">
      <div className="adm-head">
        <div className="adm-head-text">
          <h1 className="adm-title">Ratings of your sessions</h1>
          <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.6, color: "var(--navy-soft)", maxWidth: 680 }}>
            What clients said about sessions you gave, without their names. The founder and admins decide what goes on the website.
          </p>
        </div>
      </div>
      <div className="adm-stats">
        <Stat label="Your average" value={s.average === null ? "—" : `${s.average.toFixed(1)} / 5`} hint={`${s.count} rating${s.count === 1 ? "" : "s"}`} />
      </div>
      <Section title="Ratings" subtitle="Newest first">
        {rows.length === 0 ? (
          <Empty>No ratings yet. Clients can rate a session once you mark it as attended.</Empty>
        ) : (
          <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 12 }}>
            {rows.map((r) => (
              <li key={r.id} style={{ border: "1px solid var(--a-line)", borderRadius: 12, padding: "14px 17px" }}>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 13, color: "var(--navy-soft)" }}>
                  <Stars n={r.stars} />
                  <span>{kindLabel(r.kind)}, {month(r.sessionAt)}</span>
                  {r.status === "published" && <span className="adm-badge" data-tone="ok">On the website</span>}
                </div>
                {r.comment && (
                  <p style={{ margin: "8px 0 0", fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.comment}</p>
                )}
                {r.needsAttention && (
                  <p style={{ margin: "8px 0 0", fontSize: 12.5, fontWeight: 700, color: "var(--a-danger)" }}>
                    This comment may suggest the client is at risk. The team has been emailed to follow it up.
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: string }) {
  return (
    <div className="adm-stat" data-tone={tone}>
      <span className="adm-stat-label">{label}</span>
      <span className="adm-stat-value">{value}</span>
      <span className="adm-stat-hint">{hint}</span>
    </div>
  );
}

function Stars({ n }: { n: number }) {
  return (
    <span aria-label={starsLabel(n)} style={{ fontSize: 16, letterSpacing: 1, color: "#bd951f" }}>
      {"★".repeat(n)}
      <span style={{ color: "rgba(31,58,95,0.2)" }}>{"★".repeat(5 - n)}</span>
    </span>
  );
}

function Distribution({ counts, total }: { counts: { stars: number; n: number }[]; total: number }) {
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8, maxWidth: 460 }}>
      {counts.map((c) => (
        <li key={c.stars} style={{ display: "grid", gridTemplateColumns: "56px 1fr 40px", gap: 10, alignItems: "center", fontSize: 13, color: "var(--navy-soft)" }}>
          <span>{c.stars} star{c.stars === 1 ? "" : "s"}</span>
          <span style={{ height: 8, borderRadius: 4, background: "var(--a-subtle)", overflow: "hidden" }}>
            <span style={{ display: "block", height: "100%", width: total ? `${(c.n / total) * 100}%` : 0, background: "#bd951f" }} />
          </span>
          <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{c.n}</span>
        </li>
      ))}
    </ul>
  );
}
