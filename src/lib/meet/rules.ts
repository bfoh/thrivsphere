/**
 * Who may enter a meeting, when, and what they may do there.
 *
 * Pure functions: no database, no LiveKit, no clock of their own. Everything
 * the server decides about a meeting is decided here, so it can be read and
 * tested in one place. ./service does the fetching and the doing.
 */

export type MeetingRole = "host" | "cohost" | "participant" | "guest";
export type Admission = "waiting" | "admitted" | "rejected" | "removed" | "left";

export type Settings = {
  enabled: boolean;
  earlyMinutes: number;
  graceMinutes: number;
  includedMinutes: number;
  includedGb: number;
  warnAt: number[];
  fallbackAt: number;
  livekitEnabled: boolean;
  directEnabled: boolean;
  engineMode: "livekit" | "direct" | "automatic";
  failover: boolean;
  relayOnly: boolean;
  relayIncludedGb: number;
  defaultQuality: "full" | "low";
  maxPeople: number;
  guestsAllowed: boolean;
  shareDefault: boolean;
  chatDefault: boolean;
};

/**
 * LiveKit's free Build plan: 5,000 minutes and 50 GB a month. Cloudflare's
 * relay: 1,000 GB a month free. Both checked 12 December 2026.
 */
export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  earlyMinutes: 15,
  graceMinutes: 15,
  includedMinutes: 5000,
  includedGb: 50,
  warnAt: [50, 75, 90, 95],
  fallbackAt: 95,
  livekitEnabled: true,
  directEnabled: false,
  engineMode: "livekit",
  failover: false,
  relayOnly: true,
  relayIncludedGb: 1000,
  defaultQuality: "full",
  maxPeople: 20,
  guestsAllowed: true,
  shareDefault: true,
  chatDefault: true,
};

const MINUTE = 60_000;

/* ---------------------------------------------------------------- when */

export type Timing = {
  startsAt: Date;
  endsAt: Date;
  extraMinutes: number;
  /** Null for a team call, which has no appointment. */
  appointmentStatus: string | null;
  endedAt: Date | null;
};

/**
 * - early: not open yet
 * - open: people may come in
 * - ended: the host ended it, or the appointment has been marked
 * - over: its time has run out
 * - cancelled: the appointment is not going ahead
 */
export type Phase = "early" | "open" | "ended" | "over" | "cancelled";

/** When the planned session ends, including time the host added. */
export function plannedEnd(m: Pick<Timing, "endsAt" | "extraMinutes">): Date {
  return new Date(m.endsAt.getTime() + m.extraMinutes * MINUTE);
}

export function meetingWindow(m: Timing, s: Pick<Settings, "earlyMinutes" | "graceMinutes">): { opensAt: Date; closesAt: Date } {
  return {
    opensAt: new Date(m.startsAt.getTime() - s.earlyMinutes * MINUTE),
    closesAt: new Date(plannedEnd(m).getTime() + s.graceMinutes * MINUTE),
  };
}

export function meetingPhase(m: Timing, s: Pick<Settings, "earlyMinutes" | "graceMinutes">, now: Date): Phase {
  // Anything but a live booking shuts the door, whatever the clock says. A
  // time still being paid for is not a booking.
  if (m.appointmentStatus !== null && m.appointmentStatus !== "scheduled") {
    return m.appointmentStatus === "completed" || m.appointmentStatus === "no_show" ? "ended" : "cancelled";
  }
  if (m.endedAt) return "ended";
  const { opensAt, closesAt } = meetingWindow(m, s);
  if (now < opensAt) return "early";
  if (now >= closesAt) return "over";
  return "open";
}

/* ------------------------------------------------------------- admission */

/** Asking again after being turned away is allowed, but not for ever. */
export const MAX_REQUESTS = 5;
/**
 * Someone waiting whose page has gone quiet is no longer waiting. Longer than a
 * minute because that is how seldom Chrome lets a page in the background ask.
 */
export const WAITING_STALE_MS = 75_000;

export type Standing = { role: MeetingRole; admission: Admission; requests: number };

export type EntryDecision =
  | { to: "admitted" }
  | { to: "waiting"; countsAsRequest: boolean }
  | { to: "refused"; reason: "locked" | "too_many" };

/**
 * What happens when someone asks to come in.
 *
 * Only the host walks in. Someone already admitted may come back after a
 * refresh or a dropped connection, even if the meeting has been locked since.
 * Everyone else waits, every time: being removed, turned away or leaving all
 * mean being admitted afresh.
 */
export function onEntry(p: Standing | null, role: MeetingRole, locked: boolean): EntryDecision {
  if (role === "host") return { to: "admitted" };
  if (p?.admission === "admitted") return { to: "admitted" };
  if (locked) return { to: "refused", reason: "locked" };
  if (p?.admission === "waiting") return { to: "waiting", countsAsRequest: false };
  if (p && p.requests >= MAX_REQUESTS) return { to: "refused", reason: "too_many" };
  return { to: "waiting", countsAsRequest: true };
}

/** Whether the server may hand this person a pass to the room itself. */
export function mayEnterRoom(phase: Phase, p: { role: MeetingRole; admission: Admission } | null): boolean {
  return phase === "open" && !!p && (p.role === "host" || p.admission === "admitted");
}

export function isWaitingNow(p: { admission: Admission; seenAt: Date }, now: Date): boolean {
  return p.admission === "waiting" && now.getTime() - p.seenAt.getTime() < WAITING_STALE_MS;
}

/* ----------------------------------------------------------- permissions */

export type HostAction =
  | "admit"
  | "reject"
  | "remove"
  | "mute"
  | "ask_unmute"
  | "lower_hand"
  | "permissions"
  | "lock"
  | "invite"
  | "cohost"
  | "extend"
  | "end"
  | "reopen";

const HOST_ONLY: HostAction[] = ["cohost", "extend", "end", "reopen"];

export const isHostRole = (role: MeetingRole) => role === "host" || role === "cohost";

export function mayDo(role: MeetingRole, action: HostAction): boolean {
  if (role === "host") return true;
  return role === "cohost" && !HOST_ONLY.includes(action);
}

/** A co-host helps with everyone else, not with the host or another co-host. */
export function mayActOn(actor: MeetingRole, target: MeetingRole): boolean {
  if (target === "host") return false;
  return actor === "host" || (actor === "cohost" && !isHostRole(target));
}

export type Allowed = { share: boolean; chat: boolean };

/** What a person may send. Hosts always may; for others their own setting beats the meeting's. */
export function allowed(
  p: { role: MeetingRole; canShare: boolean | null; canChat: boolean | null },
  m: { shareEnabled: boolean; chatEnabled: boolean }
): Allowed {
  if (isHostRole(p.role)) return { share: true, chat: true };
  return { share: p.canShare ?? m.shareEnabled, chat: p.canChat ?? m.chatEnabled };
}

/* ----------------------------------------------------------------- time */

export type Clock = { minutesLeft: number; overBy: number; warn: boolean };

/** The practitioner's countdown. `warn` is the quiet five-minute reminder. */
export function sessionClock(end: Date, now: Date): Clock {
  const left = (end.getTime() - now.getTime()) / MINUTE;
  return { minutesLeft: Math.max(0, Math.ceil(left)), overBy: Math.max(0, Math.floor(-left)), warn: left > 0 && left <= 5 };
}

/* ------------------------------------------------------------- providers */

export type Provider = "thrivmeet" | "google_meet" | "zoom" | "external_link" | "daily" | "whereby";

export const PROVIDER_CHOICES: { value: Provider; label: string }[] = [
  { value: "thrivmeet", label: "ThrivMeet" },
  { value: "google_meet", label: "Google Meet" },
  { value: "zoom", label: "Zoom" },
  { value: "external_link", label: "Another video link" },
];

export function providerLabel(p: string): string {
  return PROVIDER_CHOICES.find((c) => c.value === p)?.label ?? "Another video link";
}

/** Null when the link suits the provider, otherwise what to say about it. */
export function linkProblem(provider: Provider, link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return "Please paste a full https:// link.";
  }
  if (url.protocol !== "https:") return "Please paste a full https:// link.";
  const host = url.hostname.toLowerCase();
  if (provider === "google_meet" && host !== "meet.google.com") return "That isn't a Google Meet link. They start with https://meet.google.com/";
  if (provider === "zoom" && !/(^|\.)zoom\.(us|com)$/.test(host)) return "That isn't a Zoom link. They start with https://zoom.us/ or your own Zoom address.";
  return null;
}

/** Where a session takes place: the provider, and the encrypted link kept with it. */
export type Room = { provider: Provider; link: string | null };

/**
 * The room a new booking gets.
 *
 * Normally the practitioner's default. A session being moved keeps the choice
 * made for it: if it was put somewhere else by hand it stays there, with its
 * own link. ThrivMeet keeps the practitioner's own link as its backup room, and
 * gives way to it when `thrivMeet` says it can't take bookings just now.
 */
export function roomForBooking(preferred: Room, moved: Room | null, thrivMeet: boolean): Room {
  const byHand = !!moved && moved.provider !== preferred.provider;
  const room: Room = byHand
    ? { provider: moved.provider, link: moved.link ?? preferred.link }
    : { provider: preferred.provider, link: preferred.link ?? moved?.link ?? null };
  return room.provider === "thrivmeet" && !thrivMeet ? { ...room, provider: "external_link" } : room;
}

/** A provider named in a form, or null if it isn't one we offer. */
export function providerFrom(value: string): Provider | null {
  return PROVIDER_CHOICES.find((c) => c.value === value)?.value ?? null;
}
