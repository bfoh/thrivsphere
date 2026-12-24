import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { aiEmployees, aiReports, aiTasks, users, type AiReportBody } from "@/db/schema";
import { handedFigures } from "./figures-access";
import { nameOf } from "./person-name";
import { isKeptReport } from "./reports";
import { trialContent } from "./results";

/**
 * What the report page reads, and where a task's page sends a person to read a report.
 *
 * A report is opened by its own id. A trial files nothing, so what it would have filed is opened
 * by the id of the trial's task, for as long as that is kept.
 */

/** Where a result can be opened, and what a person should know about it. */
export type ResultLink = { href: string; label: string; note?: string };

const NOTE = {
  findings: "Nothing on the website has been changed. A person decides what to do about each finding.",
  summary: "Every figure in it was put in by the system, and is listed under it with where it came from.",
} as const;

/** Where a filed report, or what a trial would have filed, can be opened. Null when there is nothing to open. */
export async function reportLink(result: { kind: "report" | "trial"; id: string }): Promise<ResultLink | null> {
  const db = getDb();
  if (result.kind === "report") {
    const [report] = await db.select({ id: aiReports.id, kind: aiReports.kind }).from(aiReports).where(eq(aiReports.id, result.id)).limit(1);
    if (!report) return null;
    return report.kind === "summary" ? { href: `/admin/ai-team/reports/${report.id}`, label: "Open the summary", note: NOTE.summary } : { href: `/admin/ai-team/reports/${report.id}`, label: "Open the findings", note: NOTE.findings };
  }
  const kept = await trialContent(db, result.id);
  return isKeptReport(kept) ? { href: `/admin/ai-team/reports/${result.id}`, label: kept.report.kind === "summary" ? "Open the summary it would have filed" : "Open the findings it would have filed" } : null;
}

export type ReportView = {
  /** The report's id, or for a trial the id of its task. */
  id: string;
  /** A trial: this was checked and kept with its task, not filed. */
  trial: boolean;
  kind: "findings" | "summary";
  title: string;
  body: AiReportBody;
  employee: string;
  taskId: string;
  taskTitle: string;
  /** The person it was written for: whoever gave the task. */
  forUser: string | null;
  forName: string | null;
  createdAt: Date;
  readAt: Date | null;
  /**
   * It holds the business's figures, or was written in a task that was handed them: a summary
   * always, and any other report whose task read the figures. It is for the person it was written
   * for and for whoever may manage the AI team.
   */
  figures: boolean;
};

/** One report as the page shows it. Null when there is none with that id. */
export async function reportView(id: string): Promise<ReportView | null> {
  const db = getDb();
  const [filed] = await db
    .select({ report: aiReports, employee: aiEmployees.name, taskTitle: aiTasks.title, forName: nameOf(users), handedFigures: handedFigures(aiTasks.id) })
    .from(aiReports)
    .innerJoin(aiTasks, eq(aiTasks.id, aiReports.taskId))
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiReports.employeeId))
    .leftJoin(users, eq(users.id, aiReports.forUser))
    .where(eq(aiReports.id, id))
    .limit(1);
  if (filed) {
    const { report } = filed;
    if ((report.kind !== "findings" && report.kind !== "summary") || report.body?.kind !== report.kind) return null;
    return { id: report.id, trial: false, kind: report.kind, title: report.title, body: report.body, employee: filed.employee, taskId: report.taskId, taskTitle: filed.taskTitle, forUser: report.forUser, forName: filed.forName, createdAt: report.createdAt, readAt: report.readAt, figures: report.kind === "summary" || filed.handedFigures };
  }

  // Nothing filed under that id. It may be the task of a trial, which kept what it would have filed.
  const [task] = await db
    .select({ id: aiTasks.id, title: aiTasks.title, setBy: aiTasks.setBy, createdAt: aiTasks.createdAt, employee: aiEmployees.name, forName: nameOf(users), handedFigures: handedFigures(aiTasks.id) })
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .leftJoin(users, eq(users.id, aiTasks.setBy))
    .where(and(eq(aiTasks.id, id), eq(aiTasks.dryRun, true)))
    .limit(1);
  if (!task) return null;
  const kept = await trialContent(db, task.id);
  if (!isKeptReport(kept)) return null;
  return { id: task.id, trial: true, kind: kept.report.kind, title: kept.report.title, body: kept.report.body, employee: task.employee, taskId: task.id, taskTitle: task.title, forUser: task.setBy, forName: task.forName, createdAt: task.createdAt, readAt: null, figures: kept.report.kind === "summary" || task.handedFigures };
}

/** The reports written for one person that they have not opened yet, newest first. */
export function unreadReports(userId: string) {
  return getDb()
    .select({ id: aiReports.id, kind: aiReports.kind, title: aiReports.title, employee: aiEmployees.name, createdAt: aiReports.createdAt })
    .from(aiReports)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiReports.employeeId))
    .where(and(eq(aiReports.forUser, userId), isNull(aiReports.readAt)))
    .orderBy(desc(aiReports.createdAt))
    .limit(10);
}

/** How many reports written for one person they have not opened yet. Shown beside "Reports" in the area's own menu. */
export async function unreadReportCount(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(aiReports)
    .where(and(eq(aiReports.forUser, userId), isNull(aiReports.readAt)));
  return row?.n ?? 0;
}

/** Most reports the list shows. */
export const REPORTS_SHOWN = 200;

/**
 * Every report that was filed, newest first. A trial files nothing, so none is here.
 *
 * A summary holds figures about the business, and so may any report whose task was handed them.
 * Each is for the person it was written for and for whoever may manage the AI team. Everyone else
 * sees that it exists, without its title.
 */
export async function reportList(viewer: { userId: string; mayManage: boolean }) {
  const rows = await getDb()
    .select({
      id: aiReports.id,
      kind: aiReports.kind,
      title: aiReports.title,
      employee: aiEmployees.name,
      taskId: aiReports.taskId,
      forUser: aiReports.forUser,
      forName: nameOf(users),
      createdAt: aiReports.createdAt,
      readAt: aiReports.readAt,
      handedFigures: handedFigures(aiReports.taskId),
    })
    .from(aiReports)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiReports.employeeId))
    .leftJoin(users, eq(users.id, aiReports.forUser))
    .orderBy(desc(aiReports.createdAt))
    .limit(REPORTS_SHOWN + 1);
  return rows.map(({ title, handedFigures: handed, ...row }) => {
    const mayRead = (row.kind !== "summary" && !handed) || viewer.mayManage || row.forUser === viewer.userId;
    return { ...row, mayRead, title: mayRead ? title : null, mine: row.forUser === viewer.userId };
  });
}

/** The person a report was written for has opened it. Recorded once. */
export async function markReportRead(id: string, userId: string, now: Date): Promise<void> {
  await getDb()
    .update(aiReports)
    .set({ readAt: now })
    .where(and(eq(aiReports.id, id), eq(aiReports.forUser, userId), isNull(aiReports.readAt)));
}
