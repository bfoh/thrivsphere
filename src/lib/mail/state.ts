import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { mailActivity, mailApiUsage, mailMailboxState, type mailActivityAction } from "@/db/schema/mail";
import { users } from "@/db/schema/identity";
import { monthlyCallLimit } from "./config";
import type { Db } from "./token-manager";
import type { Handling } from "./types";

/** Counts and history. Never a subject, an address someone wrote to, or any text. */

// ── Calls used this month ────────────────────────────────────────────────────

/** Lark counts by calendar month. */
export const monthKey = (d: Date) => d.toISOString().slice(0, 7);

export async function addUsage(db: Db, calls: number, now: Date): Promise<void> {
  if (calls <= 0) return;
  await db
    .insert(mailApiUsage)
    .values({ month: monthKey(now), calls })
    .onConflictDoUpdate({ target: mailApiUsage.month, set: { calls: sql`${mailApiUsage.calls} + ${calls}` } });
}

export async function usageThisMonth(db: Db, now: Date): Promise<{ calls: number; limit: number }> {
  const [row] = await db.select().from(mailApiUsage).where(eq(mailApiUsage.month, monthKey(now))).limit(1);
  return { calls: row?.calls ?? 0, limit: monthlyCallLimit() };
}

/** The last tenth is kept for things people do themselves; checks in the background stop. */
export const backgroundAllowed = (u: { calls: number; limit: number }) => u.limit === 0 || u.calls < u.limit * 0.9;

// ── How each mailbox stands ──────────────────────────────────────────────────

export async function readStates(db: Db, addresses: string[]) {
  if (addresses.length === 0) return new Map<string, typeof mailMailboxState.$inferSelect>();
  const rows = await db.select().from(mailMailboxState).where(inArray(mailMailboxState.address, addresses));
  return new Map(rows.map((r) => [r.address, r]));
}

export async function setUnread(db: Db, address: string, unread: number, now: Date): Promise<void> {
  await db.insert(mailMailboxState).values({ address, unread, syncedAt: now }).onConflictDoUpdate({ target: mailMailboxState.address, set: { unread, syncedAt: now } });
}

/** After reading or marking messages: adjust the badge without asking Lark again. */
export async function shiftUnread(db: Db, address: string, by: number): Promise<void> {
  if (by === 0) return;
  await db.update(mailMailboxState).set({ unread: sql`greatest(0, ${mailMailboxState.unread} + ${by})` }).where(eq(mailMailboxState.address, address));
}

/** True for the one request that should check with Lark; everyone else uses what we have. */
export async function claimSync(db: Db, address: string, now: Date, maxAgeMs: number): Promise<boolean> {
  const stale = new Date(now.getTime() - maxAgeMs);
  const rows = await db
    .insert(mailMailboxState)
    .values({ address, syncedAt: now })
    .onConflictDoUpdate({
      target: mailMailboxState.address,
      set: { syncedAt: now },
      setWhere: or(isNull(mailMailboxState.syncedAt), lt(mailMailboxState.syncedAt, stale)),
    })
    .returning({ address: mailMailboxState.address });
  return rows.length > 0;
}

/** Lark says a message arrived. Only for mailboxes we know; returns whether it was one. */
export async function noteNewMail(db: Db, address: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(mailMailboxState)
    .set({ lastEventAt: now, unread: sql`${mailMailboxState.unread} + 1` })
    .where(eq(mailMailboxState.address, address))
    .returning({ address: mailMailboxState.address });
  return rows.length > 0;
}

export async function setSubscribed(db: Db, address: string, at: Date | null): Promise<void> {
  await db.insert(mailMailboxState).values({ address, subscribedAt: at }).onConflictDoUpdate({ target: mailMailboxState.address, set: { subscribedAt: at } });
}

// ── Who did what in a shared mailbox ─────────────────────────────────────────

export type ActivityAction = (typeof mailActivityAction.enumValues)[number];

export async function recordActivity(
  db: Db,
  entry: { mailboxId: string; userId: string; action: ActivityAction; threadId?: string | null; messageId?: string | null }
): Promise<void> {
  await db.insert(mailActivity).values({ ...entry, threadId: entry.threadId ?? null, messageId: entry.messageId ?? null });
}

const WORDS: Record<ActivityAction, string> = {
  claimed: "is handling this",
  released: "stopped handling this",
  sent: "sent this",
  replied: "replied",
  forwarded: "forwarded this",
  archived: "archived this",
  moved: "moved this",
  trashed: "moved this to Trash",
  spam: "marked this as spam",
};

type Row = { threadId: string | null; userId: string | null; name: string | null; action: ActivityAction; at: Date };

/** Whoever last took it on or answered it, unless they have since let it go. Rows newest first. */
export function handlerOf(rows: Row[]): Row | null {
  for (const r of rows) {
    if (r.action === "released") return null;
    if (r.action === "claimed" || r.action === "replied") return r;
  }
  return null;
}

async function activityRows(db: Db, mailboxId: string, threadIds: string[]): Promise<Row[]> {
  if (threadIds.length === 0) return [];
  return db
    .select({ threadId: mailActivity.threadId, userId: mailActivity.userId, name: users.displayName, action: mailActivity.action, at: mailActivity.createdAt })
    .from(mailActivity)
    .leftJoin(users, eq(users.id, mailActivity.userId))
    .where(and(eq(mailActivity.mailboxId, mailboxId), inArray(mailActivity.threadId, threadIds)))
    .orderBy(desc(mailActivity.createdAt))
    .limit(500);
}

const named = (r: Row) => r.name?.trim() || "A former colleague";

export async function handlersFor(db: Db, mailboxId: string, threadIds: string[]): Promise<Record<string, string>> {
  const rows = await activityRows(db, mailboxId, [...new Set(threadIds.filter(Boolean))]);
  const out: Record<string, string> = {};
  for (const id of new Set(rows.map((r) => r.threadId!))) {
    const h = handlerOf(rows.filter((r) => r.threadId === id));
    if (h) out[id] = named(h);
  }
  return out;
}

export async function handlingOf(db: Db, mailboxId: string, threadId: string, me: string): Promise<Handling> {
  const rows = await activityRows(db, mailboxId, [threadId]);
  const h = handlerOf(rows);
  return {
    claimedBy: h ? named(h) : null,
    claimedByMe: h?.userId === me,
    events: rows.slice(0, 20).map((r) => ({ who: named(r), action: WORDS[r.action], at: r.at.toISOString() })),
  };
}
