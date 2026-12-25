import "server-only";

import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { clients, secureMessages } from "@/db/schema";

/**
 * Every client conversation, those waiting for an answer first.
 *
 * Who and when only: what was said is read in the conversation itself, where
 * opening it is logged against that client. A message is waiting when the
 * client wrote it, nobody has opened it in the app, and nobody has written
 * back since. The website shows a thread without marking it read.
 */
export async function listConversations() {
  const fromClient = sql`${secureMessages.senderId} = ${clients.userId}`;
  const lastReply = sql`max(${secureMessages.sentAt}) filter (where not (${fromClient}))`;
  const lastUnread = sql`max(${secureMessages.sentAt}) filter (where ${fromClient} and ${secureMessages.readAt} is null)`;
  const last = sql<string>`max(${secureMessages.sentAt})`;
  const rows = await getDb()
    .select({
      clientId: clients.id,
      name: clients.preferredName,
      last,
      waiting: sql<boolean>`coalesce(${lastUnread} > coalesce(${lastReply}, '-infinity'::timestamptz), false)`,
    })
    .from(secureMessages)
    .innerJoin(clients, eq(clients.id, secureMessages.clientId))
    .groupBy(clients.id, clients.preferredName, clients.userId)
    .orderBy(sql`${last} desc`)
    .limit(200);
  const all = rows.map((r) => ({ ...r, last: new Date(r.last) }));
  return [...all.filter((r) => r.waiting), ...all.filter((r) => !r.waiting)];
}
