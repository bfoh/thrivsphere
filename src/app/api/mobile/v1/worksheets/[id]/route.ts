import { saveWorksheetAnswers } from "@/app/actions/worksheets";
import { fmtDateTime } from "@/components/forms/format";
import { answersToRaw } from "@/lib/forms/answers";
import { getTemplate } from "@/lib/forms/registry";
import { appClient, idFrom, mobileRoute, notFound, sent, submit, type WithId } from "@/lib/mobile/api";
import { getMyWorksheet } from "@/lib/queries/worksheets";

/** One worksheet: its questions, which are plain data, and the client's answers so far. */
export const GET = mobileRoute<WithId>(async (_, context) => {
  const { clientId } = await appClient();
  const w = await getMyWorksheet(clientId, await idFrom(context, "worksheet"));
  const template = w && getTemplate(w.templateKey, w.templateVersion);
  if (!w || !template) throw notFound("worksheet");
  const open = w.status === "assigned" || w.status === "in_progress";
  return {
    template,
    answers: answersToRaw(template, w.answers),
    revision: w.revision,
    note: w.note,
    open,
    sent: open
      ? null
      : `You sent this on ${fmtDateTime(w.submittedAt)}. ${w.status === "reviewed" ? "Your practitioner has read it." : "Your practitioner will read it and talk it through with you."}`,
  };
});

export const POST = mobileRoute<WithId>(async (request, context) => {
  await appClient();
  const { intent, revision, answers } = await sent(request);
  const named = answers && typeof answers === "object" && !Array.isArray(answers) ? answers : {};
  return submit(saveWorksheetAnswers, { ...named, assignmentId: await idFrom(context, "worksheet"), intent, revision });
});
