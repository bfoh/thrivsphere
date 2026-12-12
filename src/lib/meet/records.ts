import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appointments, clients, meetingAttendance, meetingFeedback, meetingInvitations, meetingParticipants, meetings, users } from "@/db/schema";
import type { Db } from "./service";

/**
 * What happened in past meetings, for the Meetings page: who came, for how
 * long, and how the connection held up. Nothing that was said, written or
 * shared: none of that is kept.
 */

export type Attendee = { name: string; role: string; visits: { joinedAt: Date; leftAt: Date | null }[]; minutes: number };
export type MeetingRecord = {
  id: string;
  startsAt: Date;
  status: string;
  /** Null for a team call. */
  client: { id: string; name: string } | null;
  hostName: string;
  mine: boolean;
  people: Attendee[];
  minutes: number;
  quality: Quality | null;
  feedback: { rating: number; issues: string[]; comment: string | null }[];
};
export type Quality = { joinMs: number | null; loss: number | null; rttMs: number | null; reconnects: number };

/** Anyone still connected this long after joining has gone; LiveKit's "left" message never came. */
const LONGEST = 6 * 3_600_000;

export async function listRecords(db: Db, o: { userId: string; everyone: boolean; now: Date; limit?: number }): Promise<MeetingRecord[]> {
  const practitioner = alias(users, "practitioner");
  const teamHost = alias(users, "team_host");
  const startsAt = sql<Date>`coalesce(${appointments.startsAt}, ${meetings.startsAt})`.mapWith(meetings.createdAt);
  const rows = await db
    .select({
      id: meetings.id,
      startsAt,
      status: meetings.status,
      hostId: sql<string>`coalesce(${appointments.practitionerId}, ${meetings.hostId})`,
      hostName: sql<string | null>`coalesce(${practitioner.displayName}, ${teamHost.displayName})`,
      clientId: clients.id,
      clientName: clients.preferredName,
    })
    .from(meetings)
    .leftJoin(appointments, eq(appointments.id, meetings.appointmentId))
    .leftJoin(clients, eq(clients.id, appointments.clientId))
    .leftJoin(practitioner, eq(practitioner.id, appointments.practitionerId))
    .leftJoin(teamHost, eq(teamHost.id, meetings.hostId))
    .where(and(isNotNull(meetings.startedAt), o.everyone ? undefined : or(eq(appointments.practitionerId, o.userId), eq(meetings.hostId, o.userId))))
    .orderBy(desc(meetings.startedAt))
    .limit(o.limit ?? 30);
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const [visits, feedback] = await Promise.all([
    db
      .select({
        meetingId: meetingAttendance.meetingId,
        participantId: meetingAttendance.participantId,
        joinedAt: meetingAttendance.joinedAt,
        leftAt: meetingAttendance.leftAt,
        joinMs: meetingAttendance.joinMs,
        loss: meetingAttendance.packetLoss,
        rttMs: meetingAttendance.rttMs,
        reconnects: meetingAttendance.reconnects,
        role: meetingParticipants.role,
        userName: users.displayName,
        clientName: clients.preferredName,
        guestName: meetingInvitations.label,
      })
      .from(meetingAttendance)
      .innerJoin(meetingParticipants, eq(meetingParticipants.id, meetingAttendance.participantId))
      .leftJoin(users, eq(users.id, meetingParticipants.userId))
      .leftJoin(clients, eq(clients.userId, meetingParticipants.userId))
      .leftJoin(meetingInvitations, eq(meetingInvitations.id, meetingParticipants.invitationId))
      .where(inArray(meetingAttendance.meetingId, ids))
      .orderBy(asc(meetingAttendance.joinedAt)),
    db
      .select({ meetingId: meetingFeedback.meetingId, rating: meetingFeedback.rating, issues: meetingFeedback.issues, comment: meetingFeedback.comment })
      .from(meetingFeedback)
      .where(inArray(meetingFeedback.meetingId, ids)),
  ]);

  return rows.map((r) => {
    const here = visits.filter((v) => v.meetingId === r.id);
    const people = new Map<string, Attendee>();
    for (const v of here) {
      const person = people.get(v.participantId) ?? { name: v.clientName ?? v.userName ?? v.guestName ?? "Someone", role: v.role, visits: [], minutes: 0 };
      const end = Math.min((v.leftAt ?? o.now).getTime(), v.joinedAt.getTime() + LONGEST);
      person.visits.push({ joinedAt: v.joinedAt, leftAt: v.leftAt });
      person.minutes += Math.max(0, end - v.joinedAt.getTime()) / 60_000;
      people.set(v.participantId, person);
    }
    const ends = here.map((v) => Math.min((v.leftAt ?? o.now).getTime(), v.joinedAt.getTime() + LONGEST));
    const average = (ns: (number | null)[]) => {
      const known = ns.filter((n): n is number => n !== null);
      return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
    };
    return {
      id: r.id,
      startsAt: r.startsAt,
      status: r.status,
      client: r.clientId ? { id: r.clientId, name: r.clientName ?? "Client" } : null,
      hostName: r.hostName ?? "a former colleague",
      mine: r.hostId === o.userId,
      people: [...people.values()],
      minutes: here.length ? (Math.max(...ends) - here[0].joinedAt.getTime()) / 60_000 : 0,
      quality: here.length
        ? { joinMs: average(here.map((v) => v.joinMs)), loss: average(here.map((v) => v.loss)), rttMs: average(here.map((v) => v.rttMs)), reconnects: here.reduce((n, v) => n + (v.reconnects ?? 0), 0) }
        : null,
      feedback: feedback.filter((f) => f.meetingId === r.id).map(({ rating, issues, comment }) => ({ rating, issues, comment })),
    };
  });
}

/** Team calls this person has set up that haven't finished. */
export async function openTeamCalls(db: Db, userId: string, now: Date): Promise<{ publicId: string; startsAt: Date; endsAt: Date }[]> {
  const rows = await db
    .select({ publicId: meetings.publicId, startsAt: meetings.startsAt, endsAt: meetings.endsAt })
    .from(meetings)
    .where(and(eq(meetings.hostId, userId), isNull(meetings.appointmentId), isNull(meetings.endedAt), gt(meetings.endsAt, now)))
    .orderBy(asc(meetings.startsAt))
    .limit(20);
  return rows.map((r) => ({ publicId: r.publicId, startsAt: r.startsAt!, endsAt: r.endsAt! }));
}

/** How a call's connection was, in words. `loss` is a percentage: above 3% or a delay above 300 ms is when people start to notice. */
export function qualityWords(q: Quality | null): { label: string; tone: "ok" | "warn" | "danger" | "neutral" } {
  if (!q || (q.loss === null && q.rttMs === null)) return { label: "Not measured", tone: "neutral" };
  const loss = q.loss ?? 0;
  const delay = q.rttMs ?? 0;
  if (loss > 8 || delay > 600 || q.reconnects > 3) return { label: "Poor", tone: "danger" };
  if (loss > 3 || delay > 300 || q.reconnects > 0) return { label: "Some problems", tone: "warn" };
  return { label: "Good", tone: "ok" };
}
