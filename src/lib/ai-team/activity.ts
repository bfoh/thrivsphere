import { and, asc, desc, eq, gte, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { aiEmployees, aiTasks, aiUsage, auditLog, blogPostVersions, blogPosts, users } from "@/db/schema";
import { zonedTimeToUtc } from "../time";
import { draftCounts, spendByWeek, weekKeys } from "./activity-lines";
import { LEDGER_FEATURE } from "./config";
import type { Db } from "./context";
import { nameOf } from "./person-name";
import { monthStart } from "./rules";

/**
 * What the "Activity and cost" page reads: what each AI employee has cost, the team's spending
 * week by week, and the log of what AI employees and the people working with them did. Nothing
 * here changes anything.
 */

const n = sql<number>`count(*)::int`;
const micro = sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint`;
/** The team's own rows in the ledger that holds all of the app's AI use. */
const teamLedger = eq(aiUsage.feature, LEDGER_FEATURE);

/**
 * Every AI employee with its tasks and what it has cost. The task counts leave out trials and
 * runs of saved tests, which are not work anyone was given; the spending includes them, because
 * they were paid for.
 */
export async function costTable(db: Db, now: Date) {
  const employees = await db
    .select({ id: aiEmployees.id, name: aiEmployees.name, status: aiEmployees.status, monthlyBudgetCents: aiEmployees.monthlyBudgetCents })
    .from(aiEmployees)
    .orderBy(asc(aiEmployees.createdAt));
  if (!employees.length) return [];

  const [tasks, month, all, finished] = await Promise.all([
    db
      .select({ employeeId: aiTasks.employeeId, given: n, done: sql<number>`(count(*) filter (where ${aiTasks.state} = 'done'))::int` })
      .from(aiTasks)
      .where(eq(aiTasks.dryRun, false))
      .groupBy(aiTasks.employeeId),
    db
      .select({ employeeId: aiUsage.aiEmployeeId, micro })
      .from(aiUsage)
      .where(and(teamLedger, isNotNull(aiUsage.aiEmployeeId), gte(aiUsage.createdAt, monthStart(now))))
      .groupBy(aiUsage.aiEmployeeId),
    db.select({ employeeId: aiUsage.aiEmployeeId, micro }).from(aiUsage).where(and(teamLedger, isNotNull(aiUsage.aiEmployeeId))).groupBy(aiUsage.aiEmployeeId),
    // What its finished tasks cost: the session and any research, for tasks that ended done and were not trials.
    db
      .select({ employeeId: aiTasks.employeeId, micro })
      .from(aiUsage)
      .innerJoin(aiTasks, eq(aiTasks.id, aiUsage.aiTaskId))
      .where(and(eq(aiTasks.state, "done"), eq(aiTasks.dryRun, false)))
      .groupBy(aiTasks.employeeId),
  ]);
  const of = <T extends { employeeId: string | null }>(list: T[], id: string) => list.find((row) => row.employeeId === id);

  return employees.map((e) => {
    const done = of(tasks, e.id)?.done ?? 0;
    return {
      ...e,
      given: of(tasks, e.id)?.given ?? 0,
      done,
      monthMicroUsd: Number(of(month, e.id)?.micro ?? 0),
      allMicroUsd: Number(of(all, e.id)?.micro ?? 0),
      /** What one finished task has cost on average, in millionths of a dollar. Null until one has finished. */
      eachMicroUsd: done ? Math.round(Number(of(finished, e.id)?.micro ?? 0) / done) : null,
    };
  });
}
export type CostRow = Awaited<ReturnType<typeof costTable>>[number];

/** What the AI team spent in each of the last `weeks` weeks, oldest first. Weeks are the UK's, Monday to Sunday. */
export async function weeklySpend(db: Db, now: Date, weeks = 12) {
  const from = zonedTimeToUtc(weekKeys(now, weeks)[0], "00:00", "Europe/London");
  // One row for each session and each research step: few enough to add up here, which keeps the weeks exactly the UK's.
  const rows = await db.select({ at: aiUsage.createdAt, microUsd: aiUsage.costMicroUsd }).from(aiUsage).where(and(teamLedger, gte(aiUsage.createdAt, from)));
  return spendByWeek(
    rows.map((row) => ({ at: row.at, microUsd: Number(row.microUsd) })),
    now,
    weeks
  );
}

/** The records a person's action in the AI team area is logged against. */
const AREA = ["ai_settings", "ai_employees", "ai_tasks", "ai_requests", "ai_lessons", "ai_test_cases", "ai_duties", "ai_reports", "ai_notes"];

/**
 * The log, newest first: everything an AI employee did, and everything a person did in the AI team
 * area other than looking. For one AI employee: what it did, and what people did to it or to its tasks.
 */
export function activity(db: Db, o: { employeeId?: string; limit?: number } = {}) {
  const taskIsThis = and(eq(auditLog.entity, "ai_tasks"), sql`${aiTasks.id}::text = ${auditLog.entityId}`);
  const about = o.employeeId
    ? or(eq(auditLog.aiEmployeeId, o.employeeId), and(eq(auditLog.entity, "ai_employees"), eq(auditLog.entityId, o.employeeId)), eq(aiTasks.employeeId, o.employeeId))
    : undefined;
  return db
    .select({
      id: auditLog.id,
      at: auditLog.createdAt,
      action: auditLog.action,
      detail: auditLog.detail,
      byPerson: sql<boolean>`${auditLog.actorId} is not null`,
      person: nameOf(users),
      byEmployee: sql<boolean>`${auditLog.aiEmployeeId} is not null`,
      employee: aiEmployees.name,
      /** The task the row is about, where it is about one that still exists. */
      taskId: aiTasks.id,
      taskTitle: aiTasks.title,
      trial: aiTasks.dryRun,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorId))
    .leftJoin(aiEmployees, eq(aiEmployees.id, auditLog.aiEmployeeId))
    .leftJoin(aiTasks, taskIsThis)
    .where(and(or(isNotNull(auditLog.aiEmployeeId), and(inArray(auditLog.entity, AREA), ne(auditLog.action, "view"))), about))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(o.limit ?? 150);
}
export type ActivityEntry = Awaited<ReturnType<typeof activity>>[number];

/**
 * What became of the blog drafts one AI employee filed: published as written, published after a
 * person's changes, not used, or still with a person. Read from the blog itself, through the
 * reference each finished task keeps to what it filed. Trials file nothing, so they are not here.
 */
export async function draftsFiled(db: Db, employeeId: string) {
  const rows = await db
    .select({
      exists: sql<boolean>`${blogPosts.id} is not null`,
      status: sql<string | null>`${blogPosts.status}::text`,
      everPublished: sql<boolean>`${blogPosts.firstPublishedAt} is not null`,
      publishedOrigin: sql<string | null>`${blogPostVersions.origin}::text`,
      personChanged: sql<boolean>`exists (select 1 from blog_post_versions v where v.post_id = ${blogPosts.id} and v.origin <> 'ai_draft')`,
    })
    .from(aiTasks)
    .leftJoin(blogPosts, sql`${blogPosts.id}::text = split_part(${aiTasks.resultRef}, ':', 2)`)
    .leftJoin(blogPostVersions, eq(blogPostVersions.id, blogPosts.publishedVersionId))
    .where(and(eq(aiTasks.employeeId, employeeId), eq(aiTasks.dryRun, false), eq(aiTasks.state, "done"), sql`${aiTasks.resultRef} like 'blog_posts:%'`));
  return draftCounts(rows);
}
