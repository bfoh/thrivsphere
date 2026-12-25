import { bookAppointment, bookIntroChat } from "@/app/actions/booking";
import { startBookingCheckout } from "@/app/actions/payments";
import { INTRO_MINUTES, NOTICE_PERIOD } from "@/lib/allocation";
import { HEARD_VIA } from "@/lib/attribution";
import { Problem, appClient, mobileRoute, sent, submit } from "@/lib/mobile/api";
import { getPortalBooking } from "@/lib/queries/portal-booking";

/** Choosing a time, as on /portal/book. `?chat=1` asks for the free introductory chat. */
export const GET = mobileRoute(async (request) => {
  const { clientId } = await appClient();
  const b = await getPortalBooking(clientId, new URL(request.url).searchParams.get("chat") === "1");
  return {
    title: b.title,
    about: b.about,
    note: b.note,
    // One thing to do first, in the order the website asks for them.
    first: b.sessionsClosed ? { why: "closed", words: b.sessionsClosed } : b.askEmergencyContact ? { why: "contact" } : b.mustPayFirst ? { why: "pay" } : null,
    offerChat: b.introOpen && !b.introChat && b.firstBooking ? { minutes: INTRO_MINUTES } : null,
    groups: b.groups,
    practitioners: b.practitioners,
    intro: b.intro,
    checkout: b.checkout && { ...b.checkout, noticePeriod: NOTICE_PERIOD, heardVia: HEARD_VIA },
  };
});

const ACTIONS = { session: bookAppointment, chat: bookIntroChat, consultation: startBookingCheckout } as const;

export const POST = mobileRoute(async (request) => {
  await appClient();
  const { what, ...values } = await sent(request);
  if (typeof what !== "string" || !Object.hasOwn(ACTIONS, what)) throw new Problem(400, "invalid", "Something went wrong. Please try again.");
  const done = await submit(ACTIONS[what as keyof typeof ACTIONS], values);
  return done.status === "go" && "to" in done ? { status: "pay", url: done.to } : done;
});
