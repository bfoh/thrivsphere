import "server-only";

import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients, packages, sessionRatings, users } from "@/db/schema";
import { sessionsRemaining } from "@/lib/allocation";
import { countMyOpenWorksheets } from "@/lib/queries/worksheets";
import { RATING_WINDOW_DAYS } from "@/lib/rating-rules";

/**
 * What a client's home shows, on the website and in the phone app.
 *
 * The caller has already checked, and logged, that this record is theirs.
 */
export async function getPortalHome(clientId: string, now: Date) {
  const db = getDb();
  const [upcoming, balances, [me], openWorksheets, [toRate]] = await Promise.all([
    db
      .select({
        id: appointments.id,
        startsAt: appointments.startsAt,
        endsAt: appointments.endsAt,
        kind: appointments.kind,
        provider: appointments.provider,
        meetingLinkEncrypted: appointments.meetingLinkEncrypted,
        practitioner: users.displayName,
      })
      .from(appointments)
      .leftJoin(users, eq(users.id, appointments.practitionerId))
      .where(and(eq(appointments.clientId, clientId), eq(appointments.status, "scheduled"), gt(appointments.endsAt, now)))
      .orderBy(asc(appointments.startsAt))
      .limit(3),
    db.select().from(packages).where(eq(packages.clientId, clientId)),
    db.select({ emailRemindersEnabled: clients.emailRemindersEnabled }).from(clients).where(eq(clients.id, clientId)).limit(1),
    countMyOpenWorksheets(clientId),
    // The latest attended session they haven't rated, while it can still be rated.
    db
      .select({ id: appointments.id, startsAt: appointments.startsAt, kind: appointments.kind })
      .from(appointments)
      .leftJoin(sessionRatings, eq(sessionRatings.appointmentId, appointments.id))
      .where(
        and(
          eq(appointments.clientId, clientId),
          eq(appointments.status, "completed"),
          gt(appointments.endsAt, new Date(now.getTime() - RATING_WINDOW_DAYS * 86_400_000)),
          isNull(sessionRatings.id)
        )
      )
      .orderBy(desc(appointments.startsAt))
      .limit(1),
  ]);
  return {
    upcoming,
    remaining: sessionsRemaining(balances, now),
    emailReminders: me?.emailRemindersEnabled ?? true,
    openWorksheets,
    toRate: toRate ?? null,
  };
}
