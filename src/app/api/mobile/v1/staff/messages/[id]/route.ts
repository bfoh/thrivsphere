import { eq } from "drizzle-orm";
import { getConversation, markMessagesRead, sendSecureMessage } from "@/app/actions/messages";
import { getDb } from "@/db";
import { clients } from "@/db/schema";
import { appStaff, idFrom, mobileRoute, notFound, sent, submit, type WithId } from "@/lib/mobile/api";

const guard = (clientId: string) => ({ entity: "clients", entityId: clientId, subjectClientId: clientId, action: "view" as const, detail: "messages, in the phone app" });

/** One client's conversation, as at the foot of their record. Opening it here marks it read. */
export const GET = mobileRoute<WithId>(async (_, context) => {
  const id = await idFrom(context, "client");
  await appStaff("client:read:any", guard(id));
  const [client] = await getDb().select({ name: clients.preferredName }).from(clients).where(eq(clients.id, id)).limit(1);
  if (!client) throw notFound("client");
  const messages = (await getConversation(id)) ?? [];
  await markMessagesRead(id);
  return {
    name: client.name,
    messages: messages.map((m) => ({ id: m.id, body: m.body, sentAt: m.sentAt.toISOString(), fromMe: m.fromMe, colleague: m.colleague, read: !!m.readAt })),
  };
});

export const POST = mobileRoute<WithId>(async (request, context) => {
  const id = await idFrom(context, "client");
  await appStaff("client:read:any", guard(id));
  const [client] = await getDb().select({ id: clients.id }).from(clients).where(eq(clients.id, id)).limit(1);
  if (!client) throw notFound("client");
  const { body } = await sent(request);
  return submit(sendSecureMessage, { clientId: id, body });
});
