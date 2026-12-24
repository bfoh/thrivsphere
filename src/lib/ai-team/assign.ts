import { randomUUID } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { aiEmployeeVersions, aiEmployees, aiTasks } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { parseBrief } from "@/lib/blog-rules";
import { taskTitle } from "./brief";
import { TASK_BUDGET, VIDEO } from "./config";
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

/** Why a task was not given, as a fixed code: kept where no person is there to read the message (a regular duty that did not start). */
export type NotGiven = "stopped" | "no_employee" | "not_on" | "brief" | "personal_data" | "budget" | "weekly_limit" | "task_budget" | "employee_limit" | "team_limit";
export type Given = { ok: true; taskId: string } | { ok: false; message: string; code: NotGiven };
const no = (code: NotGiven, message: string): Given => ({ ok: false, code, message });

export type TaskInput = {
  employeeId: string;
  brief: Record<string, unknown>;
  budgetCents: number;
  /**
   * A trial: the task runs as any other, and what it would have filed is checked and kept with
   * the task instead of being filed. It can be given to an AI employee that is not switched on
   * yet, and does not count towards its tasks for the week.
   */
  trial?: boolean;
  /** The regular duty that is giving it. */
  dutyId?: string;
  /** It is the task of making one video, given because a person approved that video's script (media/posts.ts). */
  video?: true;
};
type Deps = { db: Db; now: () => Date; runtimeName: string };

/** Which form a task for this AI employee takes: the blog's own brief, or a plain request. */
export const briefKind = (version: { tools: Record<string, "auto" | "ask" | "off"> }): "blog" | "request" | "video" =>
  mayUse(version, VIDEO.tool) ? "video" : mayUse(version, "file_blog_draft") ? "blog" : "request";

const LIMIT_WORDS = {
  task_budget: "That spending limit cannot be used.",
  employee_limit: "has not enough left of this month's spending limit for a task of that size.",
  team_limit: "The AI team has not enough left of this month's spending limit for a task of that size.",
} as const;

/**
 * What would stop this AI employee being given one more task of this size now: how much it has
 * already put in front of people this week, or a spending limit. Null when nothing would.
 * Asked on its own before a step that costs money and only makes sense if the task follows.
 */
export async function limitProblem(
  db: Db,
  now: Date,
  employee: { id: string; name: string; weeklyItemLimit: number; monthlyBudgetCents: number },
  budgetCents: number,
  o: { trial?: boolean; taskId?: string } = {}
): Promise<{ code: NotGiven; message: string } | null> {
  // Each task ends as something for a person to read. The weekly limit keeps that pile small.
  const [week] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiTasks)
    // A test run puts nothing in front of anyone, so it is not counted.
    .where(and(eq(aiTasks.employeeId, employee.id), eq(aiTasks.dryRun, false), gte(aiTasks.createdAt, new Date(now.getTime() - 7 * DAY_MS))));
  // A trial puts nothing in front of anyone, so the week's limit does not hold it back.
  if (!o.trial && (week?.n ?? 0) >= employee.weeklyItemLimit) {
    return { code: "weekly_limit", message: `${employee.name} has been given ${week.n} tasks in the last seven days, which is its limit. The limit keeps down how much there is for a person to review.` };
  }
  const allowed = mayStart({ taskBudgetCents: budgetCents, ...(await spendFor(db, now, { id: o.taskId ?? randomUUID(), employeeId: employee.id }, employee)) });
  if (!allowed.ok) return { code: allowed.reason, message: allowed.reason === "employee_limit" ? `${employee.name} ${LIMIT_WORDS.employee_limit}` : LIMIT_WORDS[allowed.reason] };
  return null;
}

export async function giveTask(deps: Deps, by: string, input: TaskInput): Promise<Given> {
  const { db } = deps;
  const now = deps.now();

  if ((await readSettings(db)).stoppedAt) return no("stopped", "All AI employees are stopped, so nothing new can start.");

  const [row] = await db
    .select({ employee: aiEmployees, version: aiEmployeeVersions })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(eq(aiEmployees.id, input.employeeId))
    .limit(1);
  if (!row) return no("no_employee", "Choose an AI employee.");
  const { employee, version } = row;
  const trial = input.trial === true;
  // A trial is how an AI employee is tried before it is switched on. One that was paused or switched off stays so.
  const ready = employee.status === "on" || (trial && employee.status === "draft");
  if (!ready || version.state !== "live") return no("not_on", `${employee.name} is not switched on, so it cannot be given a task.`);

  // An AI employee that makes videos works only from a script a person has approved. Any other task would have none.
  if (mayUse(version, VIDEO.tool) && !input.video) return no("brief", `${employee.name} makes videos, and a video starts from its script. Write the script on the Videos page; approving it gives ${employee.name} the task.`);
  if (input.video && (!mayUse(version, VIDEO.tool) || trial)) return no("no_employee", "That AI employee does not make videos.");

  let brief: Record<string, unknown>;
  if (briefKind(version) === "blog") {
    const parsed = parseBrief(input.brief);
    if (!parsed.ok) return no("brief", parsed.message);
    brief = parsed.brief;
  } else {
    const request = typeof input.brief.request === "string" ? input.brief.request.replace(/\r\n?/g, "\n").trim() : "";
    if (request.length < 10) return no("brief", "Say what you want done.");
    if (request.length > 2000) return no("brief", "Keep the request under 2,000 characters.");
    brief = { request };
  }
  const title = taskTitle(brief);

  const found = personalDataFound(Object.values(brief).filter((v): v is string => typeof v === "string").join("\n"));
  if (found) return no("personal_data", `Nothing was sent: the text includes ${found}. AI employees never receive details about clients or anyone else. Take it out and try again.`);

  const least = minTaskBudgetCents(version.tools);
  if (!Number.isInteger(input.budgetCents) || input.budgetCents < least || input.budgetCents > TASK_BUDGET.maxCents) {
    return no("budget", `Set a spending limit between ${dollars(least / 100)} and ${dollars(TASK_BUDGET.maxCents / 100)}.`);
  }

  const taskId = randomUUID();
  const limit = await limitProblem(db, now, employee, input.budgetCents, { trial, taskId });
  if (limit) return no(limit.code, limit.message);

  await db.insert(aiTasks).values({ id: taskId, employeeId: employee.id, versionId: version.id, setBy: by, title, brief, budgetCents: input.budgetCents, runtime: deps.runtimeName, dryRun: trial, dutyId: input.dutyId ?? null, createdAt: now, updatedAt: now });
  return { ok: true, taskId };
}

/** Give the same task again, as a new task. Only once the first has ended: a finished task never changes. */
export async function runAgain(deps: Deps, by: string, taskId: string): Promise<Given> {
  const [task] = await deps.db.select().from(aiTasks).where(eq(aiTasks.id, taskId)).limit(1);
  if (!task) return no("no_employee", "That task could not be found.");
  if (!isFinished(task.state)) return no("brief", "That task has not ended yet.");
  // Done again as an ordinary task, a trial or a test would file what it produces.
  if (task.dryRun) return no("brief", "That was a trial or a run of a saved test, which files nothing. Run a trial from the AI employee's own page, and saved tests from Training.");
  // A limit that was raised while the task ran may be over the most a new task can be given.
  return giveTask(deps, by, { employeeId: task.employeeId, brief: task.brief, budgetCents: Math.min(task.budgetCents, TASK_BUDGET.maxCents) });
}
