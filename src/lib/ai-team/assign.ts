import { randomUUID } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { aiEmployeeVersions, aiEmployees, aiTasks } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { parseBrief } from "@/lib/blog-rules";
import { taskTitle } from "./brief";
import { TASK_BUDGET } from "./config";
import type { Db } from "./context";
import { DAY_MS, isFinished, mayStart, mayUse, minTaskBudgetCents } from "./rules";
import { readSettings } from "./settings";
import { spendFor } from "./spend";
import { dollars } from "./words";

/**
 * Giving an AI employee a task. Everything is checked here, before anything is stored or sent:
 * the stop switch, that the AI employee is switched on, the brief, that it holds nothing about a
 * person, the spending limits, and how much it has already put in front of people this week.
 * A task that passes is stored as `queued`; `advanceTask` takes it from there.
 */

export type Given = { ok: true; taskId: string } | { ok: false; message: string };
type Deps = { db: Db; now: () => Date; runtimeName: string };

/** Which form a task for this AI employee takes: the blog's own brief, or a plain request. */
export const briefKind = (version: { tools: Record<string, "auto" | "ask" | "off"> }): "blog" | "request" => (mayUse(version, "file_blog_draft") ? "blog" : "request");

const LIMIT_WORDS = {
  task_budget: "That spending limit cannot be used.",
  employee_limit: "has not enough left of this month's spending limit for a task of that size.",
  team_limit: "The AI team has not enough left of this month's spending limit for a task of that size.",
} as const;

export async function giveTask(deps: Deps, by: string, input: { employeeId: string; brief: Record<string, unknown>; budgetCents: number }): Promise<Given> {
  const { db } = deps;
  const now = deps.now();

  if ((await readSettings(db)).stoppedAt) return { ok: false, message: "All AI employees are stopped, so nothing new can start." };

  const [row] = await db
    .select({ employee: aiEmployees, version: aiEmployeeVersions })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(eq(aiEmployees.id, input.employeeId))
    .limit(1);
  if (!row) return { ok: false, message: "Choose an AI employee." };
  const { employee, version } = row;
  if (employee.status !== "on" || version.state !== "live") return { ok: false, message: `${employee.name} is not switched on, so it cannot be given a task.` };

  let brief: Record<string, unknown>;
  if (briefKind(version) === "blog") {
    const parsed = parseBrief(input.brief);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    brief = parsed.brief;
  } else {
    const request = typeof input.brief.request === "string" ? input.brief.request.replace(/\r\n?/g, "\n").trim() : "";
    if (request.length < 10) return { ok: false, message: "Say what you want done." };
    if (request.length > 2000) return { ok: false, message: "Keep the request under 2,000 characters." };
    brief = { request };
  }
  const title = taskTitle(brief);

  const found = personalDataFound(Object.values(brief).filter((v): v is string => typeof v === "string").join("\n"));
  if (found) return { ok: false, message: `Nothing was sent: the text includes ${found}. AI employees never receive details about clients or anyone else. Take it out and try again.` };

  const least = minTaskBudgetCents(version.tools);
  if (!Number.isInteger(input.budgetCents) || input.budgetCents < least || input.budgetCents > TASK_BUDGET.maxCents) {
    return { ok: false, message: `Set a spending limit between ${dollars(least / 100)} and ${dollars(TASK_BUDGET.maxCents / 100)}.` };
  }

  // Each task ends as something for a person to read. The weekly limit keeps that pile small.
  const [week] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiTasks)
    // A test run puts nothing in front of anyone, so it is not counted.
    .where(and(eq(aiTasks.employeeId, employee.id), eq(aiTasks.dryRun, false), gte(aiTasks.createdAt, new Date(now.getTime() - 7 * DAY_MS))));
  if ((week?.n ?? 0) >= employee.weeklyItemLimit) {
    return { ok: false, message: `${employee.name} has been given ${week.n} tasks in the last seven days, which is its limit. The limit keeps down how much there is for a person to review.` };
  }

  const taskId = randomUUID();
  const allowed = mayStart({ taskBudgetCents: input.budgetCents, ...(await spendFor(db, now, { id: taskId, employeeId: employee.id }, employee)) });
  if (!allowed.ok) return { ok: false, message: allowed.reason === "employee_limit" ? `${employee.name} ${LIMIT_WORDS.employee_limit}` : LIMIT_WORDS[allowed.reason] };

  await db.insert(aiTasks).values({ id: taskId, employeeId: employee.id, versionId: version.id, setBy: by, title, brief, budgetCents: input.budgetCents, runtime: deps.runtimeName, createdAt: now, updatedAt: now });
  return { ok: true, taskId };
}

/** Give the same task again, as a new task. Only once the first has ended: a finished task never changes. */
export async function runAgain(deps: Deps, by: string, taskId: string): Promise<Given> {
  const [task] = await deps.db.select().from(aiTasks).where(eq(aiTasks.id, taskId)).limit(1);
  if (!task) return { ok: false, message: "That task could not be found." };
  if (!isFinished(task.state)) return { ok: false, message: "That task has not ended yet." };
  // Done again as an ordinary task, a test would file what it produces.
  if (task.dryRun) return { ok: false, message: "That was a run of a saved test. Saved tests are run from Training." };
  // A limit that was raised while the task ran may be over the most a new task can be given.
  return giveTask(deps, by, { employeeId: task.employeeId, brief: task.brief, budgetCents: Math.min(task.budgetCents, TASK_BUDGET.maxCents) });
}
