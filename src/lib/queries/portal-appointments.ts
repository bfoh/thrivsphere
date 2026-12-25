import "server-only";

import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, orders, packages, sessionRatings, users } from "@/db/schema";
import { canReschedule, sessionsRemaining } from "@/lib/allocation";
import { joinHref } from "@/lib/meet/server";
import { getPooledSlots } from "@/lib/queries/availability";
import { canRate } from "@/lib/rating-rules";
import { groupSlotsByDay } from "@/lib/slot-groups";

/**
 * A client's own appointments and what they have left, for the website and the
 * phone app. The caller has already checked, and logged, that they are theirs.
 */
export async function getPortalAppointments(clientId: string, now: Date) {
  const db = getDb();
  const [rows, ownedRows, ratingRows] = await Promise.all([
    db
      .select({
        id: appointments.id,
        startsAt: appointments.startsAt,
        endsAt: appointments.endsAt,
        status: appointments.status,
        attendedAt: appointments.attendedAt,
        kind: appointments.kind,
        cancellationReason: appointments.cancellationReason,
        packageId: appointments.packageId,
        provider: appointments.provider,
        meetingLinkEncrypted: appointments.meetingLinkEncrypted,
        practitioner: users.displayName,
      })
      .from(appointments)
      .leftJoin(users, eq(users.id, appointments.practitionerId))
      // A time still being paid for is not an appointment yet.
      .where(and(eq(appointments.clientId, clientId), ne(appointments.status, "pending_payment"))),
    db
      .select({ pkg: packages, complimentary: orders.complimentary })
      .from(packages)
      .leftJoin(orders, eq(orders.id, packages.orderId))
      .where(eq(packages.clientId, clientId)),
    db
      .select({ appointmentId: sessionRatings.appointmentId, stars: sessionRatings.stars, status: sessionRatings.status })
      .from(sessionRatings)
      .where(eq(sessionRatings.clientId, clientId)),
  ]);
  const ratings = new Map(ratingRows.map((r) => [r.appointmentId, r]));
  const owned = ownedRows.map((r) => ({ ...r.pkg, complimentary: r.complimentary === true }));
  const booked = rows
    .filter((a) => a.status === "scheduled" && a.endsAt > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

  return {
    upcoming: await Promise.all(
      booked.map(async (a) => ({
        ...a,
        link: await joinHref(a),
        movable: canReschedule({ startsAt: a.startsAt, status: a.status, kind: a.kind, now }),
        started: a.startsAt <= now,
      }))
    ),
    past: rows
      .filter((a) => !booked.includes(a))
      .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())
      .map((a) => ({ ...a, rating: ratings.get(a.id) ?? null, rateable: canRate(a, now).ok })),
    remaining: sessionsRemaining(owned, now),
    packages: owned.filter((p) => (p.sessionsTotal > 1 || p.complimentary) && p.status === "active"),
  };
}

/** One of the client's own appointments and the times it could move to. Null for anyone else's. */
export async function getAppointmentToMove(clientId: string, id: string) {
  const [appt] = await getDb()
    .select({ id: appointments.id, startsAt: appointments.startsAt, status: appointments.status, kind: appointments.kind })
    .from(appointments)
    .where(and(eq(appointments.id, id), eq(appointments.clientId, clientId)))
    .limit(1);
  if (!appt) return null;
  const movable = canReschedule({ startsAt: appt.startsAt, status: appt.status, kind: appt.kind });
  return { ...appt, movable, groups: movable ? groupSlotsByDay(await getPooledSlots({ clientId, excludeAppointmentId: id })) : [] };
}
