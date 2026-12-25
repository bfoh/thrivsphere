import { appStaff, mobileRoute } from "@/lib/mobile/api";
import { listConversations } from "@/lib/queries/staff-messages";
import { dated } from "@/lib/staff-words";

/** Every client conversation: who, when, and whether it is waiting for an answer. */
export const GET = mobileRoute(async () => {
  await appStaff("client:read:any", { entity: "secure_messages", action: "view", detail: "viewed the list of conversations in the phone app" });
  return { conversations: (await listConversations()).map((c) => ({ clientId: c.clientId, name: c.name, waiting: c.waiting, last: dated(c.last) })) };
});
