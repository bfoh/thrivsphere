import { and, asc, eq, inArray, isNull, lt, ne, notInArray, or } from "drizzle-orm";
import type { Actor } from "@/lib/authz";
import { STAFF_ROLES } from "@/lib/authz";
import { users } from "@/db/schema/identity";
import { mailConnections, mailDrafts, mailMailboxAccess, mailMailboxState, mailSharedMailboxes, mailSignatures } from "@/db/schema/mail";
import { webhookConfig } from "./config";
import { open } from "./encryption";
import { MailError } from "./errors";
import { LarkMail } from "./lark-client";
import { revokeToken, type TokenSet } from "./lark-oauth";
import { PERSONAL, type MailboxSummary } from "./mailboxes";
import { cleanComposedHtml, htmlToText } from "./sanitize";
import { dialable, signatureCard, tidyDetail, type CardDetails } from "./signature-card";
import { addUsage, backgroundAllowed, setSubscribed, setUnread, usageThisMonth } from "./state";
import { findConnection, refreshConnection, sealTokens, tokenSource, type Connection, type Db, type Deps } from "./token-manager";
import { purgeUploads, type FileStore } from "./uploads";

/** Connecting and disconnecting mailboxes, sharing them, and the daily upkeep. */

type Ctx = { db: Db } & Deps;

function client(ctx: Ctx, c: Connection, onCall?: () => void): LarkMail {
  return new LarkMail({ token: tokenSource(ctx.db, c, ctx), fetcher: ctx.fetcher, sleep: ctx.sleep, onCall });
}

const clock = (ctx: Ctx) => (ctx.now ?? (() => new Date()))();

// ── Connecting ───────────────────────────────────────────────────────────────

/**
 * The end of "Connect Lark Mail". Lark is asked whose mailbox this is; nothing
 * the browser sends is believed. A sign-in that isn't kept is ended at Lark.
 */
export async function completeConnection(ctx: Ctx, actor: Actor, tokens: TokenSet): Promise<{ address: string; reconnected: boolean }> {
  const { db, config } = ctx;
  const now = clock(ctx);
  const lark = new LarkMail({ token: async () => tokens.accessToken, fetcher: ctx.fetcher, sleep: ctx.sleep });
  const refuse = async (code: "invalid" | "not_found", message: string) => {
    await revokeToken(config, tokens.refreshToken, ctx.fetcher);
    throw new MailError(code, message);
  };

  const address = await lark.profileAddress();
  if (!address) return refuse("not_found", "This Lark account doesn't have a mailbox yet. Ask the Lark administrator to give it one.");
  if (!address.endsWith(`@${config.mailDomain}`)) return refuse("invalid", `Sign in to Lark with your @${config.mailDomain} account. You signed in with a different one.`);

  const existing = await findConnection(db, actor.userId);
  if (existing && existing.address !== address) {
    return refuse("invalid", `You're connected as ${existing.address}, but signed in to Lark as ${address}. Disconnect first if you want to change mailbox.`);
  }
  const [taken] = await db.select({ userId: mailConnections.userId }).from(mailConnections).where(and(eq(mailConnections.address, address), ne(mailConnections.userId, actor.userId))).limit(1);
  if (taken) return refuse("invalid", "That mailbox is already connected to another staff account.");
  // A shared mailbox is opened through people's own sign-ins, never as one.
  const [shared] = await db.select({ id: mailSharedMailboxes.id }).from(mailSharedMailboxes).where(eq(mailSharedMailboxes.address, address)).limit(1);
  if (shared) return refuse("invalid", "That is a shared mailbox. Sign in to Lark with your own account.");

  const [me] = await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, actor.userId)).limit(1);
  const values = {
    address,
    displayName: me?.displayName?.trim() || existing?.displayName || null,
    ...sealTokens(actor.userId, tokens),
    status: "active" as const,
    statusReason: null,
    leaseId: null,
    leaseUntil: null,
    refreshedAt: now,
  };
  const [saved] = await db
    .insert(mailConnections)
    .values({ userId: actor.userId, ...values, connectedAt: now })
    // Moves the version on, so a renewal still running for the old sign-in can't overwrite this one.
    .onConflictDoUpdate({ target: mailConnections.userId, set: { ...values, tokenVersion: (existing?.tokenVersion ?? 0) + 1, connectedAt: now } })
    .returning();

  await prepareMailbox(ctx, saved, "me", address).catch((err) => console.warn("[mail] first check failed", err instanceof MailError ? err.code : err));
  return { address, reconnected: !!existing };
}

/** The unread total, and new-mail events where they're set up. */
async function prepareMailbox(ctx: Ctx, c: Connection, larkId: string, address: string): Promise<void> {
  let calls = 0;
  const lark = client(ctx, c, () => calls++);
  try {
    const inbox = (await lark.folders(larkId)).find((f) => f.id === "INBOX");
    await setUnread(ctx.db, address, inbox?.unread_message_count ?? 0, clock(ctx));
    if (webhookConfig()) {
      await lark.subscribe(larkId);
      await setSubscribed(ctx.db, address, clock(ctx));
    }
  } finally {
    await addUsage(ctx.db, calls, clock(ctx));
  }
}

export async function disconnect(ctx: Ctx, userId: string): Promise<{ address: string } | null> {
  const { db, config } = ctx;
  const c = await findConnection(db, userId);
  if (!c) return null;
  if (c.status === "active" && webhookConfig()) await client(ctx, c).unsubscribe("me").catch(() => {});
  // Read again: the call above may have renewed the token.
  const latest = (await findConnection(db, userId)) ?? c;
  await forget(db, latest);
  const token = open(latest.refreshToken, `lark:refresh:${userId}`);
  if (token) await revokeToken(config, token, ctx.fetcher);
  return { address: c.address };
}

async function forget(db: Db, c: { userId: string; address: string }): Promise<void> {
  await db.delete(mailConnections).where(eq(mailConnections.userId, c.userId));
  await db.delete(mailMailboxState).where(eq(mailMailboxState.address, c.address));
  await db.delete(mailDrafts).where(eq(mailDrafts.address, c.address));
}

/**
 * For someone who has been blocked or has left: their sign-in here, their
 * shared mailboxes and their signatures all go. Works without Lark answering.
 */
export async function removeMailAccess(db: Db, userId: string, ctx?: Ctx | null): Promise<void> {
  const c = await findConnection(db, userId);
  if (c) {
    if (ctx) await disconnect(ctx, userId).catch(() => forget(db, c));
    else await forget(db, c);
  }
  await db.delete(mailMailboxAccess).where(eq(mailMailboxAccess.userId, userId));
  await db.delete(mailSignatures).where(eq(mailSignatures.userId, userId));
}

// ── Shared mailboxes (founder only; checked by the caller) ───────────────────

/** Lark public mailboxes the founder belongs to and that aren't set up here yet. */
export async function sharedMailboxesToAdd(ctx: Ctx, actor: Actor): Promise<string[]> {
  const c = await findConnection(ctx.db, actor.userId);
  if (!c || c.status !== "active") throw new MailError("not_connected", "Connect your own Lark Mail account first.");
  let calls = 0;
  const found = await client(ctx, c, () => calls++).accessibleMailboxes();
  await addUsage(ctx.db, calls, clock(ctx));
  const known = new Set((await ctx.db.select({ address: mailSharedMailboxes.address }).from(mailSharedMailboxes)).map((r) => r.address));
  // Only public mailboxes: a colleague's own mailbox can never be shared from here.
  return [...new Set(found.filter((m) => m.email_type === "PUBLIC_MAILBOX").map((m) => m.email_address.trim().toLowerCase()))].filter((a) => a && !known.has(a)).sort();
}

export async function addSharedMailbox(ctx: Ctx, actor: Actor, input: { address: string; name: string }): Promise<{ id: string; address: string }> {
  const address = input.address.trim().toLowerCase();
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!name) throw new MailError("invalid", "Give the mailbox a name. People see it when you write to them.");
  if (!(await sharedMailboxesToAdd(ctx, actor)).includes(address)) {
    throw new MailError("invalid", "Lark doesn't list that as a public mailbox you belong to, or it is already set up here.");
  }
  const [box] = await ctx.db.insert(mailSharedMailboxes).values({ address, name, createdBy: actor.userId }).returning();
  await ctx.db.insert(mailMailboxAccess).values({ mailboxId: box.id, userId: actor.userId, grantedBy: actor.userId });
  const c = await findConnection(ctx.db, actor.userId);
  if (c) await prepareMailbox(ctx, c, address, address).catch((err) => console.warn("[mail] shared mailbox first check failed", err instanceof MailError ? err.code : err));
  return { id: box.id, address };
}

export async function setSharedAccess(db: Db, actor: Actor, input: { mailboxId: string; userId: string; allowed: boolean }): Promise<{ address: string; who: string }> {
  const [[box], [person]] = await Promise.all([
    db.select().from(mailSharedMailboxes).where(eq(mailSharedMailboxes.id, input.mailboxId)).limit(1),
    db.select().from(users).where(eq(users.id, input.userId)).limit(1),
  ]);
  if (!box || !person) throw new MailError("not_found", "That mailbox or person is no longer there. Please refresh.");
  if (input.allowed) {
    if (person.status !== "active" || !STAFF_ROLES.includes(person.role)) throw new MailError("invalid", "Only active members of staff can use a shared mailbox.");
    await db.insert(mailMailboxAccess).values({ mailboxId: box.id, userId: person.id, grantedBy: actor.userId }).onConflictDoNothing();
  } else {
    await db.delete(mailMailboxAccess).where(and(eq(mailMailboxAccess.mailboxId, box.id), eq(mailMailboxAccess.userId, person.id)));
  }
  return { address: box.address, who: person.displayName?.trim() || person.email };
}

/** Stops using it here. Nothing in Lark changes. */
export async function removeSharedMailbox(db: Db, mailboxId: string): Promise<string | null> {
  const [box] = await db.delete(mailSharedMailboxes).where(eq(mailSharedMailboxes.id, mailboxId)).returning();
  if (!box) return null;
  await db.delete(mailMailboxState).where(eq(mailMailboxState.address, box.address));
  await db.delete(mailDrafts).where(eq(mailDrafts.address, box.address));
  await db.delete(mailSignatures).where(eq(mailSignatures.mailbox, box.id));
  return box.address;
}

export async function sharedMailboxOverview(db: Db) {
  const [boxes, staff, access, connections] = await Promise.all([
    db.select({ id: mailSharedMailboxes.id, address: mailSharedMailboxes.address, name: mailSharedMailboxes.name }).from(mailSharedMailboxes).orderBy(asc(mailSharedMailboxes.name)),
    db
      .select({ id: users.id, displayName: users.displayName, email: users.email })
      .from(users)
      .where(and(eq(users.status, "active"), inArray(users.role, STAFF_ROLES)))
      .orderBy(asc(users.displayName)),
    db.select().from(mailMailboxAccess),
    db.select({ userId: mailConnections.userId, status: mailConnections.status }).from(mailConnections),
  ]);
  const connected = new Map(connections.map((c) => [c.userId, c.status]));
  return {
    staff: staff.map((s) => ({ id: s.id, name: s.displayName?.trim() || s.email, connected: connected.get(s.id) === "active" })),
    boxes: boxes.map((b) => ({ ...b, members: access.filter((a) => a.mailboxId === b.id).map((a) => a.userId) })),
  };
}

// ── Signatures ───────────────────────────────────────────────────────────────

/** The standard one with the logo, one the person wrote themselves, or none. */
export type SignatureKind = "card" | "own" | "none";
export type Signature = CardDetails & { kind: SignatureKind; /** The person's own, if they wrote one. */ html: string; onReplies: boolean };

/** How the standard one is kept: its details only, so a new phone number reaches everyone. */
const CARD_MARK = "card:";

/** Everyone starts with the standard signature, under the name Lark has for them. */
function firstSignature(m: MailboxSummary): Signature {
  return { kind: "card", name: m.shared || m.name === m.address ? "" : tidyDetail(m.name), position: "", phone: "", html: "", onReplies: true };
}

export async function readSignatures(db: Db, userId: string, mailboxes: MailboxSummary[]): Promise<Record<string, Signature>> {
  const rows = new Map((await db.select().from(mailSignatures).where(eq(mailSignatures.userId, userId))).map((r) => [r.mailbox, r]));
  return Object.fromEntries(
    mailboxes.map((m) => {
      const first = firstSignature(m);
      const row = rows.get(m.key);
      if (!row) return [m.key, first];
      if (!row.html.startsWith(CARD_MARK)) return [m.key, { ...first, kind: row.html ? "own" : "none", html: row.html, onReplies: row.onReplies }];
      try {
        const kept = JSON.parse(row.html.slice(CARD_MARK.length)) as Partial<CardDetails>;
        return [m.key, { ...first, name: tidyDetail(kept.name), position: tidyDetail(kept.position), phone: tidyDetail(kept.phone), onReplies: row.onReplies }];
      } catch {
        return [m.key, { ...first, onReplies: row.onReplies }];
      }
    })
  );
}

/** What goes at the end of an email. */
export const signatureHtml = (s: Signature, address: string) => (s.kind === "card" ? signatureCard(s, address) : s.kind === "own" ? s.html : "");

/** `mailbox` must already have been checked as one this person may use. */
export async function saveSignature(db: Db, userId: string, mailbox: string, s: Signature): Promise<void> {
  if (s.html.length > 20_000) throw new MailError("invalid", "That signature is too long.");
  if (s.kind === "card" && tidyDetail(s.phone) && !dialable(tidyDetail(s.phone))) throw new MailError("invalid", "Check the phone number. It should have only numbers and spaces, with a + at the start if you need one.");
  const written = s.kind === "own" ? cleanComposedHtml(s.html) : "";
  // Nothing in it means none; and written words must never read as the standard one.
  const own = !htmlToText(written) ? "" : written.startsWith(CARD_MARK) ? `<div>${written}</div>` : written;
  const html = s.kind === "card" ? CARD_MARK + JSON.stringify({ name: tidyDetail(s.name), position: tidyDetail(s.position), phone: tidyDetail(s.phone) }) : own;
  const values = { html, onReplies: s.onReplies, updatedAt: new Date() };
  await db.insert(mailSignatures).values({ userId, mailbox, ...values }).onConflictDoUpdate({ target: [mailSignatures.userId, mailSignatures.mailbox], set: values });
}

export { PERSONAL };

// ── Upkeep, once a day ───────────────────────────────────────────────────────

/**
 * Lark's sign-ins last about a week unless they're used. This renews each one
 * so nobody is asked to reconnect after a holiday, asks again for new-mail
 * events, and clears away what is no longer needed.
 */
export async function upkeep(ctx: Ctx, files: FileStore): Promise<{ renewed: number; ended: number; removed: number; uploads: number }> {
  const { db } = ctx;
  const now = clock(ctx);
  const out = { renewed: 0, ended: 0, removed: 0, uploads: 0 };

  // Anyone who is no longer active staff loses their connection, however their account was changed.
  const gone = await db
    .select({ userId: mailConnections.userId })
    .from(mailConnections)
    .innerJoin(users, eq(users.id, mailConnections.userId))
    .where(or(ne(users.status, "active"), notInArray(users.role, STAFF_ROLES)));
  for (const g of gone) {
    await removeMailAccess(db, g.userId, ctx);
    out.removed++;
  }

  const due = await db
    .select()
    .from(mailConnections)
    .where(and(eq(mailConnections.status, "active"), lt(mailConnections.refreshedAt, new Date(now.getTime() - 20 * 3_600_000))));
  for (const c of due) {
    try {
      await refreshConnection(db, c, ctx);
      out.renewed++;
    } catch (err) {
      out.ended++;
      console.warn("[mail] daily renewal failed", err instanceof MailError ? `${err.code} ${err.larkCode ?? ""}` : "error");
    }
  }

  if (webhookConfig() && backgroundAllowed(await usageThisMonth(db, now))) await subscribeAll(ctx, now);
  out.uploads = await purgeUploads(db, files, now).catch((err) => {
    console.error("[mail] attachment clean-up failed", err instanceof Error ? err.name : "error");
    return 0;
  });
  await db.delete(mailDrafts).where(lt(mailDrafts.updatedAt, new Date(now.getTime() - 365 * 86_400_000)));
  return out;
}

/** Asks Lark for new-mail events where we haven't in the last month. */
async function subscribeAll(ctx: Ctx, now: Date): Promise<void> {
  const { db } = ctx;
  const old = new Date(now.getTime() - 28 * 86_400_000);
  const due = or(isNull(mailMailboxState.subscribedAt), lt(mailMailboxState.subscribedAt, old));
  const personal = await db.select({ c: mailConnections }).from(mailConnections).leftJoin(mailMailboxState, eq(mailMailboxState.address, mailConnections.address)).where(and(eq(mailConnections.status, "active"), due));
  // Any one member's sign-in is enough for a shared mailbox.
  const shared = await db
    .selectDistinctOn([mailSharedMailboxes.id], { c: mailConnections, address: mailSharedMailboxes.address })
    .from(mailSharedMailboxes)
    .innerJoin(mailMailboxAccess, eq(mailMailboxAccess.mailboxId, mailSharedMailboxes.id))
    .innerJoin(mailConnections, and(eq(mailConnections.userId, mailMailboxAccess.userId), eq(mailConnections.status, "active")))
    .leftJoin(mailMailboxState, eq(mailMailboxState.address, mailSharedMailboxes.address))
    .where(due);
  for (const { c, larkId, address } of [...personal.map(({ c }) => ({ c, larkId: "me", address: c.address })), ...shared.map(({ c, address }) => ({ c, larkId: address, address }))]) {
    try {
      await client(ctx, (await findConnection(db, c.userId)) ?? c).subscribe(larkId);
      await setSubscribed(db, address, now);
    } catch (err) {
      console.warn("[mail] event subscription failed", err instanceof MailError ? `${err.code} ${err.larkCode ?? ""}` : "error");
    }
  }
}
