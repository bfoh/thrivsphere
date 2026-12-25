"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, lte, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { clients, secureMessages, users } from "@/db/schema";
import { getCurrentActor } from "@/lib/session";
import { recordAudit } from "@/lib/audit";
import { canAccessClient, isStaff } from "@/lib/authz";
import { sendEmail } from "@/lib/email";
import { secureMessageNotice } from "@/lib/email-templates";
import { brand } from "@/data/site";
import type { MessageState } from "@/lib/message-state";
import { notifyPhones, phonesForClientMessage } from "@/lib/push";
import { accountClosed, emailClient } from "@/lib/client-account";
import { errorName } from "@/lib/error-name";

const MAX_LENGTH = 5000;

/**
 * Send a message inside the portal.
 *
 * This exists so that nothing personal ever has to travel by ordinary email,
 * which the brief rules out. Email is only ever used to say "you have a new
 * message" — the content stays behind authentication.
 */
export async function sendSecureMessage(
  _prev: MessageState,
  formData: FormData
): Promise<MessageState> {
  const clientId = String(formData.get("clientId") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();

  if (!clientId) return { status: "error", message: "Missing conversation." };
  if (!body) return { status: "error", message: "Write a message first." };
  if (body.length > MAX_LENGTH) {
    return { status: "error", message: `Messages must be under ${MAX_LENGTH} characters.` };
  }

  const actor = await getCurrentActor();
  if (!actor) return { status: "error", message: "Please sign in again." };

  // A client may only message on their own record; staff may message any.
  if (!canAccessClient(actor, clientId)) {
    await recordAudit({
      actorId: actor.userId,
      action: "permission_denied",
      entity: "secure_messages",
      subjectClientId: clientId,
      detail: "attempted to send a message on another client's record",
    });
    return { status: "error", message: "You do not have permission to do that." };
  }

  // They could never read it, and would not be told it was there.
  if (isStaff(actor) && (await accountClosed(clientId))) {
    return { status: "error", message: "This client has closed their account, so they can't read messages here." };
  }

  const db = getDb();

  try {
    await db.insert(secureMessages).values({
      clientId,
      senderId: actor.userId,
      body,
    });
  } catch (err) {
    console.error("[messages] not saved", errorName(err));
    return { status: "error", message: "We couldn't send your message just now. Please try again." };
  }

  // Tell the other party a message is waiting. Without this the thread is only
  // discovered by chance, which defeats the point of having it.
  //
  // Deliberately fire-and-forget in effect: a message that saved must not be
  // reported as failed because the mail provider had a bad minute.
  try {
    if (isStaff(actor)) {
      const [client] = await db
        .select({ email: clients.email, notify: clients.emailRemindersEnabled })
        .from(clients)
        .where(eq(clients.id, clientId))
        .limit(1);

      // Honours the same preference as reminders. Someone who asked us not to
      // email them about appointments has not agreed to be emailed about
      // messages either — their reasons are the same reasons.
      if (client?.email && client.notify) {
        const notice = secureMessageNotice();
        const sent = await emailClient(clientId, notice);
        if (!sent.ok) console.error("[messages] client notification not sent:", sent.reason);
      }
    } else {
      // A client wrote to the service. Staff are told there is something to
      // read, never what it says.
      const notice = secureMessageNotice();
      const sent = await sendEmail({
        to: process.env.ENQUIRY_TO_EMAIL ?? brand.email,
        subject: "A client has sent you a message",
        text: notice.text,
        html: notice.html,
      });
      if (!sent.ok) console.error("[messages] staff notification not sent:", sent.reason);
    }
  } catch (err) {
    console.error("[messages] notification failed", err);
  }

  // Asked for on that phone, so not part of the choice about email.
  // The message is saved by now, so nothing here may make it look unsent.
  try {
    const them = isStaff(actor) ? [await clientSide(clientId)].filter((id) => id !== null && id !== undefined) : await phonesForClientMessage(clientId);
    await notifyPhones(them, "message");
  } catch (err) {
    console.error("[messages] phones not told", err instanceof Error ? err.name : "error");
  }

  await recordAudit({
    actorId: actor.userId,
    action: "create",
    entity: "secure_messages",
    subjectClientId: clientId,
    // The message body is deliberately not copied into the audit detail — the
    // access log records that a message was sent, not what it said.
    detail: "sent a secure message",
  });

  revalidatePath("/portal/messages");
  revalidatePath(`/admin/clients/${clientId}`);
  return { status: "ok", message: "Message sent." };
}

const clientSide = async (clientId: string) =>
  (await getDb().select({ userId: clients.userId }).from(clients).where(eq(clients.id, clientId)).limit(1))[0]?.userId ?? null;

/**
 * Mark the other party's messages in a conversation as read. For staff that is
 * the client's only: a colleague's message is unread until the client reads it.
 *
 * `upTo` is the newest message that was on their screen. Anything that arrived
 * after it has not been seen.
 */
export async function markMessagesRead(clientId: string, upTo?: string): Promise<void> {
  const actor = await getCurrentActor();
  if (!actor || !canAccessClient(actor, clientId)) return;
  const theirs = isStaff(actor) ? await clientSide(clientId) : null;
  if (isStaff(actor) && !theirs) return;

  await getDb()
    .update(secureMessages)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(secureMessages.clientId, clientId),
        theirs ? eq(secureMessages.senderId, theirs) : ne(secureMessages.senderId, actor.userId),
        isNull(secureMessages.readAt),
        upTo === undefined
          ? undefined
          : lte(secureMessages.sentAt, getDb().select({ at: secureMessages.sentAt }).from(secureMessages).where(and(eq(secureMessages.id, upTo), eq(secureMessages.clientId, clientId))))
      )
    );
}

export async function getConversation(clientId: string) {
  const actor = await getCurrentActor();
  if (!actor || !canAccessClient(actor, clientId)) return null;

  const db = getDb();
  const rows = await db
    .select({
      id: secureMessages.id,
      body: secureMessages.body,
      sentAt: secureMessages.sentAt,
      readAt: secureMessages.readAt,
      senderId: secureMessages.senderId,
      senderName: users.displayName,
    })
    .from(secureMessages)
    .leftJoin(users, eq(users.id, secureMessages.senderId))
    .where(eq(secureMessages.clientId, clientId))
    .orderBy(secureMessages.sentAt);

  await recordAudit({
    actorId: actor.userId,
    action: "view",
    entity: "secure_messages",
    subjectClientId: clientId,
    detail: "opened a secure conversation",
  });

  const theirs = isStaff(actor) ? await clientSide(clientId) : null;
  return rows.map((m) => ({
    id: m.id,
    body: m.body,
    sentAt: m.sentAt,
    readAt: m.readAt,
    fromMe: m.senderId === actor.userId,
    // For staff: which colleague wrote it, so their words are never taken for the client's.
    colleague: isStaff(actor) && m.senderId !== actor.userId && m.senderId !== theirs ? (m.senderName ?? "A colleague") : null,
  }));
}

/**
 * Turn appointment reminder emails on or off.
 *
 * The client's own decision, made in their own account. For someone whose
 * inbox may be monitored, an email from a wellbeing service is a disclosure
 * however carefully it is worded.
 */
export async function setEmailReminders(enabled: boolean): Promise<void> {
  const actor = await getCurrentActor();
  if (!actor?.clientId) return;

  const { clients } = await import("@/db/schema");
  await getDb()
    .update(clients)
    .set({ emailRemindersEnabled: enabled, updatedAt: new Date() })
    .where(eq(clients.id, actor.clientId));

  await recordAudit({
    actorId: actor.userId,
    action: "update",
    entity: "clients",
    subjectClientId: actor.clientId,
    detail: `email reminders ${enabled ? "enabled" : "disabled"} by the client`,
  });

  revalidatePath("/portal");
}
