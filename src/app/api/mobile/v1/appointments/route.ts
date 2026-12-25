import { NOTICE_PERIOD, kindLabel } from "@/lib/allocation";
import { REVIEW_WORD, cancelWarning, freeUntil, packageWords, pastWords, remainingWords } from "@/lib/appointment-words";
import { requireClientAccess } from "@/lib/guard";
import { appClient, mobileRoute, placeOf } from "@/lib/mobile/api";
import { getPortalAppointments } from "@/lib/queries/portal-appointments";
import { formatAppointment } from "@/lib/slot-groups";

/** The client's appointments, as on /portal/appointments. */
export const GET = mobileRoute(async () => {
  const { clientId } = await appClient();
  await requireClientAccess(clientId, { entity: "appointments", action: "view", detail: "phone app" });

  const now = new Date();
  const a = await getPortalAppointments(clientId, now);
  return {
    upcoming: a.upcoming.map((u) => ({
      id: u.id,
      when: formatAppointment(u.startsAt),
      what: kindLabel(u.kind),
      withWhom: u.practitioner,
      place: placeOf(u.link),
      movable: u.movable,
      started: u.started,
      change: u.movable ? freeUntil(u) : u.started ? null : `Less than ${NOTICE_PERIOD} away. Message us to change it.`,
      cancelling: u.started ? null : cancelWarning(u.startsAt, !!u.packageId, u.kind, now),
    })),
    past: a.past.map((p) => ({
      id: p.id,
      when: formatAppointment(p.startsAt),
      what: pastWords(p),
      rateable: p.rateable,
      rating: p.rating && { stars: p.rating.stars, note: REVIEW_WORD[p.rating.status as keyof typeof REVIEW_WORD] ?? null },
    })),
    remaining: remainingWords(a.remaining),
    packages: a.packages.map((p) => ({ id: p.id, words: packageWords(p) })),
  };
});
