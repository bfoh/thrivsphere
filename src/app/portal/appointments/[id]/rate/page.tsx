import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePortalClient } from "@/lib/portal-guard";
import { kindLabel } from "@/lib/allocation";
import { formatAppointment } from "@/lib/slot-groups";
import { getPortalRating } from "@/lib/queries/portal-rating";
import { clientStatusLine, ratingThanks, starsLabel } from "@/lib/rating-rules";
import { RatingForm, WithdrawReview } from "@/components/portal/RatingForm";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";

export const metadata: Metadata = { title: "Rate your session", robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function RateSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { clientId } = await requirePortalClient();
  if (!UUID.test(id)) notFound();

  const found = await getPortalRating(clientId, id);
  if (!found) notFound();
  const { appt, rating, window, editable, names } = found;
  const status = rating?.status;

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
                ? { stars: rating.stars, comment: rating.comment, share: status === "declined", nameStyle: rating.nameStyle }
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
