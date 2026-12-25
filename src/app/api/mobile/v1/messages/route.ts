import { getConversation, sendSecureMessage } from "@/app/actions/messages";
import { appClient, mobileRoute, sent, submit } from "@/lib/mobile/api";

/** The client's conversation with the team. Fetching it marks nothing: the app says when it has been seen, at ./read. */
export const GET = mobileRoute(async () => {
  const { clientId } = await appClient();
  const messages = (await getConversation(clientId)) ?? [];
  return { messages: messages.map((m) => ({ id: m.id, body: m.body, sentAt: m.sentAt.toISOString(), fromMe: m.fromMe, read: !!m.readAt })) };
});

export const POST = mobileRoute(async (request) => {
  const { clientId } = await appClient();
  const { body } = await sent(request);
  return submit(sendSecureMessage, { clientId, body });
});
