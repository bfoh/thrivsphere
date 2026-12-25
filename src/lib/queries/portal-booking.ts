import "server-only";

import { brand } from "@/data/site";
import { INTRO_CHAT, INTRO_MINUTES, NOTICE_PERIOD, REVIEW_PLAN_SLUG, SESSION_MINUTES, bookingRoute, sessionsRemaining } from "@/lib/allocation";
import { bookingRequiresPayment, canBookIntroChat, getClientCredits, getSessionGate, nextBookingKind } from "@/lib/booking-engine";
import { penceLabel } from "@/lib/discounts";
import { getBookablePractitioners, getPooledSlots } from "@/lib/queries/availability";
import { getActivePlans, getInitialConsultationPrice } from "@/lib/queries/catalogue";
import { getOffer } from "@/lib/queries/discounts";
import { getEmergencyContact } from "@/lib/queries/emergency-contact";
import { groupSlotsByDay } from "@/lib/slot-groups";

const CONSULTATION = "Initial Wellbeing Consultation";

/**
 * What booking looks like for this client right now, on the website and in the
 * phone app: which kind of booking is next, what it costs them, the times, and
 * anything that has to happen first. The actions check all of it again.
 */
export async function getPortalBooking(clientId: string, wantsChat: boolean, now = new Date()) {
  const [slots, owned, booking, bookable, price, gate, emergency, introOpen] = await Promise.all([
    getPooledSlots({ clientId, now }),
    getClientCredits(clientId),
    nextBookingKind(clientId),
    getBookablePractitioners(),
    getInitialConsultationPrice(),
    getSessionGate(clientId),
    getEmergencyContact(clientId),
    canBookIntroChat(clientId),
  ]);
  // The free chat, when they asked for it and may still have it.
  const introChat = introOpen && wantsChat;

  // Only credit that can pay for this booking: review credit is for the review.
  const remaining = sessionsRemaining(owned, now, booking);
  const route = bookingRoute(booking, remaining);
  const firstBooking = booking === "review";
  // Their own price for the consultation: lower with a concession.
  const offer = route === "checkout" ? await getOffer({ clientId, planSlug: REVIEW_PLAN_SLUG, listPence: price.pence, now }) : null;
  const priceText = offer?.discount
    ? `${offer.pricePence === 0 ? "with nothing to pay" : penceLabel(offer.pricePence)} (${offer.discount.label}; usually ${price.label})`
    : price.label;

  return {
    introChat,
    introOpen,
    firstBooking,
    title: introChat ? `Book your ${INTRO_CHAT.toLowerCase()}` : firstBooking ? `Book your ${CONSULTATION}` : "Book a session",
    about: introChat
      ? `A free ${INTRO_MINUTES}-minute online chat to connect with a practitioner, ask questions and learn more about our services before committing to a paid session.`
      : firstBooking
        ? `A ${SESSION_MINUTES}-minute online consultation, ${priceText}. Your practitioner carries out your Wellbeing Needs Review with you in it, so there is nothing to complete beforehand.`
        : `Sessions are ${SESSION_MINUTES} minutes, online.`,
    note: introChat
      ? null
      : route === "checkout"
        ? `Choose a practitioner and a time, then ${offer?.pricePence === 0 ? "confirm" : "pay securely"}. To cancel or move free of charge, please give at least ${NOTICE_PERIOD}' notice.`
        : remaining > 0
          ? `You have ${remaining} prepaid session${remaining === 1 ? "" : "s"}; booking uses one.`
          : brand.availabilityLine,
    // Ongoing sessions open only after the practitioner records Suitable.
    sessionsClosed: !firstBooking && !gate.open ? gate.message : null,
    // Emergency Contact / Next of Kin is asked once, before booking (IT handover
    // §15.2–15.4). "Unable" or "prefer not" is an answer, so nobody is blocked.
    askEmergencyContact: !emergency?.status,
    emergency,
    mustPayFirst: route === "credit" && !firstBooking && bookingRequiresPayment() && remaining === 0,
    groups: groupSlotsByDay(slots),
    // Clients see practitioners by name only; one without a name is still
    // offered through "first available".
    practitioners: bookable.filter((p) => p.displayName).map((p) => ({ id: p.id, name: p.displayName! })),
    intro: introChat ? { name: INTRO_CHAT, minutes: INTRO_MINUTES } : null,
    checkout:
      !introChat && offer
        ? {
            name: CONSULTATION,
            planSlug: REVIEW_PLAN_SLUG,
            listPence: offer.listPence,
            pricePence: offer.pricePence,
            discountLabel: offer.discount?.label ?? null,
            minutes: SESSION_MINUTES,
          }
        : null,
  };
}

/** What this client can buy, each at their own price, with a code if they entered one. */
export async function getPortalPlans(clientId: string, code: string) {
  // The initial consultation is paid for as it is booked (IT handover §19),
  // so it is not sold on its own here; everything else pays for ongoing
  // sessions, which open only after the practitioner records Suitable.
  const [all, gate] = await Promise.all([getActivePlans(), getSessionGate(clientId)]);
  const plans = gate.open ? all.filter((p) => p.slug !== REVIEW_PLAN_SLUG) : [];

  // Each client's own price: with their concession, or a code they entered,
  // whichever is lower. Checked again, from scratch, when they press Buy.
  const offers = await Promise.all(plans.map((p) => getOffer({ clientId, planSlug: p.slug, listPence: p.amountPence, code: code || null })));
  const noted = offers.find((o) => o.codeNote);
  const codeMessage = !code
    ? null
    : offers.some((o) => !o.codeError && o.discount?.kind === "code")
      ? { ok: true, text: `Code ${code} applied. The prices below include it.` }
      : noted
        ? { ok: true, text: noted.codeNote! }
        : { ok: false, text: offers[0]?.codeError ?? "That code isn't recognised. Please check it and try again." };
  return { closed: gate.open ? null : gate.message, plans: plans.map((p, i) => ({ ...p, offer: offers[i] })), codeMessage };
}
