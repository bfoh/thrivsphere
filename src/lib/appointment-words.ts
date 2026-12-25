import { NOTICE_PERIOD, RESCHEDULED_REASON, cancellationOutcome, kindLabel, noticeDeadline } from "@/lib/allocation";
import { formatAppointment } from "@/lib/slot-groups";
import type { ReviewStatus } from "@/lib/rating-rules";

/** What a client is told about their appointments, the same on the website and in the phone app. */

const STATUS_LABEL: Record<string, string> = {
  scheduled: "Booked",
  completed: "Attended",
  cancelled_by_client: "Cancelled by you",
  cancelled_by_service: "Cancelled by us",
  no_show: "Missed",
};

/** What cancelling will mean, from the same rule the cancel action applies. */
export function cancelWarning(startsAt: Date, hasPackage: boolean, kind: string, now: Date): string {
  if (kind === "intro") return "Your introductory chat is free, so there is no charge for cancelling.";
  const outcome = cancellationOutcome({ startsAt, status: "scheduled", kind, now });
  if (outcome.allowed && outcome.late) {
    return `This appointment is less than ${NOTICE_PERIOD} away, so if you cancel now the session counts as used. If this is an emergency, please message us first — we will be fair.`;
  }
  return hasPackage
    ? `With ${NOTICE_PERIOD}' notice or more there is no charge — the session goes back to your account to use again.`
    : `With ${NOTICE_PERIOD}' notice or more there is no charge.`;
}

/** Until when a movable appointment can be changed without charge. */
export const freeUntil = (a: { kind: string; startsAt: Date }) =>
  a.kind === "intro"
    ? "Free, and you can cancel or move it until it starts"
    : `Free to cancel or move until ${formatAppointment(noticeDeadline(a.startsAt))}`;

/** What became of an appointment that is over or cancelled. */
export const pastWords = (a: { kind: string; status: string; cancellationReason: string | null }) =>
  a.cancellationReason === RESCHEDULED_REASON
    ? "moved to a new time"
    : a.status.startsWith("cancelled")
      ? STATUS_LABEL[a.status]
      : `${kindLabel(a.kind)}, ${STATUS_LABEL[a.status]?.toLowerCase() ?? a.status}`;

export const remainingWords = (n: number) =>
  n > 0 ? `You have ${n} prepaid session${n === 1 ? "" : "s"} to book.` : "You have no prepaid sessions.";

export function packageWords(p: { complimentary: boolean; sessionsTotal: number; sessionsUsed: number; expiresAt: Date | null }): string {
  const left = p.sessionsTotal - p.sessionsUsed;
  return (
    (p.complimentary
      ? `Complimentary: ${left} of ${p.sessionsTotal} session${p.sessionsTotal === 1 ? "" : "s"} left`
      : `${p.sessionsTotal}-session package: ${left} of ${p.sessionsTotal} left`) +
    (p.expiresAt ? `, use by ${p.expiresAt.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" })}` : "")
  );
}

export const REVIEW_WORD: Partial<Record<ReviewStatus, string>> = {
  pending: "waiting to be read",
  published: "on our website",
  declined: "not published",
};
