import type { MailAction, MessageSummary } from "./types";
import { STARRED } from "./types";

/** How a list of messages becomes the rows on screen. No network and no React, so it can be tested alone. */

export type Row = {
  threadId: string;
  latest: MessageSummary;
  /** Newest first; only the ones loaded in this list. */
  messages: MessageSummary[];
  unread: boolean;
  starred: boolean;
  hasAttachments: boolean;
};

export type SortOrder = "newest" | "oldest" | "sender" | "subject";

/** One row for each conversation. Drafts stay apart: each is its own piece of writing. */
export function toRows(messages: MessageSummary[]): Row[] {
  const rows = new Map<string, Row>();
  const seen = new Set<string>();
  for (const m of messages) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    const key = m.state === "draft" ? `draft:${m.id}` : m.threadId;
    const row = rows.get(key);
    if (!row) {
      rows.set(key, { threadId: m.threadId, latest: m, messages: [m], unread: m.unread, starred: m.starred, hasAttachments: !!m.hasAttachments });
      continue;
    }
    row.messages.push(m);
    if ((m.date ?? "") > (row.latest.date ?? "")) row.latest = m;
    row.unread ||= m.unread;
    row.starred ||= m.starred;
    row.hasAttachments ||= !!m.hasAttachments;
  }
  return [...rows.values()];
}

const who = (m: MessageSummary) => (m.from?.name || m.from?.address || "").toLowerCase();
const about = (m: MessageSummary) => m.subject.replace(/^(?:(?:re|fwd?)\s*:\s*)+/i, "").toLowerCase();

export function sortRows(rows: Row[], order: SortOrder): Row[] {
  const newest = (a: Row, b: Row) => (b.latest.date ?? "").localeCompare(a.latest.date ?? "");
  const by: Record<SortOrder, (a: Row, b: Row) => number> = {
    newest,
    oldest: (a, b) => newest(b, a),
    sender: (a, b) => who(a.latest).localeCompare(who(b.latest)) || newest(a, b),
    subject: (a, b) => about(a.latest).localeCompare(about(b.latest)) || newest(a, b),
  };
  return [...rows].sort(by[order]);
}

/** What the list should look like straight away, before Lark has answered. */
export function applyAction(messages: MessageSummary[], ids: Set<string>, action: MailAction, folder: string): MessageSummary[] {
  if (action === "read" || action === "unread") return messages.map((m) => (ids.has(m.id) ? { ...m, unread: action === "unread" } : m));
  if (action === "star" || action === "unstar") {
    const next = messages.map((m) => (ids.has(m.id) ? { ...m, starred: action === "star" } : m));
    return folder === STARRED ? next.filter((m) => m.starred) : next;
  }
  return messages.filter((m) => !ids.has(m.id));
}

/** How many of these count towards the inbox's unread total. */
export const inboxUnread = (messages: MessageSummary[], ids: Set<string>, want = true) =>
  messages.filter((m) => ids.has(m.id) && m.folder === "INBOX" && m.unread === want && m.state !== "draft").length;

/** Today as a time, this year as a day, before that in full. UK time. */
export function shortDate(iso: string | null, now: Date): string {
  if (!iso) return "";
  const d = new Date(iso);
  const tz = { timeZone: "Europe/London" } as const;
  const day = (x: Date) => x.toLocaleDateString("en-GB", tz);
  if (day(d) === day(now)) return d.toLocaleTimeString("en-GB", { ...tz, hour: "2-digit", minute: "2-digit" });
  const sameYear = d.toLocaleDateString("en-GB", { ...tz, year: "numeric" }) === now.toLocaleDateString("en-GB", { ...tz, year: "numeric" });
  return d.toLocaleDateString("en-GB", { ...tz, day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

export const longDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s@.]/gu, " ").trim().split(/[\s@.]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "?") + (name.includes("@") ? "" : (words.length > 1 ? words[words.length - 1][0] : ""))).toUpperCase();
}
