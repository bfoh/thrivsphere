import { eq } from "drizzle-orm";
import { z } from "zod";
import { aiReports, aiTaskContent, type AiReportBody } from "@/db/schema";
import { TRIAL } from "../config";
import { REPORT, figuresUsed, summaryProblems, type KeptReport } from "../reports";
import { retention } from "../rules";
import { totalsHanded } from "./business-totals";
import { defineTool } from "./types";

const FILED = "Filed. The person who gave the task will read it. Now call submit_result with a short account.";

/**
 * File one summary of the business, for the person who gave the task.
 *
 * The AI employee never types a number. It writes text with references such as
 * {{sessions.delivered.2026-12}}, and the system puts in its own value, the one it handed over in
 * this task. Text with a number outside a reference is refused, and so is a reference to anything
 * that was not handed over. The summary is stored as written, with each figure it uses kept
 * beside it as it stood: its value, what it counts and where it came from.
 */
export const fileSummary = defineTool({
  key: "file_summary",
  label: "File a summary",
  did: "Filed a summary.",
  explains: "Lets it file a written summary for the person who gave the task. It cannot type a figure: every number in the summary is put in by the system from its own totals, and is listed under it with where it came from.",
  description:
    "Files your summary for the person who gave the task. Once per task. " +
    "Give a title in plain words, and a few short sections, each with a heading and its text. " +
    "Wherever a figure, a month or a date belongs, write its reference in double curly brackets, exactly as get_business_totals gave it, such as {{period.last.label}}. The system puts the value in. " +
    "Never write a number yourself, in digits or in words (two, twenty, half, double), and no percent sign: the summary is refused if you do. Where you have no figure, say only more, fewer or the same. " +
    "If it is refused, you are told why: fix that and file it again.",
  input: z.object({
    title: z.string().trim().min(3).max(REPORT.title).describe("A short title in plain words, with no number or month in it, such as: Monthly summary."),
    sections: z
      .array(
        z.object({
          heading: z.string().trim().min(1).max(REPORT.heading),
          text: z.string().trim().min(1).max(REPORT.section).describe("Plain text. Every figure, month and date is a reference in double curly brackets."),
        })
      )
      .min(1)
      .max(REPORT.sections),
  }),
  reads: ["task"],
  changes: "files_report",
  loosest: "auto",
  forSetter: true,
  limitPerTask: 1,
  finishes: "File exactly one summary with file_summary. If it is refused, fix what it names and file it again.",
  async run({ db, now, task }, input) {
    // A call that was cut off after it saved leaves a report the task never heard about. Find it; never file a second.
    const [already] = await db.select({ id: aiReports.id }).from(aiReports).where(eq(aiReports.taskId, task.id)).limit(1);
    if (already) return { ok: true, text: "A summary was already filed for this task. Now call submit_result with a short account.", resultRef: `ai_reports:${already.id}`, audit: { action: "view", entity: "ai_reports", entityId: already.id } };

    const handed = await totalsHanded(db, task.id);
    if (!Object.keys(handed).length) return { ok: false, code: "no_totals", text: "The summary was not filed. You have not been handed any totals in this task. Call get_business_totals first, and write the summary around what it gives you." };

    const problems = summaryProblems(input, handed);
    if (problems.length) return { ok: false, code: "summary_refused", text: `The summary was not filed. ${problems.slice(0, 8).join(" ")}` };

    const body: AiReportBody = { kind: "summary", sections: input.sections, figures: figuresUsed(input.sections, handed) };
    // A test run: every check above has run, and the summary is kept with the run instead of being filed.
    if (task.dryRun) {
      const kept: KeptReport = { report: { kind: "summary", title: input.title, body } };
      await db.insert(aiTaskContent).values({ taskId: task.id, kind: TRIAL.content, body: JSON.stringify(kept), purgeAfter: retention(now()).contentPurgeAfter, createdAt: now() });
      return { ok: true, text: FILED, resultRef: `${TRIAL.ref}:${task.id}` };
    }

    // One report for a task: the table allows no second, so a call that runs twice files once.
    const [filed] = await db
      .insert(aiReports)
      .values({ taskId: task.id, employeeId: task.employeeId, kind: "summary", title: input.title, body, forUser: task.setBy, createdAt: now() })
      .onConflictDoNothing({ target: aiReports.taskId })
      .returning({ id: aiReports.id });
    const id = filed?.id ?? (await db.select({ id: aiReports.id }).from(aiReports).where(eq(aiReports.taskId, task.id)).limit(1))[0]?.id;
    if (!id) throw new Error("summary not saved");
    return { ok: true, text: FILED, resultRef: `ai_reports:${id}`, audit: { action: "create", entity: "ai_reports", entityId: id } };
  },
});
