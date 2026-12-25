import { eq } from "drizzle-orm";
import { reassignAppointment, returnSession, setAppointmentStatus, setMeetingRoom } from "@/app/actions/booking";
import { getDb } from "@/db";
import { appointments, clients } from "@/db/schema";
import { kindLabel } from "@/lib/allocation";
import { PROVIDER_CHOICES, providerLabel } from "@/lib/meet/rules";
import { hasRoom, thrivMeetConfigured } from "@/lib/meet/server";
import { appActor, appStaff, idFrom, mobileRoute, notFound, oneOf, sent, submit, type WithId } from "@/lib/mobile/api";
import { getActiveStaff } from "@/lib/queries/availability";
import { formatAppointment } from "@/lib/slot-groups";
import { APPOINTMENT_STATUS } from "@/lib/staff-words";

/** One appointment and what can be done with it, as under "Manage" on the website. */
export const GET = mobileRoute<WithId>(async (_, context) => {
  const id = await idFrom(context, "appointment");
  const actor = await appStaff("appointment:manage:any", { entity: "appointments", entityId: id, action: "view", detail: "opened an appointment in the phone app" });
  const [[row], staff] = await Promise.all([
    getDb()
      .select({ a: appointments, clientName: clients.preferredName })
      .from(appointments)
      .leftJoin(clients, eq(clients.id, appointments.clientId))
      .where(eq(appointments.id, id))
      .limit(1),
    getActiveStaff(),
  ]);
  // A time still being paid for is not an appointment yet.
  if (!row || row.a.status === "pending_payment") throw notFound("appointment");
  const { a } = row;
  const now = new Date();
  const booked = a.status === "scheduled";
  return {
    when: formatAppointment(a.startsAt),
    what: kindLabel(a.kind),
    client: row.clientName,
    clientId: a.clientId,
    practitionerId: a.practitionerId,
    withWhom: a.practitionerId === actor.userId ? "you" : (staff.find((s) => s.id === a.practitionerId)?.name ?? "a former colleague"),
    outcome: booked ? null : (APPOINTMENT_STATUS[a.status]?.label ?? a.status.replace(/_/g, " ")),
    counted: a.chargedToPackage,
    booked,
    started: a.startsAt <= now,
    ended: a.endsAt <= now,
    staff: staff.map((s) => ({ id: s.id, name: s.name })),
    // The link itself is never sent: whoever holds the session joins from Today.
    room: { words: hasRoom(a) ? providerLabel(a.provider) : null, provider: a.provider, saved: !!a.meetingLinkEncrypted, choices: roomChoices() },
  };
});

const roomChoices = () => PROVIDER_CHOICES.filter((c) => c.value !== "thrivmeet" || thrivMeetConfigured());

const DO = { status: setAppointmentStatus, uncount: returnSession, reassign: reassignAppointment, room: setMeetingRoom };

export const POST = mobileRoute<WithId>(async (request, context) => {
  await appActor();
  const { what, ...values } = await sent(request);
  return submit(oneOf(DO, what), { ...values, appointmentId: await idFrom(context, "appointment") });
});
