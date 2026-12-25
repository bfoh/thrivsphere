import { addEnquiryNote, assignEnquiry, logEnquiryContact, sendEnquiryBookingLink, setEnquiryStatus } from "@/app/actions/enquiries";
import { describeAttribution } from "@/lib/attribution";
import { CONTACT_CHANNELS, EVENT_LABEL, QUEUE_STATUSES, categoryLabel, contactMethodLabel, statusLabel } from "@/lib/enquiry-rules";
import { appActor, idFrom, mobileRoute, notFound, oneOf, sent, submit, type WithId } from "@/lib/mobile/api";
import { getEnquiry } from "@/lib/queries/staff-enquiries";
import { dated } from "@/lib/staff-words";

/** One enquiry, as on its page in the back office. */
export const GET = mobileRoute<WithId>(async (_, context) => {
  await appActor();
  const found = await getEnquiry(await idFrom(context, "enquiry"));
  if (!found) throw notFound("enquiry");
  const { enquiry: e, history, attribution, callback, bookable, staff, practitioners } = found;
  return {
    reference: e.reference,
    name: e.name,
    about: categoryLabel(e.category),
    received: dated(e.createdAt),
    status: e.status,
    statusWords: statusLabel(e.status),
    clientId: e.clientId,
    email: e.email,
    phone: e.phone,
    facts: [
      ["Country", e.country],
      ["Prefers", contactMethodLabel(e.preferredContact) ?? "No preference"],
      callback ? ["Best times", e.preferredTimes] : ["Subject", e.subject],
      ...(callback ? [["18 or over", e.confirmedAdult ? "Yes" : "No"]] : []),
      ["Found us", describeAttribution(attribution)],
    ].filter((f): f is [string, string] => !!f[1]),
    message: e.message && { label: callback ? "Accessibility or communication needs" : "Message", words: e.message },
    statuses: QUEUE_STATUSES,
    channels: Object.entries(CONTACT_CHANNELS).map(([value, label]) => ({ value, label })),
    assignedTo: e.assignedTo ?? "",
    staff,
    /** Null when this isn't the kind of enquiry that leads to a consultation. */
    practitioners: bookable ? practitioners : null,
    history: history.map((h) => ({ id: h.id, kind: EVENT_LABEL[h.kind] ?? h.kind, words: h.detail, by: `${dated(h.createdAt)}, ${h.actorName || h.actorEmail || "the website"}` })),
  };
});

const DO = { status: setEnquiryStatus, assign: assignEnquiry, note: addEnquiryNote, contact: logEnquiryContact, link: sendEnquiryBookingLink };

export const POST = mobileRoute<WithId>(async (request, context) => {
  await appActor();
  const { what, ...values } = await sent(request);
  return submit(oneOf(DO, what), { ...values, enquiryId: await idFrom(context, "enquiry") });
});
