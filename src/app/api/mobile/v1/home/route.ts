import { kindLabel } from "@/lib/allocation";
import { requireClientAccess } from "@/lib/guard";
import { joinHref } from "@/lib/meet/server";
import { appClient, mobileRoute, placeOf } from "@/lib/mobile/api";
import { getPortalHome } from "@/lib/queries/portal-home";
import { formatAppointment } from "@/lib/slot-groups";

/** The client's home, as on /portal. */
export const GET = mobileRoute(async () => {
  const { clientId, preferredName } = await appClient();
  await requireClientAccess(clientId, { entity: "portal_dashboard", action: "view", detail: "phone app" });

  const now = new Date();
  const home = await getPortalHome(clientId, now);
  return {
    now: now.toISOString(),
    name: preferredName,
    remaining: home.remaining,
    openWorksheets: home.openWorksheets,
    toRate: home.toRate && { id: home.toRate.id, what: kindLabel(home.toRate.kind), when: formatAppointment(home.toRate.startsAt) },
    upcoming: await Promise.all(
      home.upcoming.map(async (a) => ({
        id: a.id,
        startsAt: a.startsAt.toISOString(),
        endsAt: a.endsAt.toISOString(),
        when: formatAppointment(a.startsAt),
        what: kindLabel(a.kind),
        withWhom: a.practitioner,
        place: placeOf(await joinHref(a)),
      }))
    ),
  };
});
