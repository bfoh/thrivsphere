import type { Metadata } from "next";
import Link from "next/link";
import { requirePortalClient } from "@/lib/portal-guard";
import { requireClientAccess } from "@/lib/guard";
import { NOTICE_PERIOD, kindLabel } from "@/lib/allocation";
import { REVIEW_WORD, cancelWarning, freeUntil, packageWords, pastWords, remainingWords } from "@/lib/appointment-words";
import { getPortalAppointments } from "@/lib/queries/portal-appointments";
import { formatAppointment } from "@/lib/slot-groups";
import { CancelAppointment } from "@/components/portal/CancelAppointment";
import { starsLabel, type ReviewStatus } from "@/lib/rating-rules";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";

export const metadata: Metadata = { title: "Your appointments", robots: { index: false, follow: false } };

export default async function AppointmentsPage() {
  const { clientId } = await requirePortalClient();
  await requireClientAccess(clientId, { entity: "appointments", action: "view" });

  const now = new Date();
  const { upcoming, past, remaining, packages } = await getPortalAppointments(clientId, now);

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "40px 24px 72px" }}>
      <h1 style={{ margin: "0 0 6px", fontSize: "clamp(24px,4.6vw,30px)", fontWeight: 800, color: "var(--navy)" }}>
        Your appointments
      </h1>
      <p style={{ margin: "0 0 28px", fontSize: 15, lineHeight: 1.6, color: "var(--navy-soft)" }}>
        Times are shown in UK time. Join from here, or from the button in your emails, which asks you to sign in first.
      </p>

      <section className="card" style={{ padding: 24, marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 17, color: "var(--navy)" }}>Upcoming</h2>
          <Link href="/portal/book" className="pill pill-gold" style={{ padding: "9px 18px", fontSize: 13.5 }}>
            Book a session
          </Link>
        </div>

        {upcoming.length === 0 ? (
          <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)" }}>
            You have no upcoming appointments.{" "}
            <Link href="/portal/book" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
              Choose a time
            </Link>{" "}
            whenever you&apos;re ready.
          </p>
        ) : (
          <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 14 }}>
            {upcoming.map((a) => {
              const { link, movable, started } = a;
              return (
                <li key={a.id} style={{ padding: 16, borderRadius: 12, border: "1px solid rgba(31,58,95,0.12)", background: "#fff" }}>
                  <div style={{ fontSize: 15.5, fontWeight: 800, color: "var(--navy)" }}>{formatAppointment(a.startsAt)}</div>
                  <div style={{ marginTop: 3, fontSize: 13.5, color: "var(--navy-soft)" }}>
                    {kindLabel(a.kind)} · with {a.practitioner ?? "your practitioner"} · online
                  </div>
                  {movable && (
                    <div style={{ marginTop: 3, fontSize: 13, color: "var(--navy-soft)" }}>
                      {freeUntil(a)}
                    </div>
                  )}

                  <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                    {link ? (
                      <a href={link} target="_blank" rel="noopener noreferrer" className="pill pill-teal" style={{ padding: "9px 18px", fontSize: 13.5 }}>
                        Join session
                      </a>
                    ) : (
                      <span style={{ fontSize: 13.5, color: "var(--navy-soft)" }}>
                        Your joining link will appear here before the session.
                      </span>
                    )}
                    {!started && (
                      <a href={`/api/portal/appointments/${a.id}/calendar`} download style={{ fontSize: 13.5, fontWeight: 700, color: "var(--teal-deep)" }}>
                        Add to calendar
                      </a>
                    )}
                    {movable ? (
                      <Link href={`/portal/appointments/${a.id}/reschedule`} style={{ fontSize: 13.5, fontWeight: 700, color: "var(--teal-deep)" }}>
                        Reschedule
                      </Link>
                    ) : (
                      !started && (
                        <span style={{ fontSize: 13, color: "var(--navy-soft)" }}>
                          Less than {NOTICE_PERIOD} away —{" "}
                          <Link href="/portal/messages" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>message us</Link>{" "}
                          to change it.
                        </span>
                      )
                    )}
                    {!started && <CancelAppointment appointmentId={a.id} warning={cancelWarning(a.startsAt, !!a.packageId, a.kind, now)} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card" style={{ padding: 24, marginBottom: 18 }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 17, color: "var(--navy)" }}>Sessions remaining</h2>
        <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: "var(--ink)" }}>
          {remainingWords(remaining)}{" "}
          <Link href="/portal/purchase" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
            Buy sessions
          </Link>
        </p>
        {packages.length > 0 && (
          <ul style={{ margin: "12px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
            {packages.map((p) => (
              <li key={p.id} style={{ fontSize: 13.5, color: "var(--navy-soft)" }}>
                {packageWords(p)}
              </li>
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section className="card" style={{ padding: 24 }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 17, color: "var(--navy)" }}>Past and cancelled</h2>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
            {past.map((a) => (
              <li key={a.id} style={{ fontSize: 14, color: "var(--ink)" }}>
                <strong style={{ color: "var(--navy)" }}>{formatAppointment(a.startsAt)}</strong> —{" "}
                {pastWords(a)}
                <RateLink id={a.id} rating={a.rating} open={a.rateable} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <NotCrisisNotice style={{ marginTop: 26 }} />
    </div>
  );
}

/** "Rate this session" while the window is open; afterwards, the rating they gave. */
function RateLink({ id, rating, open }: { id: string; rating: { stars: number; status: string } | null; open: boolean }) {
  const link = { marginLeft: 8, fontSize: 13.5, fontWeight: 700, color: "var(--teal-deep)" } as const;
  if (rating) {
    const word = REVIEW_WORD[rating.status as ReviewStatus];
    return (
      <Link href={`/portal/appointments/${id}/rate`} style={link} aria-label={`Your rating: ${starsLabel(rating.stars)}${word ? `, ${word}` : ""}`}>
        · {"★".repeat(rating.stars)}
        {word ? ` ${word}` : ""}
      </Link>
    );
  }
  if (!open) return null;
  return (
    <Link href={`/portal/appointments/${id}/rate`} style={link}>
      · Rate this session
    </Link>
  );
}
