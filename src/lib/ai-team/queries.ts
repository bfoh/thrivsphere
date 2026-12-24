import "server-only";

import { and, asc, desc, eq, gte, inArray, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { aiEmployeeVersions, aiEmployees, aiRequests, aiTaskContent, aiTaskSteps, aiTasks, aiUsage, blogPosts, users } from "@/db/schema";
import { STAFF_ROLES, can, type Capability } from "@/lib/authz";
import { LEDGER_FEATURE } from "./config";
import { resultOf } from "./results";
import { OPEN_STATES, isFinished, mayUse, monthStart } from "./rules";
import { readSettings } from "./settings";
import { teamSpend } from "./spend";
import { TOOLS } from "./tools/registry";
import type { Stopped } from "./words";

/** What the AI team's pages read. Nothing here changes anything. */

/** A person's name as the pages show it: their display name, or their email if they have set none. Null only when the person is gone. */
export const nameOf = (person: { displayName: AnyPgColumn; email: AnyPgColumn }) => sql<string | null>`coalesce(nullif(btrim(${person.displayName}), ''), ${person.email})`;

/** Whether everything is stopped, and by whom. */
export async function stopState(): Promise<Stopped> {
  const db = getDb();
  const settings = await readSettings(db);
  if (!settings.stoppedAt) return { stopped: false };
  const [by] = settings.stoppedBy ? await db.select({ displayName: nameOf(users) }).from(users).where(eq(users.id, settings.stoppedBy)).limit(1) : [];
  return { stopped: true, at: settings.stoppedAt, byId: settings.stoppedBy, byName: by?.displayName ?? null, reason: settings.stopReason };
}

/** The roles that hold a capability, read from the access rules so a page never repeats who that is. */
const rolesWith = (capability: Capability) => STAFF_ROLES.filter((role) => can({ userId: "", role, status: "active" }, capability));

/** The people who may start the team again. */
export async function starters() {
  return getDb()
    .select({ id: users.id, displayName: nameOf(users) })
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

const micro = (column: typeof aiUsage.costMicroUsd) => sql<string>`coalesce(sum(${column}), 0)::bigint`;
const n = sql<number>`count(*)::int`;

/** What an AI employee may do, as a short list for its card: the labels of the tools it holds, less the one every AI employee has. */
const mayList = (tools: Record<string, "auto" | "ask" | "off"> | null) =>
  TOOLS.filter((t) => t.key !== "submit_result" && tools && mayUse({ tools }, t.key)).map((t) => t.label.charAt(0).toLowerCase() + t.label.slice(1));

/** Every AI employee, with what its card shows: who looks after it, what it may do, this month's spending and its last result. */
export async function employeeCards() {
  const db = getDb();
  const rows = await db
    .select({
      id: aiEmployees.id,
      name: aiEmployees.name,
      status: aiEmployees.status,
      monthlyBudgetCents: aiEmployees.monthlyBudgetCents,
      owner: nameOf(users),
      role: aiEmployeeVersions.role,
      tools: aiEmployeeVersions.tools,
    })
    .from(aiEmployees)
    .leftJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .leftJoin(users, eq(users.id, aiEmployees.ownerId))
    .orderBy(asc(aiEmployees.createdAt));
  if (!rows.length) return [];

  const [spent, open, asking, last] = await Promise.all([
    db
      .select({ employeeId: aiUsage.aiEmployeeId, micro: micro(aiUsage.costMicroUsd) })
      .from(aiUsage)
      .where(and(eq(aiUsage.feature, LEDGER_FEATURE), gte(aiUsage.createdAt, monthStart(new Date())), isNotNull(aiUsage.aiEmployeeId)))
      .groupBy(aiUsage.aiEmployeeId),
    // Test runs are left out of all three: they are not work anyone was given.
    db.select({ employeeId: aiTasks.employeeId, n }).from(aiTasks).where(and(inArray(aiTasks.state, OPEN_STATES), eq(aiTasks.dryRun, false))).groupBy(aiTasks.employeeId),
    db.select({ employeeId: aiRequests.employeeId, n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false))).groupBy(aiRequests.employeeId),
    // The task each one ended most recently.
    db
      .selectDistinctOn([aiTasks.employeeId], { employeeId: aiTasks.employeeId, id: aiTasks.id, title: aiTasks.title, state: aiTasks.state, finishedAt: aiTasks.finishedAt })
      .from(aiTasks)
      .where(and(isNotNull(aiTasks.finishedAt), eq(aiTasks.dryRun, false)))
      .orderBy(aiTasks.employeeId, desc(aiTasks.finishedAt)),
  ]);
  const of = <T extends { employeeId: string | null }>(list: T[], id: string) => list.find((row) => row.employeeId === id);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    role: row.role,
    owner: row.owner,
    may: mayList(row.tools),
    monthlyBudgetCents: row.monthlyBudgetCents,
    spentMicroUsd: Number(of(spent, row.id)?.micro ?? 0),
    working: of(open, row.id)?.n ?? 0,
    waiting: of(asking, row.id)?.n ?? 0,
    last: of(last, row.id) ?? null,
  }));
}

/** This month in three figures, for the overview. */
export async function monthFigures() {
  const db = getDb();
  const [[finished], [waiting]] = await Promise.all([
    db.select({ n }).from(aiTasks).where(and(eq(aiTasks.state, "done"), eq(aiTasks.dryRun, false), gte(aiTasks.finishedAt, monthStart(new Date())))),
    db.select({ n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false))),
  ]);
  return { finished: finished?.n ?? 0, waiting: waiting?.n ?? 0 };
}

/** How many inbox items are waiting for a person. Shown beside "Inbox" in the area's own menu. */
export async function waitingCount(): Promise<number> {
  const [row] = await getDb().select({ n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false)));
  return row?.n ?? 0;
}

/** How many items are waiting on the developer's own list: faults of the system, and abilities an AI employee asked for. */
export async function developerCount(): Promise<number> {
  const [row] = await getDb().select({ n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, true)));
  return row?.n ?? 0;
}

const requestRow = {
  id: aiRequests.id,
  kind: aiRequests.kind,
  raisedBy: aiRequests.raisedBy,
  trigger: aiRequests.trigger,
  ask: aiRequests.ask,
  state: aiRequests.state,
  ifNoAnswer: aiRequests.ifNoAnswer,
  answerBy: aiRequests.answerBy,
  answeredAt: aiRequests.answeredAt,
  createdAt: aiRequests.createdAt,
  employee: aiEmployees.name,
  taskId: aiTasks.id,
  taskTitle: aiTasks.title,
};

/**
 * The inbox: what is waiting (soonest deadline first), what has been dealt with (newest first),
 * or the developer's own list (what is still open first).
 */
export function inbox(view: "waiting" | "answered" | "developer", limit = 50) {
  const waiting = view === "waiting";
  const list = getDb().select(requestRow).from(aiRequests).innerJoin(aiEmployees, eq(aiEmployees.id, aiRequests.employeeId)).leftJoin(aiTasks, eq(aiTasks.id, aiRequests.taskId));
  if (view === "developer") {
    return list
      .where(eq(aiRequests.forDeveloper, true))
      .orderBy(sql`(${aiRequests.state} = 'open') desc`, desc(aiRequests.createdAt))
      .limit(limit);
  }
  return list
    .where(and(waiting ? eq(aiRequests.state, "open") : ne(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false)))
    .orderBy(waiting ? asc(aiRequests.answerBy) : desc(aiRequests.createdAt))
    .limit(limit);
}
export type InboxRow = Awaited<ReturnType<typeof inbox>>[number];

/** The steps of a task, oldest first: the log, as fixed words and codes. */
const stepsOf = (taskId: string) =>
  getDb()
    .select({ id: aiTaskSteps.id, at: aiTaskSteps.at, kind: aiTaskSteps.kind, tool: aiTaskSteps.tool, outcome: aiTaskSteps.outcome, detail: aiTaskSteps.detail })
    .from(aiTaskSteps)
    .where(eq(aiTaskSteps.taskId, taskId))
    .orderBy(asc(aiTaskSteps.seq));

/** One inbox item, with the task it is about and what that task has done so far. */
export async function inboxItem(id: string) {
  const db = getDb();
  const [item] = await db
    .select({
      ...requestRow,
      tried: aiRequests.tried,
      forDeveloper: aiRequests.forDeveloper,
      employeeId: aiRequests.employeeId,
      options: aiRequests.options,
      recommended: aiRequests.recommended,
      answer: aiRequests.answer,
      answeredBy: nameOf(users),
      brief: aiTasks.brief,
      taskState: aiTasks.state,
    })
    .from(aiRequests)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiRequests.employeeId))
    .leftJoin(aiTasks, eq(aiTasks.id, aiRequests.taskId))
    .leftJoin(users, eq(users.id, aiRequests.answeredBy))
    .where(eq(aiRequests.id, id))
    .limit(1);
  if (!item) return null;
  return { ...item, steps: item.taskId ? await stepsOf(item.taskId) : [] };
}

const givenBy = alias(users, "given_by");
const taskRow = {
  id: aiTasks.id,
  title: aiTasks.title,
  state: aiTasks.state,
  stateReason: aiTasks.stateReason,
  budgetCents: aiTasks.budgetCents,
  createdAt: aiTasks.createdAt,
  finishedAt: aiTasks.finishedAt,
  employeeId: aiTasks.employeeId,
  employee: aiEmployees.name,
  givenBy: nameOf(givenBy),
  /** A run of a saved test: nothing it does is filed. */
  dryRun: aiTasks.dryRun,
};

/** What each of these tasks has cost so far: the session and any research, from the ledger. */
async function costOf(taskIds: string[]): Promise<Map<string, number>> {
  if (!taskIds.length) return new Map();
  const rows = await getDb().select({ taskId: aiUsage.aiTaskId, micro: micro(aiUsage.costMicroUsd) }).from(aiUsage).where(inArray(aiUsage.aiTaskId, taskIds)).groupBy(aiUsage.aiTaskId);
  return new Map(rows.map((row) => [row.taskId!, Number(row.micro)]));
}

/** The newest tasks, each with who gave it and what it has cost. */
export async function taskList(limit = 100) {
  const rows = await getDb()
    .select(taskRow)
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .leftJoin(givenBy, eq(givenBy.id, aiTasks.setBy))
    .orderBy(desc(aiTasks.createdAt))
    .limit(limit);
  const cost = await costOf(rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, costMicroUsd: cost.get(row.id) ?? 0 }));
}

/** Where a task's result can be opened, if it still exists. */
async function resultLink(ref: string | null): Promise<{ href: string; label: string } | null> {
  const result = resultOf(ref);
  if (result?.kind !== "blog_draft") return null;
  const [post] = await getDb().select({ id: blogPosts.id }).from(blogPosts).where(eq(blogPosts.id, result.id)).limit(1);
  return post ? { href: `/admin/blog/${post.id}`, label: "Open the draft in the blog editor" } : null;
}

/**
 * One task: its header, its result, the AI employee's own account, the log, and what was sent
 * and received at each step for as long as that is kept.
 */
export async function taskDetail(id: string) {
  const db = getDb();
  const [task] = await db
    .select({ ...taskRow, brief: aiTasks.brief, resultRef: aiTasks.resultRef, verifiedDetail: aiTasks.verifiedDetail, startedAt: aiTasks.startedAt, employeeStatus: aiEmployees.status })
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .leftJoin(givenBy, eq(givenBy.id, aiTasks.setBy))
    .where(eq(aiTasks.id, id))
    .limit(1);
  if (!task) return null;

  const [steps, content, cost, result, requests] = await Promise.all([
    stepsOf(id),
    db
      .select({ stepId: aiTaskContent.stepId, kind: aiTaskContent.kind, body: aiTaskContent.body, purgeAfter: aiTaskContent.purgeAfter })
      .from(aiTaskContent)
      .where(and(eq(aiTaskContent.taskId, id), isNotNull(aiTaskContent.stepId)))
      .orderBy(asc(aiTaskContent.createdAt)),
    costOf([id]),
    resultLink(task.resultRef),
    db.select({ id: aiRequests.id, ask: aiRequests.ask }).from(aiRequests).where(and(eq(aiRequests.taskId, id), eq(aiRequests.state, "open"))),
  ]);

  // The AI employee's own account is what it sent when it said it had finished.
  const said = steps.find((step) => step.tool === "submit_result" && step.outcome === "ok");
  const sent = said ? content.find((c) => c.stepId === said.id && c.kind === "tool_input") : undefined;
  let account: string | null = null;
  try {
    const summary = sent ? (JSON.parse(sent.body) as { summary?: unknown } | null)?.summary : null;
    account = typeof summary === "string" ? summary : null;
  } catch {
    account = null;
  }

  return { ...task, ended: isFinished(task.state), costMicroUsd: cost.get(id) ?? 0, steps, content, account, accountKept: !!sent, result, requests };
}

/** The AI employees a task can be given to, with what the form needs to know about each. */
export async function assignable() {
  return getDb()
    .select({ id: aiEmployees.id, name: aiEmployees.name, tools: aiEmployeeVersions.tools, taskBudgetCents: aiEmployeeVersions.taskBudgetCents })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(and(eq(aiEmployees.status, "on"), eq(aiEmployeeVersions.state, "live")))
    .orderBy(asc(aiEmployees.createdAt));
}
