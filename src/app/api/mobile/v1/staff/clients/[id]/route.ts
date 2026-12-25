import { kindLabel } from "@/lib/allocation";
import { shortDate } from "@/lib/availability-view";
import { ukDate } from "@/lib/dashboard";
import { STAFF_LIMITS, answerLabel, methodLabel } from "@/lib/emergency-contact";
import { appActor, idFrom, mobileRoute, notFound, type WithId } from "@/lib/mobile/api";
import { getClientSummary } from "@/lib/queries/client-summary";
import { formatAppointment } from "@/lib/slot-groups";
import { statusWords } from "@/lib/staff-words";
import { outcomeLabel } from "@/lib/suitability-rules";

/** The top of a client's record and how to reach them. The rest is on the website. */
export const GET = mobileRoute<WithId>(async (_, context) => {
  await appActor();
  const s = await getClientSummary(await idFrom(context, "client"), new Date());
  if (!s) throw notFound("client");
  const { client: c, emergency: e } = s;
  const facts = (rows: [string, string | null | undefined][]) => rows.filter((r): r is [string, string] => !!r[1]);
  return {
    name: c.preferredName,
    status: statusWords(c.status),
    closed: s.closed,
    flagged: s.flaggedAt && shortDate(ukDate(s.flaggedAt)),
    concerns: s.openConcerns,
    outcome: s.outcome ? outcomeLabel(s.outcome) : "Not recorded yet",
    next: s.next ? `${formatAppointment(s.next.startsAt)}, ${kindLabel(s.next.kind)}` : "None booked",
    sessionsLeft: s.sessionsLeft,
    pronouns: c.pronouns,
    email: c.email,
    phone: c.phone,
    safeByPhone: c.safeToContactByPhone,
    contactNotes: c.contactNotes,
    emergency: !e
      ? { hidden: true }
      : !e.contact
        ? { answer: answerLabel(e.status) }
        : {
            phone: e.contact.phone,
            facts: facts([
              ["Name", e.contact.name],
              ["Relation", e.contact.relationship],
              ["Other way", e.contact.alt],
              ["Country", e.contact.country],
              ["Time zone", e.contact.timeZone],
              ["Prefers", methodLabel(e.contact.method, e.contact.methodOther)],
              ["Told", e.contact.informed ? "Yes, where practicable" : "Not confirmed"],
            ]),
            limits: STAFF_LIMITS,
          },
  };
});
