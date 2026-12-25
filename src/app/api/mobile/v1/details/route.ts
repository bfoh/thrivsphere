import { eq } from "drizzle-orm";
import { saveEmergencyContact } from "@/app/actions/emergency-contact";
import { getDb } from "@/db";
import { clients } from "@/db/schema";
import { ANSWERS, EXPLANATION, HEADING, INFORMED_ACK, LIMITS, METHODS, NOT_ENTITLED, RELATIONSHIPS } from "@/lib/emergency-contact";
import { appClient, mobileRoute, sent, submit } from "@/lib/mobile/api";
import { getEmergencyContact } from "@/lib/queries/emergency-contact";

/** The client's emergency contact and email choice, as on /portal/details and /portal. */
export const GET = mobileRoute(async () => {
  const { clientId } = await appClient();
  const [ec, [me]] = await Promise.all([
    getEmergencyContact(clientId),
    getDb().select({ reminders: clients.emailRemindersEnabled }).from(clients).where(eq(clients.id, clientId)).limit(1),
  ]);
  return {
    reminders: me?.reminders ?? true,
    contact: {
      answer: ec?.status ?? "",
      name: ec?.name ?? "",
      relationship: ec?.relationship ?? "",
      phone: ec?.phone ?? "",
      alt: ec?.alt ?? "",
      country: ec?.country ?? "",
      timeZone: ec?.timeZone ?? "",
      method: ec?.method ?? "",
      methodOther: ec?.methodOther ?? "",
    },
    words: { heading: HEADING, explanation: EXPLANATION, notEntitled: NOT_ENTITLED, limits: LIMITS, informed: INFORMED_ACK, answers: ANSWERS, methods: METHODS, relationships: RELATIONSHIPS },
  };
});

export const POST = mobileRoute(async (request) => {
  await appClient();
  // `from` would send a browser back to booking. The app goes back by itself.
  return submit(saveEmergencyContact, { ...(await sent(request)), from: "" });
});
