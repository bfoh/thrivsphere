import { markMessagesRead } from "@/app/actions/messages";
import { appClient, idIn, mobileRoute, sent } from "@/lib/mobile/api";

/** The conversation has been on an unlocked screen, down to this message. */
export const POST = mobileRoute(async (request) => {
  const { clientId } = await appClient();
  await markMessagesRead(clientId, idIn((await sent(request)).upTo, "message"));
  return { status: "ok" };
});
