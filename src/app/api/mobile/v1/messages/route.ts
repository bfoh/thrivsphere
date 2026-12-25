import { getConversation, markMessagesRead, sendSecureMessage } from "@/app/actions/messages";
import { appClient, mobileRoute, sent, submit } from "@/lib/mobile/api";

/** The client's conversation with the team. Reading it marks it read, as on /portal/messages. */
export const GET = mobileRoute(async () => {
  const { clientId } = await appClient();
  const messages = (await getConversation(clientId)) ?? [];
  await markMessagesRead(clientId);
  return { messages: messages.map((m) => ({ id: m.id, body: m.body, sentAt: m.sentAt.toISOString(), fromMe: m.fromMe, read: !!m.readAt })) };
});

export const POST = mobileRoute(async (request) => {
  const { clientId } = await appClient();
  const { body } = await sent(request);
  return submit(sendSecureMessage, { clientId, body });
});
