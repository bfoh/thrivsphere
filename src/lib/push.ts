import "server-only";

import { and, desc, eq, gt, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";
import { getDb } from "@/db";
import { appDevices, appPushTickets, appSessionNotices, appointments, clients, users } from "@/db/schema";

/**
 * Notifications to the phone app, by way of Expo.
 *
 * A locked phone can be read by anyone near it, so these two phrases are all
 * that is ever sent: no name, no time, and nothing that says whose message or
 * session it is. A tap opens a list, never one person, for the same reason:
 * the address of a screen would pass through Expo, Apple and Google.
 */
export const NOTICES = {
  // No title: the phone puts the app's own name above it.
  message: { body: "You have a new message" },
  session: { body: "You have a session soon" },
} as const;
export type Notice = keyof typeof NOTICES;

const EXPO = "https://exp.host/--/api/v2/push";
const BATCH = 100;
const RECEIPTS = 1000;
const PHONES_EACH = 10;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const TOKEN = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/;
export const isPushToken = (v: unknown): v is string => typeof v === "string" && TOKEN.test(v);

async function expo(path: "send" | "getReceipts", body: unknown): Promise<unknown> {
  const pass = process.env.EXPO_PUSH_ACCESS_TOKEN;
  const res = await fetch(`${EXPO}/${path}`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", ...(pass ? { authorization: `Bearer ${pass}` } : {}) },
    body: JSON.stringify(body),
    // Someone is waiting for their message to be sent.
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Expo returned ${res.status}`);
  return ((await res.json()) as { data?: unknown }).data;
}

type Result = { status?: string; id?: string; details?: { error?: string } };

/** Tell these people's phones. Never throws: what it is about has already been saved. */
export async function notifyPhones(userIds: string[], notice: Notice): Promise<number> {
  if (userIds.length === 0) return 0;
  let accepted = 0;
  try {
    const db = getDb();
    const phones = await db
      .select({ id: appDevices.id, token: appDevices.token })
      .from(appDevices)
      .innerJoin(users, and(eq(users.id, appDevices.userId), eq(users.status, "active")))
      .where(inArray(appDevices.userId, [...new Set(userIds)]));

    for (let i = 0; i < phones.length; i += BATCH) {
      const batch = phones.slice(i, i + BATCH);
      const results = await expo(
        "send",
        batch.map((p) => ({
          to: p.token,
          ...NOTICES[notice],
          data: { kind: notice },
          sound: "default",
          channelId: "notices",
          priority: "high",
          // A session notice is no use once the session has begun.
          ttl: notice === "session" ? 30 * 60 : DAY / 1000,
          // Ten messages in a row are one line on the phone, not ten.
          tag: notice,
          collapseId: notice,
        }))
      );
      if (!Array.isArray(results)) throw new Error("Expo's answer made no sense");
      const gone: string[] = [];
      const tickets: { id: string; deviceId: string }[] = [];
      (results as Result[]).slice(0, batch.length).forEach((r, n) => {
        if (r?.status === "ok") {
          accepted++;
          if (r.id) tickets.push({ id: r.id, deviceId: batch[n].id });
        } else if (r?.details?.error === "DeviceNotRegistered") gone.push(batch[n].id);
        else console.error("[push] refused:", r?.details?.error ?? "no reason given");
      });
      if (tickets.length) await db.insert(appPushTickets).values(tickets).onConflictDoNothing();
      if (gone.length) await db.delete(appDevices).where(inArray(appDevices.id, gone));
    }
  } catch (err) {
    console.error("[push] not sent:", err instanceof Error ? err.message.slice(0, 120) : "error");
  }
  return accepted;
}

/** Remember a phone for whoever is signed in on it, and nobody else. */
export async function rememberPhone(userId: string, token: string, sessionId: string | null = null, now = new Date()): Promise<void> {
  const db = getDb();
  await db.insert(appDevices).values({ userId, token, sessionId, seenAt: now }).onConflictDoUpdate({ target: appDevices.token, set: { userId, sessionId, seenAt: now } });
  const old = await db.select({ id: appDevices.id }).from(appDevices).where(eq(appDevices.userId, userId)).orderBy(desc(appDevices.seenAt)).offset(PHONES_EACH);
  if (old.length) await db.delete(appDevices).where(inArray(appDevices.id, old.map((o) => o.id)));
}

export async function forgetPhone(userId: string, token: string): Promise<void> {
  await getDb().delete(appDevices).where(and(eq(appDevices.userId, userId), eq(appDevices.token, token)));
}

export async function forgetPhones(userId: string): Promise<void> {
  await getDb().delete(appDevices).where(eq(appDevices.userId, userId));
}

/**
 * One sign-in has ended, perhaps from another device: a changed password signs
 * out a phone that is no longer in its owner's hands. Their other phones keep
 * theirs. One whose sign-in was never recorded is forgotten to be safe, and
 * adds itself back when the app is next opened on it.
 */
export async function forgetPhonesOf(userId: string, sessionId: string | null): Promise<void> {
  await getDb()
    .delete(appDevices)
    .where(and(eq(appDevices.userId, userId), sessionId ? or(eq(appDevices.sessionId, sessionId), isNull(appDevices.sessionId)) : undefined));
}

/** A client's message: to the practitioners they see, or the people who run the service if they see nobody yet. */
export async function phonesForClientMessage(clientId: string): Promise<string[]> {
  const db = getDb();
  const theirs = await db
    .selectDistinct({ id: appointments.practitionerId })
    .from(appointments)
    .innerJoin(users, and(eq(users.id, appointments.practitionerId), eq(users.status, "active"), ne(users.role, "client")))
    .where(and(eq(appointments.clientId, clientId), inArray(appointments.status, ["scheduled", "completed", "no_show"])));
  if (theirs.length) return theirs.map((t) => t.id);
  const run = await db.select({ id: users.id }).from(users).where(and(inArray(users.role, ["founder", "admin"]), eq(users.status, "active")));
  return run.map((r) => r.id);
}

/**
 * Tell both people that a session is soon. Runs with the hourly reminders, so
 * it looks from half an hour to an hour and a half ahead.
 *
 * Each notice is written down before it is sent. Told once too few is better
 * than told twice, and the app and email both still show the session.
 */
export async function notifySessionsSoon(now: Date): Promise<number> {
  const db = getDb();
  const soon = await db
    .select({ id: appointments.id, practitionerId: appointments.practitionerId, clientUserId: clients.userId })
    .from(appointments)
    .innerJoin(clients, eq(clients.id, appointments.clientId))
    .where(and(eq(appointments.status, "scheduled"), gt(appointments.startsAt, new Date(now.getTime() + 30 * MINUTE)), lte(appointments.startsAt, new Date(now.getTime() + 90 * MINUTE))));
  if (soon.length === 0) return 0;

  const wanted = soon.flatMap((s) => [s.practitionerId, s.clientUserId].map((userId) => ({ appointmentId: s.id, userId })));
  // Only people with a phone to tell: turning notifications on later should still work for this session.
  const have = new Set((await db.selectDistinct({ id: appDevices.userId }).from(appDevices).where(inArray(appDevices.userId, wanted.map((x) => x.userId)))).map((x) => x.id));
  const rows = wanted.filter((x) => have.has(x.userId));
  if (rows.length === 0) return 0;
  const fresh = await db.insert(appSessionNotices).values(rows).onConflictDoNothing().returning({ userId: appSessionNotices.userId });
  return notifyPhones(fresh.map((f) => f.userId), "session");
}

/** Ask Expo what became of earlier notices, and forget phones the app has left. */
export async function checkReceipts(now: Date): Promise<void> {
  const db = getDb();
  // Expo keeps receipts for a day, and they take about a quarter of an hour.
  await db.delete(appPushTickets).where(lt(appPushTickets.sentAt, new Date(now.getTime() - DAY)));
  const due = await db.select().from(appPushTickets).where(lt(appPushTickets.sentAt, new Date(now.getTime() - 15 * MINUTE))).limit(RECEIPTS);
  if (due.length === 0) return;
  const receipts = ((await expo("getReceipts", { ids: due.map((d) => d.id) })) ?? {}) as Record<string, Result>;
  const known = due.filter((d) => Object.hasOwn(receipts, d.id));
  const gone = known.filter((d) => receipts[d.id].details?.error === "DeviceNotRegistered").map((d) => d.deviceId);
  const other = new Set(known.filter((d) => receipts[d.id].status === "error").map((d) => receipts[d.id].details?.error ?? "no reason given"));
  other.delete("DeviceNotRegistered");
  // Usually our own set-up, such as a missing key, so it is worth seeing in the log.
  if (other.size) console.error("[push] not delivered:", [...other].join(", "));
  if (known.length) await db.delete(appPushTickets).where(inArray(appPushTickets.id, known.map((k) => k.id)));
  if (gone.length) await db.delete(appDevices).where(inArray(appDevices.id, gone));
}
