import {
  addAvailabilityException,
  addAvailabilityRule,
  removeAvailabilityException,
  removeAvailabilityRule,
  setDefaultRoom,
} from "@/app/actions/booking";
import { DAY_NAMES, WEEK_ORDER, shortDate } from "@/lib/availability-view";
import { clock, dayHeading } from "@/lib/dashboard";
import { PROVIDER_CHOICES, providerLabel } from "@/lib/meet/rules";
import { hasRoom, thrivMeetConfigured } from "@/lib/meet/server";
import { appActor, mobileRoute, oneOf, sent, submit } from "@/lib/mobile/api";
import { getStaffAvailability } from "@/lib/queries/staff-availability";

const hm = (t: string | null) => t?.slice(0, 5) ?? "";

/** Hours, extra hours and time off, as on /admin/availability. `?who=` is a colleague, for those who may. */
export const GET = mobileRoute(async (request) => {
  await appActor();
  const now = new Date();
  const a = await getStaffAvailability(new URL(request.url).searchParams.get("who") ?? undefined, now);
  const entry = (e: (typeof a.blocked)[number]) => ({ id: e.id, when: `${shortDate(e.date)}, ${e.startTime ? `${hm(e.startTime)} to ${hm(e.endTime)}` : "all day"}`, reason: e.reason });
  return {
    who: a.ownerId,
    whose: a.whose,
    staff: a.staff.map((s) => ({ id: s.id, name: s.id === a.actor.userId ? "You" : s.name })),
    week: WEEK_ORDER.map((n) => ({
      day: n,
      name: DAY_NAMES[n],
      hours: a.rules
        .filter((r) => r.dayOfWeek === n)
        .sort((x, y) => x.startTime.localeCompare(y.startTime))
        .map((r) => ({ id: r.id, words: `${hm(r.startTime)} to ${hm(r.endTime)}` })),
    })),
    extra: a.extraHours.map(entry),
    blocked: a.blocked.map(entry),
    free: a.slotDays.map((d) => ({ label: dayHeading(d.date, now), times: d.times.map(clock) })),
    room: {
      words: hasRoom(a.room) ? providerLabel(a.room.provider) : null,
      provider: a.room.provider,
      saved: !!a.room.meetingLinkEncrypted,
      choices: PROVIDER_CHOICES.filter((c) => c.value !== "thrivmeet" || thrivMeetConfigured()),
    },
  };
});

const DO = {
  add: addAvailabilityRule,
  remove: removeAvailabilityRule,
  open: addAvailabilityException,
  block: addAvailabilityException,
  clear: removeAvailabilityException,
  room: setDefaultRoom,
};

export const POST = mobileRoute(async (request) => {
  await appActor();
  const { what, ...values } = await sent(request);
  return submit(oneOf(DO, what), { ...values, kind: what === "open" ? "open" : "" });
});
