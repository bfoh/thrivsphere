import type { Metadata } from "next";
import Link from "next/link";
import { requirePortalClient } from "@/lib/portal-guard";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { requireClientAccess } from "@/lib/guard";
import { getDb } from "@/db";
import { appointments, clients, packages, sessionRatings } from "@/db/schema";
import { Icon } from "@/components/icons";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";
import { ReminderToggle } from "@/components/portal/ReminderToggle";
import { sessionsRemaining } from "@/lib/allocation";
import { formatAppointment } from "@/lib/slot-groups";
import { countMyOpenWorksheets } from "@/lib/queries/worksheets";
import { RATING_WINDOW_DAYS } from "@/lib/rating-rules";
import { kindLabel } from "@/lib/allocation";

export const metadata: Metadata = {
  title: "Your account",
  robots: { index: false, follow: false },
};

export default async function PortalPage() {
  const state = await requirePortalClient();

  // Guarded even though this is the client's own record: the read is audited
  // like any other access to confidential data.
  await requireClientAccess(state.clientId, { entity: "portal_dashboard", action: "view" });

  const db = getDb();
  const now = new Date();
  const [upcoming, balances, me, openWorksheets, toRate] = await Promise.all([
    db
      .select({ id: appointments.id, startsAt: appointments.startsAt })
      .from(appointments)
      .where(
        and(
          eq(appointments.clientId, state.clientId),
          eq(appointments.status, "scheduled"),
          gt(appointments.endsAt, now)
        )
      )
      .orderBy(asc(appointments.startsAt))
      .limit(3),
    db.select().from(packages).where(eq(packages.clientId, state.clientId)),
    db
      .select({ emailRemindersEnabled: clients.emailRemindersEnabled })
      .from(clients)
      .where(eq(clients.id, state.clientId))
      .limit(1),
    countMyOpenWorksheets(state.clientId),
    // The latest attended session they haven't rated, while it can still be rated.
    db
      .select({ id: appointments.id, startsAt: appointments.startsAt, kind: appointments.kind })
      .from(appointments)
      .leftJoin(sessionRatings, eq(sessionRatings.appointmentId, appointments.id))
      .where(
        and(
          eq(appointments.clientId, state.clientId),
          eq(appointments.status, "completed"),
          gt(appointments.endsAt, new Date(now.getTime() - RATING_WINDOW_DAYS * 86_400_000)),
          isNull(sessionRatings.id)
        )
      )
      .orderBy(desc(appointments.startsAt))
      .limit(1),
  ]);

  const remaining = sessionsRemaining(balances, now);

  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "40px 24px 72px" }}>
      <h1 style={{ margin: "0 0 6px", fontSize: "clamp(24px,4.6vw,30px)", fontWeight: 800, color: "var(--navy)" }}>
        Welcome back{state.preferredName ? `, ${state.preferredName}` : ""}
      </h1>
      <p style={{ margin: "0 0 28px", fontSize: 15, color: "var(--navy-soft)" }}>
        Your sessions and messages live here. We never send personal details by email.
      </p>

      <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 }}>
        <div className="card" style={{ padding: 24 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 17, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="heart" size={19} stroke="var(--teal)" /> Sessions remaining
          </h2>
          <div style={{ fontSize: 34, fontWeight: 800, color: "var(--teal-deep)" }}>{remaining}</div>
          <p style={{ margin: "8px 0 0", fontSize: 13.5, color: "var(--navy-soft)", lineHeight: 1.5 }}>
            {remaining > 0 ? (
              <>
                <Link href="/portal/book" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
                  Book
                </Link>{" "}
                whenever you&apos;re ready.
              </>
            ) : (
              "Prepaid sessions and packages show here."
            )}
          </p>
        </div>

        <div className="card" style={{ padding: 24 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 17, color: "var(--navy)", display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="compass" size={19} stroke="var(--teal)" /> Your next appointments
          </h2>
          {upcoming.length === 0 ? (
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: "var(--ink)" }}>
              You have no upcoming appointments.{" "}
              <Link href="/portal/book" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
                Book a session
              </Link>{" "}
              — the first is your Initial Wellbeing Needs Review.
            </p>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
              {upcoming.map((a) => (
                <li key={a.id} style={{ fontSize: 14, color: "var(--navy)", fontWeight: 700 }}>
                  {formatAppointment(a.startsAt)}
                </li>
              ))}
            </ul>
          )}
          <Link href="/portal/appointments" style={{ display: "inline-block", marginTop: 12, fontSize: 13.5, fontWeight: 700, color: "var(--teal-deep)" }}>
            Join, cancel or reschedule →
          </Link>
        </div>
      </div>

      {openWorksheets > 0 && (
        <Link
          href="/portal/worksheets"
          className="card"
          style={{ marginTop: 18, padding: "18px 22px", display: "flex", gap: 12, alignItems: "center", textDecoration: "none" }}
        >
          <Icon name="book" size={20} stroke="var(--teal)" />
          <span style={{ fontSize: 15, color: "var(--navy)", fontWeight: 700, flex: 1 }}>
            Your practitioner has set {openWorksheets === 1 ? "a worksheet" : `${openWorksheets} worksheets`} for you
          </span>
          <span style={{ fontSize: 14, fontWeight: 700, color: "var(--teal-deep)" }}>Open →</span>
        </Link>
      )}

      {toRate[0] && (
        <Link
          href={`/portal/appointments/${toRate[0].id}/rate`}
          className="card"
          style={{ marginTop: 18, padding: "18px 22px", display: "flex", gap: 12, alignItems: "center", textDecoration: "none" }}
        >
          <Icon name="heart" size={20} stroke="var(--teal)" />
          <span style={{ fontSize: 15, color: "var(--navy)", fontWeight: 700, flex: 1 }}>
            How was your {kindLabel(toRate[0].kind).toLowerCase()} on {formatAppointment(toRate[0].startsAt)}?
          </span>
          <span style={{ fontSize: 14, fontWeight: 700, color: "var(--teal-deep)" }}>Rate it →</span>
        </Link>
      )}

      <div style={{ marginTop: 18 }}>
        <ReminderToggle enabled={me[0]?.emailRemindersEnabled ?? true} />
      </div>

      <NotCrisisNotice style={{ marginTop: 26 }} />
    </div>
  );
}
