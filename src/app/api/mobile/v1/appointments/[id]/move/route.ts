import { rescheduleOwnAppointment } from "@/app/actions/appointments";
import { NOTICE_PERIOD } from "@/lib/allocation";
import { requireClientAccess } from "@/lib/guard";
import { appClient, idFrom, mobileRoute, notFound, sent, submit, type WithId } from "@/lib/mobile/api";
import { getAppointmentToMove } from "@/lib/queries/portal-appointments";
import { formatAppointment } from "@/lib/slot-groups";

/** The times an appointment could move to, as on its reschedule page. */
export const GET = mobileRoute<WithId>(async (_, context) => {
  const { clientId } = await appClient();
  const id = await idFrom(context, "appointment");
  const appt = await getAppointmentToMove(clientId, id);
  if (!appt) throw notFound("appointment");
  await requireClientAccess(clientId, { entity: "appointments", entityId: id, action: "view", detail: "phone app" });
  return {
    when: formatAppointment(appt.startsAt),
    closed: appt.movable
      ? null
      : appt.status === "scheduled"
        ? `Appointments can be moved up to ${NOTICE_PERIOD} beforehand. Message us if you need help.`
        : "This appointment is no longer booked.",
    groups: appt.groups,
  };
});

export const POST = mobileRoute<WithId>(async (request, context) => {
  await appClient();
  const { startsAt } = await sent(request);
  return submit(rescheduleOwnAppointment, { appointmentId: await idFrom(context, "appointment"), startsAt });
});
