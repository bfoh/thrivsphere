import type { Metadata } from "next";
import Link from "next/link";
import { requirePortalClient } from "@/lib/portal-guard";
import { getBookablePractitioners, getPooledSlots } from "@/lib/queries/availability";
import { INTRO_CHAT, INTRO_MINUTES, NOTICE_PERIOD, REVIEW_PLAN_SLUG, SESSION_MINUTES, bookingRoute, sessionsRemaining } from "@/lib/allocation";
import { bookingRequiresPayment, canBookIntroChat, getClientCredits, getSessionGate, nextBookingKind } from "@/lib/booking-engine";
import { getInitialConsultationPrice } from "@/lib/queries/catalogue";
import { getOffer } from "@/lib/queries/discounts";
import { penceLabel } from "@/lib/discounts";
import { groupSlotsByDay } from "@/lib/slot-groups";
import { SlotPicker } from "@/components/portal/SlotPicker";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";
import { brand } from "@/data/site";
import { getEmergencyContact } from "@/lib/queries/emergency-contact";
import { EmergencyContactForm } from "@/components/portal/EmergencyContactForm";

export const metadata: Metadata = { title: "Book a session", robots: { index: false, follow: false } };

const CONSULTATION = "Initial Wellbeing Consultation";

/**
 * Choosing a time.
 *
 * The first appointment is the initial consultation, paid for at Stripe as it
 * is booked (IT handover §19, Route A); a client who already holds credit for
 * it books from that. Later sessions are booked from credit. Either way the
 * client can choose a practitioner or take the first available.
 *
 * `?with=` preselects a practitioner: the booking link staff send after a
 * callback (§19, Route B) uses it.
 *
 * Before their first paid consultation a client may instead book the free
 * 20-minute introductory chat, once (`?chat=1`).
 */
export default async function BookPage({ searchParams }: { searchParams: Promise<{ with?: string; chat?: string }> }) {
  // Registration, including the 18+ gate and consent, must be finished first.
  const { clientId } = await requirePortalClient();
  const { with: withId, chat } = await searchParams;

  const now = new Date();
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
  const introChat = introOpen && chat === "1";

  // Only credit that can pay for this booking: review credit is for the review.
  const remaining = sessionsRemaining(owned, now, booking);
  const route = bookingRoute(booking, remaining);
  const firstBooking = booking === "review";
  // Ongoing sessions open only after the practitioner records Suitable.
  const sessionsClosed = !firstBooking && !gate.open ? gate.message : null;
  // Their own price for the consultation: lower with a concession.
  const offer =
    route === "checkout" ? await getOffer({ clientId, planSlug: REVIEW_PLAN_SLUG, listPence: price.pence, now }) : null;
  const priceText = offer?.discount
    ? `${offer.pricePence === 0 ? "with nothing to pay" : penceLabel(offer.pricePence)} (${offer.discount.label}; usually ${price.label})`
    : price.label;
  const mustPayFirst = route === "credit" && !firstBooking && bookingRequiresPayment() && remaining === 0;
  // Emergency Contact / Next of Kin is asked once, before booking (IT handover
  // §15.2–15.4). "Unable" or "prefer not" is an answer, so nobody is blocked.
  const askEmergencyContact = !emergency?.status;
  // Clients see practitioners by name only; one without a name is still
  // offered through "first available".
  const practitioners = bookable.filter((p) => p.displayName).map((p) => ({ id: p.id, name: p.displayName! }));
  const groups = groupSlotsByDay(slots);

  return (
    <div style={{ maxWidth: 760, margin: "0 auto", padding: "40px 24px 72px" }}>
      <h1 style={{ margin: "0 0 8px", fontSize: "clamp(24px,4.6vw,30px)", fontWeight: 800, color: "var(--navy)" }}>
        {introChat ? `Book your ${INTRO_CHAT.toLowerCase()}` : firstBooking ? `Book your ${CONSULTATION}` : "Book a session"}
      </h1>
      <p style={{ margin: "0 0 10px", fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>
        {introChat
          ? `A free ${INTRO_MINUTES}-minute online chat to connect with a practitioner, ask questions and learn more about our services before committing to a paid session. `
          : firstBooking
            ? `A ${SESSION_MINUTES}-minute online consultation, ${priceText}. Your practitioner carries out your Wellbeing Needs Review with you in it, so there is nothing to complete beforehand. `
            : `Sessions are ${SESSION_MINUTES} minutes, online. `}
        Times are shown in UK time. You join from your account, under Appointments, or from the button in
        your emails, which asks you to sign in first.
      </p>
      {introChat ? (
        <p style={{ margin: "0 0 26px", fontSize: 14, lineHeight: 1.6, color: "var(--navy-soft)" }}>
          Ready to begin?{" "}
          <Link href="/portal/book" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
            Book your {CONSULTATION} instead
          </Link>
          .
        </p>
      ) : (
        firstBooking &&
        introOpen && (
          <div className="card" style={{ margin: "0 0 22px", padding: "16px 20px", display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
            <span style={{ fontSize: 14.5, lineHeight: 1.55, color: "var(--ink)", flex: "1 1 320px" }}>
              <strong style={{ color: "var(--navy)" }}>Not sure yet?</strong> Book a free {INTRO_MINUTES}-minute introductory
              chat to meet a practitioner and ask questions first.
            </span>
            <Link href="/portal/book?chat=1" className="pill pill-teal" style={{ padding: "10px 20px", fontSize: 14 }}>
              Book a free chat
            </Link>
          </div>
        )
      )}
      {!introChat && (
      <p style={{ margin: "0 0 26px", fontSize: 14, lineHeight: 1.6, color: "var(--navy-soft)" }}>
        {route === "checkout"
          ? `Choose a practitioner and a time, then ${offer?.pricePence === 0 ? "confirm" : "pay securely"}. To cancel or move free of charge, please give at least ${NOTICE_PERIOD}' notice.`
          : remaining > 0
            ? `You have ${remaining} prepaid session${remaining === 1 ? "" : "s"}; booking uses one.`
            : brand.availabilityLine}
      </p>
      )}

      {sessionsClosed ? (
        <div className="card" style={{ padding: 32 }}>
          <h2 style={{ margin: "0 0 8px", fontSize: 19, color: "var(--navy)" }}>Next steps</h2>
          <p style={{ margin: "0 0 18px", fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>{sessionsClosed}</p>
          <Link href="/portal/messages" className="pill pill-teal" style={{ padding: "12px 24px", fontSize: 14.5 }}>
            Message us
          </Link>
        </div>
      ) : askEmergencyContact ? (
        <div className="card" style={{ padding: 32 }}>
          <p style={{ margin: "0 0 18px", fontSize: 13, fontWeight: 700, color: "var(--teal-deep)", letterSpacing: 0.3 }}>
            Before you choose a time
          </p>
          <EmergencyContactForm
            from="book"
            values={{
              status: null,
              name: emergency?.name ?? null,
              relationship: emergency?.relationship ?? null,
              phone: emergency?.phone ?? null,
              alt: null,
              country: null,
              timeZone: null,
              method: null,
              methodOther: null,
              informed: null,
            }}
          />
        </div>
      ) : mustPayFirst ? (
        <div className="card" style={{ padding: 32 }}>
          <h2 style={{ margin: "0 0 8px", fontSize: 19, color: "var(--navy)" }}>Buy a session to book</h2>
          <p style={{ margin: "0 0 18px", fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>
            Sessions are paid for before booking. Choose a single session or an optional package, then come back
            here to pick a time.
          </p>
          <Link href="/portal/purchase" className="pill pill-gold" style={{ padding: "12px 24px", fontSize: 14.5 }}>
            Buy sessions
          </Link>
        </div>
      ) : groups.length === 0 ? (
        <div className="card" style={{ padding: 32 }}>
          <h2 style={{ margin: "0 0 8px", fontSize: 19, color: "var(--navy)" }}>No times available right now</h2>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>
            There are no bookable times at the moment.{" "}
            <Link href="/portal/messages" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>
              Send us a message
            </Link>{" "}
            and we&apos;ll arrange a time with you.
          </p>
        </div>
      ) : (
        <SlotPicker
          groups={groups}
          practitioners={practitioners}
          defaultPractitionerId={withId}
          noticePeriod={NOTICE_PERIOD}
          intro={introChat ? { name: INTRO_CHAT, minutes: INTRO_MINUTES } : undefined}
          checkout={
            !introChat && route === "checkout" && offer
              ? {
                  name: CONSULTATION,
                  planSlug: REVIEW_PLAN_SLUG,
                  listPence: offer.listPence,
                  pricePence: offer.pricePence,
                  discountLabel: offer.discount?.label ?? null,
                  minutes: SESSION_MINUTES,
                }
              : undefined
          }
        />
      )}

      <NotCrisisNotice style={{ marginTop: 30 }} />
    </div>
  );
}
