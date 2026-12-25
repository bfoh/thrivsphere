import type { Metadata } from "next";
import Link from "next/link";
import { requirePortalClient } from "@/lib/portal-guard";
import { INTRO_MINUTES, NOTICE_PERIOD } from "@/lib/allocation";
import { getPortalBooking } from "@/lib/queries/portal-booking";
import { SlotPicker } from "@/components/portal/SlotPicker";
import { NotCrisisNotice } from "@/components/NotCrisisNotice";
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

  const { introChat, introOpen, firstBooking, title, about, note, sessionsClosed, askEmergencyContact, emergency, mustPayFirst, groups, practitioners, intro, checkout } =
    await getPortalBooking(clientId, chat === "1");

  return (
    <div style={{ maxWidth: 760, margin: "0 auto", padding: "40px 24px 72px" }}>
      <h1 style={{ margin: "0 0 8px", fontSize: "clamp(24px,4.6vw,30px)", fontWeight: 800, color: "var(--navy)" }}>
        {title}
      </h1>
      <p style={{ margin: "0 0 10px", fontSize: 15, lineHeight: 1.6, color: "var(--ink)" }}>
        {about}{" "}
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
        {note}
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
          intro={intro ?? undefined}
          checkout={checkout ?? undefined}
        />
      )}

      <NotCrisisNotice style={{ marginTop: 30 }} />
    </div>
  );
}
