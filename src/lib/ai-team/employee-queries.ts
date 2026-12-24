import "server-only";

import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { aiEmployeeVersions, aiEmployees, aiRequests, aiTasks, aiTestRuns, aiUsage, users } from "@/db/schema";
import { STAFF_ROLES, can } from "@/lib/authz";
import { LEDGER_FEATURE } from "./config";
import { nameOf } from "./queries";
import { monthStart } from "./rules";

/** What the pages for one AI employee read: its settings, its counts, its tasks and its history. Nothing here changes anything. */

const n = sql<number>`count(*)::int`;
const author = alias(users, "author");

/** One AI employee with the version in use, who looks after it, and what it has done. Null when there is no such AI employee. */
export async function employeeDetail(id: string) {
  const db = getDb();
  const [row] = await db
    .select({ employee: aiEmployees, version: aiEmployeeVersions, owner: nameOf(users) })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .leftJoin(users, eq(users.id, aiEmployees.ownerId))
    .where(eq(aiEmployees.id, id))
    .limit(1);
  if (!row) return null;

  // Trials and runs of saved tests are not work anyone was given: they are left out of every count.
  const real = and(eq(aiTasks.employeeId, id), eq(aiTasks.dryRun, false));
  const [states, [asked], [month], [finishedCost], recent] = await Promise.all([
    db.select({ state: aiTasks.state, n }).from(aiTasks).where(real).groupBy(aiTasks.state),
    // Questions it asked a person itself. What the system raised about its tasks is not counted.
    db.select({ n }).from(aiRequests).where(and(eq(aiRequests.employeeId, id), eq(aiRequests.raisedBy, "ai_employee"))),
    db
      .select({ micro: sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint` })
      .from(aiUsage)
      .where(and(eq(aiUsage.feature, LEDGER_FEATURE), eq(aiUsage.aiEmployeeId, id), gte(aiUsage.createdAt, monthStart(new Date())))),
    db
      .select({ micro: sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint` })
      .from(aiUsage)
      .innerJoin(aiTasks, eq(aiTasks.id, aiUsage.aiTaskId))
      .where(and(real, eq(aiTasks.state, "done"))),
    db
      .select({ id: aiTasks.id, title: aiTasks.title, state: aiTasks.state, createdAt: aiTasks.createdAt, dryRun: aiTasks.dryRun, savedTest: sql<boolean>`${aiTestRuns.id} is not null` })
      .from(aiTasks)
      .leftJoin(aiTestRuns, eq(aiTestRuns.taskId, aiTasks.id))
      .where(eq(aiTasks.employeeId, id))
      .orderBy(desc(aiTasks.createdAt))
      .limit(8),
  ]);
  const count = (...wanted: string[]) => states.filter((s) => wanted.includes(s.state)).reduce((sum, s) => sum + s.n, 0);
  const done = count("done");

  return {
    ...row,
    spentMicroUsd: Number(month?.micro ?? 0),
    counts: {
      given: states.reduce((sum, s) => sum + s.n, 0),
      working: count("queued", "working"),
      waiting: count("waiting"),
      done,
      notDone: count("not_confirmed", "failed"),
      declined: count("declined"),
      stopped: count("stopped"),
      asked: asked?.n ?? 0,
      /** What one finished task has cost on average, in millionths of a dollar. Null until one has finished. */
      eachMicroUsd: done ? Math.round(Number(finishedCost?.micro ?? 0) / done) : null,
    },
    recent,
  };
}
export type EmployeeDetail = NonNullable<Awaited<ReturnType<typeof employeeDetail>>>;

/** Every version of one AI employee, newest first, with who made it and why. */
export function versionHistory(employeeId: string) {
  return getDb()
    .select({
      id: aiEmployeeVersions.id,
      number: aiEmployeeVersions.number,
      state: aiEmployeeVersions.state,
      role: aiEmployeeVersions.role,
      duties: aiEmployeeVersions.duties,
      tools: aiEmployeeVersions.tools,
      taskBudgetCents: aiEmployeeVersions.taskBudgetCents,
      reason: aiEmployeeVersions.reason,
      changes: aiEmployeeVersions.changes,
      createdAt: aiEmployeeVersions.createdAt,
      author: nameOf(author),
    })
    .from(aiEmployeeVersions)
    .leftJoin(author, eq(author.id, aiEmployeeVersions.authorId))
    .where(eq(aiEmployeeVersions.employeeId, employeeId))
    .orderBy(desc(aiEmployeeVersions.number));
}

/** The staff who can look after an AI employee: every active member the access rules let into the AI team. */
export function lookAfterChoices() {
  const roles = STAFF_ROLES.filter((role) => can({ userId: "", role, status: "active" }, "aiteam:view"));
  return getDb()
    .select({ id: users.id, name: nameOf(users) })
    .from(users)
    .where(and(inArray(users.role, roles), eq(users.status, "active")))
    .orderBy(asc(users.createdAt));
}

/** The version of an AI employee that is still waiting on its saved tests, if there is one. */
export async function pendingVersion(employeeId: string) {
  const [row] = await getDb()
    .select({ number: aiEmployeeVersions.number })
    .from(aiEmployeeVersions)
    .where(and(eq(aiEmployeeVersions.employeeId, employeeId), eq(aiEmployeeVersions.state, "testing")))
    .orderBy(desc(aiEmployeeVersions.number))
    .limit(1);
  return row ?? null;
}

/** The AI employee a trial is for, when it can be tried: switched on, or not switched on yet. */
export async function trialable(id: string) {
  const [row] = await getDb()
    .select({ id: aiEmployees.id, name: aiEmployees.name, tools: aiEmployeeVersions.tools, taskBudgetCents: aiEmployeeVersions.taskBudgetCents })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(and(eq(aiEmployees.id, id), inArray(aiEmployees.status, ["draft", "on"]), eq(aiEmployeeVersions.state, "live")))
    .limit(1);
  return row ?? null;
}
