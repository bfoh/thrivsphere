import { markMessagesRead } from "@/app/actions/messages";
import { appStaff, idFrom, idIn, mobileRoute, sent, type WithId } from "@/lib/mobile/api";

/** The conversation has been on an unlocked screen, down to this message. */
export const POST = mobileRoute<WithId>(async (request, context) => {
  const id = await idFrom(context, "client");
  await appStaff("client:read:any", { entity: "clients", entityId: id, subjectClientId: id, action: "view", detail: "read messages, in the phone app" });
  await markMessagesRead(id, idIn((await sent(request)).upTo, "message"));
  return { status: "ok" };
});
