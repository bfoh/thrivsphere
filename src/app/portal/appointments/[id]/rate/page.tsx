import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { requirePortalClient } from "@/lib/portal-guard";
import { requireClientAccess } from "@/lib/guard";
import { getDb } from "@/db";
import { appointments, clients, sessionRatings } from "@/db/schema";
import { kindLabel } from "@/lib/allocation";
import { formatAppointment } from "@/lib/slot-groups";
import { canEdit, canRate, clientStatusLine, publicName, ratingThanks, starsLabel, type NameStyle, type ReviewStatus } from "@/lib/rating-rules";
import { RatingForm, WithdrawReview } from "@/components/portal/RatingForm";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";

export const metadata: Metadata = { title: "Rate your session", robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function RateSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { clientId } = await requirePortalClient();
  if (!UUID.test(id)) notFound();

  const db = getDb();
  // Scoped to the signed-in client, so another client's id is simply not found.
  const [appt] = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, id), eq(appointments.clientId, clientId)))
    .limit(1);
  if (!appt) notFound();
  await requireClientAccess(clientId, { entity: "session_ratings", entityId: id, action: "view" });

  const [[rating], [me]] = await Promise.all([
    db.select().from(sessionRatings).where(eq(sessionRatings.appointmentId, id)).limit(1),
    db.select({ preferredName: clients.preferredName, legalName: clients.legalName }).from(clients).where(eq(clients.id, clientId)).limit(1),
  ]);

  const now = new Date();
  const window = canRate(appt, now);
  const status = rating?.status as ReviewStatus | undefined;
  const editable = rating ? canEdit(status!, rating.declineReason, window.ok) : window.ok;
  const names = Object.fromEntries(
    (["initials", "first_initial", "anonymous"] as NameStyle[]).map((s) => [s, publicName(s, me?.preferredName ?? "", me?.legalName)])
  ) as Record<NameStyle, string>;

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "40px 24px 72px" }}>
      <Link href="/portal/appointments" style={{ fontSize: 13.5, fontWeight: 700, color: "var(--teal-deep)" }}>
        ← Your appointments
      </Link>
      <h1 style={{ margin: "14px 0 8px", fontSize: "clamp(24px,4.6vw,30px)", fontWeight: 800, color: "var(--navy)" }}>
        Rate your session
      </h1>
      <p style={{ margin: "0 0 24px", fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>
        {kindLabel(appt.kind)} on <strong>{formatAppointment(appt.startsAt)}</strong>. Honest feedback, good or bad, helps us
        improve. It won&apos;t affect the support you receive.
      </p>

      {rating && (
        <div className="card" style={{ padding: 22, marginBottom: 18 }}>
          <p style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "var(--navy)" }}>
            Your rating: <span aria-label={starsLabel(rating.stars)}>{"★".repeat(rating.stars)}<span style={{ color: "rgba(31,58,95,0.25)" }}>{"★".repeat(5 - rating.stars)}</span></span>
          </p>
          {rating.comment && (
            <p style={{ margin: "8px 0 0", fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)", whiteSpace: "pre-wrap" }}>{rating.comment}</p>
          )}
          <p style={{ margin: "10px 0 0", fontSize: 14, lineHeight: 1.55, color: "var(--navy-soft)" }}>
            {clientStatusLine(status!, rating.declineReason)}
            {status === "published" && rating.publicName ? ` Shown as “${rating.publicName}”. ` : " "}
            {status === "published" && (
              <Link href="/reviews" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>See it</Link>
            )}
          </p>
          {/* Sharing refreshes this page without the form, so the help that goes with a worrying comment is here too. */}
          {rating.needsAttention && (
            <p role="note" style={{ margin: "12px 0 0", padding: "12px 14px", borderRadius: 10, background: "rgba(189,149,31,0.1)", fontSize: 14, lineHeight: 1.6, color: "var(--navy)" }}>
              {ratingThanks(false, true)}
            </p>
          )}
          {(status === "pending" || status === "published") && (
            <div style={{ marginTop: 12 }}>
              <WithdrawReview appointmentId={id} published={status === "published"} />
            </div>
          )}
        </div>
      )}

      {editable ? (
        <>
          {rating && (
            <h2 style={{ margin: "8px 0 12px", fontSize: 17, color: "var(--navy)" }}>
              {status === "declined" ? "Edit and send it again" : "Change your rating"}
            </h2>
          )}
          <RatingForm
            appointmentId={id}
            names={names}
            initial={
              rating
                ? { stars: rating.stars, comment: rating.comment, share: status === "declined", nameStyle: (rating.nameStyle as NameStyle | null) ?? null }
                : undefined
            }
          />
        </>
      ) : (
        !rating && (
          <div className="card" style={{ padding: 26 }}>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>{!window.ok && window.reason}</p>
          </div>
        )
      )}

      <NotCrisisNotice style={{ marginTop: 26 }} />
    </div>
  );
}
