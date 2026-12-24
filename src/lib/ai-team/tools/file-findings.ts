import { eq } from "drizzle-orm";
import { z } from "zod";
import { aiReports, aiTaskContent, type AiFinding, type AiReportBody } from "@/db/schema";
import { TRIAL } from "../config";
import { REPORT, findingsProblems, type KeptReport, quoteOn } from "../reports";
import { retention } from "../rules";
import { CHECK_RULES, checkRule } from "./get-rules";
import { isPublicPage, listedPath, pagesRead } from "./public-pages";
import { defineTool } from "./types";

const FILED = "Filed. A person will read it. Nothing on the website has been changed. Now call submit_result with a short account.";

/**
 * File one findings report: passages on our own public pages that break a written rule, each
 * with a suggested rewording, for a person to act on.
 *
 * It changes no page. What it files is checked first: every page is one the task read, every
 * passage is on that page word for word, every rule is one of the written rules, and nothing in
 * it looks like personal details. The rule shown with a finding is the rule's own wording from
 * code, not the AI employee's.
 */
export const fileFindings = defineTool({
  key: "file_findings",
  label: "File a findings report",
  did: "Filed a findings report.",
  explains: "Lets it file a report of what it found on the public pages: the passage, the rule it breaks and a suggested rewording. It cannot change a page. A person decides what to do with each finding.",
  description:
    "Files your findings as one report for a person to read. Once per task. " +
    "List every page you checked, by its address. Each finding gives the page, the passage quoted exactly as the page has it, the key of the rule it breaks, and a suggested rewording. " +
    `A passage is at least ${REPORT.passageMin} and at most ${REPORT.passage} characters, and must come from a page you read in this task. ` +
    "If you found nothing, file it with an empty list of findings. If it is refused, you are told why: fix that and file it again.",
  input: z.object({
    title: z.string().trim().min(3).max(REPORT.title).describe("A short title, such as: Check of the pricing and services pages."),
    pagesChecked: z.array(z.string().trim().min(1).max(200)).min(1).max(REPORT.pages).describe("The address of every page you checked, as list_public_pages gives it."),
    findings: z
      .array(
        z.object({
          page: z.string().trim().min(1).max(200).describe("The page's address."),
          passage: z.string().trim().min(REPORT.passageMin).max(REPORT.passage).describe("The words on the page, exactly as they are there."),
          rule: z.string().trim().min(1).max(60).describe("The key of the rule it breaks, from get_rules."),
          suggestion: z.string().trim().min(3).max(REPORT.suggestion).describe("A rewording that keeps the meaning and follows the rules."),
        })
      )
      .max(REPORT.findings),
  }),
  reads: ["task"],
  changes: "files_report",
  loosest: "auto",
  limitPerTask: 1,
  finishes: "File exactly one findings report with file_findings. If it is refused, fix what it names and file it again.",
  async run({ db, now, task }, input) {
    // A call that was cut off after it saved leaves a report the task never heard about. Find it; never file a second.
    const [already] = await db.select({ id: aiReports.id }).from(aiReports).where(eq(aiReports.taskId, task.id)).limit(1);
    if (already) return { ok: true, text: "A report was already filed for this task. Now call submit_result with a short account.", resultRef: `ai_reports:${already.id}`, audit: { action: "view", entity: "ai_reports", entityId: already.id } };

    // An address is taken as the list has it, so "https://thrivsphere.org/pricing/" and "/pricing" are one page.
    const asListed = (given: string) => listedPath(given) ?? given;
    const unknown = [...new Set(input.findings.map((f) => f.rule).filter((key) => !checkRule(key)))];
    if (unknown.length) {
      return { ok: false, code: "findings_refused", text: `The report was not filed. "${unknown[0].slice(0, 40)}" is not the key of a rule. The keys are: ${CHECK_RULES.map((r) => r.key).join(", ")}.` };
    }
    const pagesChecked = [...new Set(input.pagesChecked.map(asListed))];
    // The rule is stored in its own words, as they stood when the report was filed.
    const findings: AiFinding[] = input.findings.map((f) => ({ page: asListed(f.page), passage: f.passage, rule: checkRule(f.rule)!.title, suggestion: f.suggestion }));

    const read = await pagesRead(db, task.id);
    // What is kept is the page's own wording for each passage, not what was typed: the report says these words were on the page.
    // It is put in before the checks, so they run on the words that will be shown.
    for (const f of findings) f.passage = quoteOn(f.passage, read.find((p) => p.path === f.page)?.text ?? "") ?? f.passage;
    const problems = findingsProblems({ title: input.title, pagesChecked, findings }, read, isPublicPage);
    if (problems.length) return { ok: false, code: "findings_refused", text: `The report was not filed. ${problems.slice(0, 8).join(" ")}` };

    const body: AiReportBody = { kind: "findings", pagesChecked, findings };
    // A test run: every check above has run, and the report is kept with the run instead of being filed.
    // The AI employee is told the same as when a report is filed, so it behaves as it would in a real task.
    if (task.dryRun) {
      const kept: KeptReport = { report: { kind: "findings", title: input.title, body } };
      await db.insert(aiTaskContent).values({ taskId: task.id, kind: TRIAL.content, body: JSON.stringify(kept), purgeAfter: retention(now()).contentPurgeAfter, createdAt: now() });
      return { ok: true, text: FILED, resultRef: `${TRIAL.ref}:${task.id}` };
    }

    // One report for a task: the table allows no second, so a call that runs twice files once.
    const [filed] = await db
      .insert(aiReports)
      .values({ taskId: task.id, employeeId: task.employeeId, kind: "findings", title: input.title, body, forUser: task.setBy, createdAt: now() })
      .onConflictDoNothing({ target: aiReports.taskId })
      .returning({ id: aiReports.id });
    const id = filed?.id ?? (await db.select({ id: aiReports.id }).from(aiReports).where(eq(aiReports.taskId, task.id)).limit(1))[0]?.id;
    if (!id) throw new Error("report not saved");
    return { ok: true, text: FILED, resultRef: `ai_reports:${id}`, audit: { action: "create", entity: "ai_reports", entityId: id } };
  },
});
