import "server-only";

import { and, asc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { aiEmployees, aiTasks, users } from "@/db/schema";
import { STAFF_ROLES, can, type Capability } from "@/lib/authz";
import { OPEN_STATES } from "./rules";
import { readSettings } from "./settings";
import { teamSpend } from "./spend";
import type { Stopped } from "./words";

/** What the AI team's pages read. Nothing here changes anything. */

/** Whether everything is stopped, and by whom. */
export async function stopState(): Promise<Stopped> {
  const db = getDb();
  const settings = await readSettings(db);
  if (!settings.stoppedAt) return { stopped: false };
  const [by] = settings.stoppedBy ? await db.select({ displayName: users.displayName }).from(users).where(eq(users.id, settings.stoppedBy)).limit(1) : [];
  return { stopped: true, at: settings.stoppedAt, byId: settings.stoppedBy, byName: by?.displayName ?? null, reason: settings.stopReason };
}

/** The roles that hold a capability, read from the access rules so a page never repeats who that is. */
const rolesWith = (capability: Capability) => STAFF_ROLES.filter((role) => can({ userId: "", role, status: "active" }, capability));

/** The people who may start the team again. */
export async function starters() {
  return getDb()
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(and(inArray(users.role, rolesWith("aiteam:manage")), eq(users.status, "active")))
    .orderBy(asc(users.createdAt));
}

const tasks = (where: SQL | undefined) =>
  getDb()
    .select({ id: aiTasks.id, title: aiTasks.title, state: aiTasks.state, startedAt: aiTasks.startedAt, employee: aiEmployees.name })
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .where(where)
    .orderBy(asc(aiTasks.createdAt));

/** Tasks in progress: what a stop would interrupt. */
export const tasksInProgress = () => tasks(inArray(aiTasks.state, OPEN_STATES));

/** Tasks the current stop interrupted. */
export const tasksInterrupted = (since: Date) => tasks(and(eq(aiTasks.state, "stopped"), eq(aiTasks.stateReason, "stop_all"), gte(aiTasks.finishedAt, since)));

export async function teamOverview() {
  const db = getDb();
  const [[count], spend] = await Promise.all([db.select({ n: sql<number>`count(*)::int` }).from(aiEmployees), teamSpend(db, new Date())]);
  return { employees: count?.n ?? 0, spend };
}
