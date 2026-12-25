import { kindLabel } from "@/lib/allocation";
import { clock, longDate, sessionPhase } from "@/lib/dashboard";
import { requireCapability } from "@/lib/guard";
import { appActor, mobileRoute, placeOf } from "@/lib/mobile/api";
import { getToday } from "@/lib/queries/dashboard";
import { listConversations } from "@/lib/queries/staff-messages";

/** Today's sessions and what is waiting, as on /admin. */
export const GET = mobileRoute(async () => {
  await appActor();
  const actor = await requireCapability("client:read:any", { entity: "admin_dashboard", action: "view", detail: "opened today in the phone app" });
  const now = new Date();
  const [{ sessions, next, attention }, conversations] = await Promise.all([getToday(actor, now), listConversations()]);
  return {
    now: now.toISOString(),
    date: longDate(now),
    sessions: sessions.map((s) => ({
      id: s.id,
      from: clock(s.startsAt),
      to: clock(s.endsAt),
      phase: sessionPhase(s, now),
      missed: s.status === "no_show",
      what: kindLabel(s.kind),
      client: s.clientName,
      clientId: s.clientId,
      mine: s.mine,
      withWhom: s.withWhom,
      place: placeOf(s.joinUrl),
      hasRoom: s.hasLink,
    })),
    next: next && { date: longDate(next.startsAt), from: clock(next.startsAt), client: next.clientName, withWhom: next.withWhom },
    waiting: { enquiries: attention.newEnquiries, toClose: attention.toClose, messages: conversations.filter((c) => c.waiting).length },
  };
});
