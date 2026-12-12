import { and, eq } from "drizzle-orm";
import { can, type Actor } from "@/lib/authz";
import { mailMailboxAccess, mailSharedMailboxes } from "@/db/schema/mail";
import { MailError } from "./errors";
import { findConnection, type Connection, type Db } from "./token-manager";

/**
 * Who may open which mailbox.
 *
 * The browser names a mailbox as "personal" or by a shared mailbox's id, and
 * never by address. "personal" always means the signed-in person's own
 * connection: there is no value that leads to someone else's.
 *
 * A shared mailbox needs three things at once: an active staff account, a
 * grant here, and (checked by Lark on every call, because the call carries the
 * person's own token) membership of the mailbox in Lark.
 */
export const PERSONAL = "personal";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export type Mailbox = {
  /** "personal" or a shared mailbox's id. */
  key: string;
  shared: boolean;
  address: string;
  name: string;
  /** How Lark is asked for it. */
  larkId: string;
  connection: Connection;
};

export async function resolveMailbox(db: Db, actor: Actor, key: string): Promise<Mailbox> {
  if (!can(actor, "mail:use")) throw new MailError("no_access", "You do not have permission to use mail.");
  if (key !== PERSONAL && !isUuid(key)) throw new MailError("no_access", "You don't have access to this mailbox.");

  const [connection, shared] = await Promise.all([
    findConnection(db, actor.userId),
    key === PERSONAL
      ? null
      : db
          .select({ id: mailSharedMailboxes.id, address: mailSharedMailboxes.address, name: mailSharedMailboxes.name })
          .from(mailMailboxAccess)
          .innerJoin(mailSharedMailboxes, eq(mailSharedMailboxes.id, mailMailboxAccess.mailboxId))
          .where(and(eq(mailMailboxAccess.mailboxId, key), eq(mailMailboxAccess.userId, actor.userId)))
          .limit(1)
          .then((rows) => rows[0] ?? null),
  ]);

  // The same answer for a mailbox that doesn't exist and one that isn't theirs.
  if (key !== PERSONAL && !shared) throw new MailError("no_access", "You don't have access to this mailbox.");
  if (!connection) throw new MailError("not_connected", "Connect your Lark Mail account first.");
  if (connection.status !== "active") throw new MailError("reconnect", "Your Lark sign-in has ended. Please reconnect.");

  return shared
    ? { key: shared.id, shared: true, address: shared.address, name: shared.name, larkId: shared.address, connection }
    : { key: PERSONAL, shared: false, address: connection.address, name: connection.displayName || connection.address, larkId: "me", connection };
}

export type MailboxSummary = { key: string; shared: boolean; address: string; name: string };

/** The mailboxes this person may open, their own first. */
export async function listMailboxes(db: Db, actor: Actor): Promise<{ connection: Connection | null; mailboxes: MailboxSummary[] }> {
  if (!can(actor, "mail:use")) return { connection: null, mailboxes: [] };
  const [connection, shared] = await Promise.all([
    findConnection(db, actor.userId),
    db
      .select({ key: mailSharedMailboxes.id, address: mailSharedMailboxes.address, name: mailSharedMailboxes.name })
      .from(mailMailboxAccess)
      .innerJoin(mailSharedMailboxes, eq(mailSharedMailboxes.id, mailMailboxAccess.mailboxId))
      .where(eq(mailMailboxAccess.userId, actor.userId))
      .orderBy(mailSharedMailboxes.name),
  ]);
  if (!connection) return { connection, mailboxes: [] };
  return {
    connection,
    mailboxes: [
      { key: PERSONAL, shared: false, address: connection.address, name: connection.displayName || connection.address },
      ...shared.map((s) => ({ ...s, shared: true })),
    ],
  };
}
