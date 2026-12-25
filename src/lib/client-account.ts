import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { clients, users } from "@/db/schema";
import { sendEmail, type SendResult } from "@/lib/email";

/** Whether this client has closed their account. Their record outlives it. */
export async function accountClosed(clientId: string): Promise<boolean> {
  const [row] = await getDb().select({ status: users.status }).from(clients).innerJoin(users, eq(users.id, clients.userId)).where(eq(clients.id, clientId)).limit(1);
  return row?.status === "deleted";
}

/**
 * Email a client. Every email to a client goes through here, receipts too:
 * someone who closes their account is told that all emails stop.
 *
 * Whether they have turned appointment emails off is for the caller to ask.
 */
export async function emailClient(clientId: string, email: { subject: string; text: string; html?: string }): Promise<SendResult> {
  const [row] = await getDb().select({ to: clients.email, status: users.status }).from(clients).innerJoin(users, eq(users.id, clients.userId)).where(eq(clients.id, clientId)).limit(1);
  if (!row) return { ok: false, reason: "no such client" };
  if (row.status === "deleted") return { ok: false, reason: "the account is closed" };
  return sendEmail({ to: row.to, subject: email.subject, text: email.text, html: email.html });
}
