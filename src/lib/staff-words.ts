import { shortDate } from "@/lib/availability-view";
import { clock, ukDate } from "@/lib/dashboard";

/** Words the back office and the staff side of the phone app share. */

export const APPOINTMENT_STATUS: Record<string, { label: string; tone: "info" | "ok" | "warn" | "neutral" }> = {
  scheduled: { label: "Booked", tone: "info" },
  completed: { label: "Attended", tone: "ok" },
  no_show: { label: "No-show", tone: "warn" },
  cancelled_by_client: { label: "Cancelled by client", tone: "neutral" },
  cancelled_by_service: { label: "Cancelled by us", tone: "neutral" },
};

/** "Tue 1 Dec 2026, 18:00", UK time: with its year, for lists that go back a long way. */
export const dated = (d: Date) => `${shortDate(ukDate(d))}, ${clock(d)}`;

/** "in_progress" as "In progress". */
export const statusWords = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, " ") : s);
