import { kindLabel } from "@/lib/allocation";
import { clock, dayHeading } from "@/lib/dashboard";
import { hasRoom } from "@/lib/meet/server";
import { appStaff, mobileRoute } from "@/lib/mobile/api";
import { getDiary } from "@/lib/queries/staff-diary";
import { formatAppointment } from "@/lib/slot-groups";
import { APPOINTMENT_STATUS, dated } from "@/lib/staff-words";

/** The team's appointments, as on /admin/appointments. `?mine=1` is only this person's. */
export const GET = mobileRoute(async (request) => {
  const actor = await appStaff("appointment:manage:any", { entity: "appointments", action: "view", detail: "viewed appointments in the phone app" });
  const now = new Date();
  const d = await getDiary(actor, { now, mine: new URL(request.url).searchParams.get("mine") === "1" });
  const line = (a: (typeof d.upcoming)[number]) => ({
    id: a.id,
    client: a.clientName,
    what: kindLabel(a.kind),
    withWhom: d.withWhom(a.practitionerId),
  });
  return {
    toMark: d.toClose.map((a) => ({ ...line(a), when: formatAppointment(a.startsAt) })),
    days: d.days.map((day) => ({
      label: dayHeading(day.date, now),
      items: day.items.map((a) => ({ ...line(a), from: clock(a.startsAt), to: clock(a.endsAt), room: hasRoom(a) })),
    })),
    past: d.closed.map((a) => ({ ...line(a), when: dated(a.startsAt), outcome: APPOINTMENT_STATUS[a.status]?.label ?? a.status.replace(/_/g, " "), counted: a.chargedToPackage })),
  };
});
