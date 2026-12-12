import "server-only";

import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { decryptSecret } from "@/lib/crypto";
import { sendEmail } from "@/lib/email";
import { clientWaiting } from "@/lib/email-templates";
import { getCurrentActor } from "@/lib/session";
import { liveKitConfig, liveKitRooms } from "./livekit";
import { MeetService, ensureMeeting, type Caller } from "./service";
import { enginesReady } from "./engines";
import { cloudflareRelay, turnConfig } from "./turn";
import { readHealth, readUsage } from "./usage-store";

/** The service, wired to the real database, LiveKit and email. */
export function meetService(): MeetService {
  const config = liveKitConfig();
  const turn = turnConfig();
  return new MeetService({
    db: getDb(),
    relay: turn && cloudflareRelay(turn),
    health: (_, now) => readHealth(getDb(), now),
    config,
    rooms: config ? liveKitRooms(config) : null,
    audit: recordAudit,
    notifyWaiting: async ({ hostId, startsAt }) => {
      const [host] = await getDb().select({ email: users.email }).from(users).where(eq(users.id, hostId)).limit(1);
      if (!host) return;
      const email = clientWaiting(startsAt);
      const sent = await sendEmail({ to: host.email, subject: email.subject, text: email.text, html: email.html });
      if (!sent.ok) console.error("[meet] waiting email not sent:", sent.reason);
    },
  });
}

/** Set by the guest route; read here. One per meeting, so one can't open another. */
export const guestCookie = (publicId: string) => `tm_guest_${publicId}`;

export async function currentCaller(publicId: string): Promise<Caller> {
  const [actor, jar] = await Promise.all([getCurrentActor(), cookies()]);
  return { actor, guestSecret: jar.get(guestCookie(publicId))?.value ?? null };
}

/** Whether ThrivMeet can be offered for bookings at all: at least one engine is set up. */
export function thrivMeetConfigured(): boolean {
  return liveKitConfig() !== null || turnConfig() !== null;
}

/**
 * Whether a new booking should use ThrivMeet.
 *
 * Off when it isn't set up, has been switched off, or the month's allowance is
 * nearly gone and the practitioner has a room of their own to use instead.
 */
export async function thrivMeetForNewBooking(hasOwnRoom: boolean): Promise<boolean> {
  if (!thrivMeetConfigured()) return false;
  const { settings, usage, direct } = await readUsage(getDb(), new Date());
  const ready = enginesReady(settings, { livekit: liveKitConfig() !== null, direct: turnConfig() !== null });
  if (!ready.livekit && !ready.direct) return false;
  if (!hasOwnRoom) return true;
  // Room on either engine will do, as long as new sessions may really use it.
  const livekit = ready.livekit && usage.percent < settings.fallbackAt;
  const other = ready.direct && direct.percent < settings.fallbackAt && (settings.engineMode !== "livekit" || !ready.livekit);
  return livekit || other;
}

/** Make an appointment's meeting now. Never throws: a booking stands without it, and opening the link makes it. */
export async function prepareMeeting(appointmentId: string): Promise<void> {
  try {
    await ensureMeeting(getDb(), appointmentId);
  } catch (err) {
    console.error("[meet] could not prepare the meeting", err instanceof Error ? err.name : "error");
  }
}

/**
 * Where to join a session, or null if there is nowhere yet.
 *
 * ThrivMeet's own address for a ThrivMeet session, otherwise the link saved
 * with it. If ThrivMeet can't be reached the saved link is used instead. Only
 * for pages that have already checked this person may see the session.
 */
export async function joinHref(appt: { id: string; provider: string; meetingLinkEncrypted: string | null }): Promise<string | null> {
  if (appt.provider === "thrivmeet" && thrivMeetConfigured()) {
    try {
      const { publicId } = await ensureMeeting(getDb(), appt.id);
      return `/meet/${publicId}`;
    } catch (err) {
      console.error("[meet] could not find the meeting", err instanceof Error ? err.name : "error");
    }
  }
  if (!appt.meetingLinkEncrypted) return null;
  try {
    const url = decryptSecret(appt.meetingLinkEncrypted);
    // Only ever a web address; anything else is not offered as a link.
    return url && /^https:\/\//i.test(url) ? url : null;
  } catch (err) {
    console.error("[meet] could not read the joining link", err instanceof Error ? err.name : "error");
    return null;
  }
}

/** Whether a session has somewhere to meet, for showing "no room yet". */
export function hasRoom(appt: { provider: string; meetingLinkEncrypted: string | null }): boolean {
  return !!appt.meetingLinkEncrypted || (appt.provider === "thrivmeet" && thrivMeetConfigured());
}

/** Put out anyone still in a meeting whose appointment has just changed. Never throws. */
export async function meetingFollowsAppointment(appointmentId: string): Promise<void> {
  try {
    await meetService().appointmentChanged(appointmentId);
  } catch (err) {
    console.error("[meet] could not update the meeting", err instanceof Error ? err.name : "error");
  }
}

/** Put someone out of any meeting they are in, when their account is blocked or closed. Never throws. */
export async function endMeetingAccess(userId: string): Promise<void> {
  try {
    await meetService().accessEnded(userId);
  } catch (err) {
    console.error("[meet] could not end access", err instanceof Error ? err.name : "error");
  }
}
