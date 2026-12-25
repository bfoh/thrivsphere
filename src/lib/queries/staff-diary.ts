import "server-only";

import { and, desc, eq, gte, lt, ne, or, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients } from "@/db/schema";
import type { Actor } from "@/lib/authz";
import { ukDate, ukWeek } from "@/lib/dashboard";
import { getActiveStaff } from "@/lib/queries/availability";

/**
 * The team's appointments, for /admin/appointments and the phone app.
 * The caller's own guard has already checked and logged the access.
 */
export async function getDiary(actor: Actor, o: { now: Date; mine?: boolean; weekOffset?: number }) {
  const db = getDb();
  const { now } = o;
  const week = ukWeek(now, o.weekOffset ?? 0);
  const base = {
    id: appointments.id,
    startsAt: appointments.startsAt,
    endsAt: appointments.endsAt,
    status: appointments.status,
    kind: appointments.kind,
    provider: appointments.provider,
    meetingLinkEncrypted: appointments.meetingLinkEncrypted,
    chargedToPackage: appointments.chargedToPackage,
    practitionerId: appointments.practitionerId,
    clientId: clients.id,
    clientName: clients.preferredName,
  };
  const pick = (where: SQL | undefined) =>
    db
      .select(base)
      .from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId))
      .where(o.mine ? and(eq(appointments.practitionerId, actor.userId), where) : where);
  // A time still being paid for is neither booked nor closed.
  const paidFor = ne(appointments.status, "pending_payment");

  const [staff, upcoming, past, inWeek] = await Promise.all([
    getActiveStaff(),
    pick(and(eq(appointments.status, "scheduled"), gte(appointments.startsAt, now))).orderBy(appointments.startsAt).limit(100),
    pick(and(paidFor, or(ne(appointments.status, "scheduled"), lt(appointments.startsAt, now)))).orderBy(desc(appointments.startsAt)).limit(100),
    o.weekOffset === undefined
      ? Promise.resolve([])
      : pick(and(gte(appointments.startsAt, week.from), lt(appointments.startsAt, week.to), paidFor)).orderBy(appointments.startsAt),
  ]);

  // Upcoming, grouped by UK calendar day.
  const days: { date: string; items: typeof upcoming }[] = [];
  for (const a of upcoming) {
    const date = ukDate(a.startsAt);
    const last = days.at(-1);
    if (last?.date === date) last.items.push(a);
    else days.push({ date, items: [a] });
  }

  const nameOf = new Map(staff.map((s) => [s.id, s.name]));
  return {
    staff,
    withWhom: (id: string) => (id === actor.userId ? "you" : (nameOf.get(id) ?? "a former colleague")),
    upcoming,
    days,
    week,
    inWeek,
    // Started but never marked: these get the buttons, the rest are history.
    toClose: past.filter((a) => a.status === "scheduled").reverse(),
    closed: past.filter((a) => a.status !== "scheduled"),
  };
}
