import { createHash } from "node:crypto";
import { formatZonedDate, zonedTimeToUtc } from "../time";
import { RESEARCH, RETENTION, TASK_BUDGET, WARN_AT } from "./config";

/**
 * The AI team's rules. Pure functions: what an AI employee may do, which task states follow
 * which, how settings are hashed, how spending is judged. Tested on their own.
 */

/** What an AI employee may do with one tool: on its own, only after a person approves, or not at all. */
export type ToolSetting = "auto" | "ask" | "off";
export type ToolSettings = Record<string, ToolSetting>;

export type TaskState = "queued" | "working" | "waiting" | "done" | "not_confirmed" | "failed" | "declined" | "stopped";
/** A state a task ends in. */
export type EndState = Exclude<TaskState, "queued" | "working" | "waiting">;
export const OPEN_STATES: TaskState[] = ["queued", "working", "waiting"];
export const isFinished = (state: TaskState): state is EndState => !OPEN_STATES.includes(state);

const NEXT: Record<TaskState, TaskState[]> = {
  queued: ["working", "failed", "stopped"],
  working: ["waiting", "done", "not_confirmed", "failed", "declined", "stopped"],
  waiting: ["working", "failed", "stopped"],
  done: [],
  not_confirmed: [],
  failed: [],
  declined: [],
  stopped: [],
};
/** A finished task never changes state again. Running it again makes a new task. */
export const canMove = (from: TaskState, to: TaskState) => NEXT[from].includes(to);

/** Why a task is in the state it is in. Fixed codes: the log keeps them and pages put words to them. */
export type Reason =
  // stopped
  | "stop_all"
  | "employee_paused"
  | "employee_off"
  | "no_answer"
  | "stopped_by_person"
  // failed
  | "task_budget"
  | "employee_limit"
  | "team_limit"
  | "session_gone"
  | "provider_error"
  | "studio_not_ready"
  | "tool_limit"
  | "too_many_refusals"
  | "test_over_budget"
  | "test_stalled"
  // declined
  | "model_declined"
  // done, and not confirmed
  | "verified"
  | "result_not_found"
  | "nothing_to_check"
  | "no_result"
  // waiting
  | "budget_reached"
  | "asked_person"
  | "tool_refused";

export type EmployeeStatus = "draft" | "on" | "paused" | "off";

/**
 * Why a task must stop now, if it must: the stop switch is on, or its AI employee has been paused
 * or switched off. Asked at every step. A status added later has to be given an answer here.
 */
export function haltReason(stopped: boolean, status: EmployeeStatus): "stop_all" | "employee_paused" | "employee_off" | null {
  if (stopped) return "stop_all";
  switch (status) {
    case "paused":
      return "employee_paused";
    case "off":
      return "employee_off";
    case "on":
    case "draft":
      return null;
  }
}

/**
 * What an AI employee may do with a tool: the setting on the version it runs on, and nothing
 * else. A tool that is not named is off. This is the whole of an AI employee's permissions.
 */
export function mayUse(version: { tools: ToolSettings }, toolKey: string): "auto" | "ask" | null {
  const setting = Object.hasOwn(version.tools, toolKey) ? version.tools[toolKey] : "off";
  return setting === "auto" || setting === "ask" ? setting : null;
}

/** The facts about a tool that decide which settings are allowed. */
export type ToolFacts = {
  key: string;
  /** The loosest it may ever be set. "ask" means it can never act on its own. */
  loosest: "auto" | "ask";
  /** Returns text an outsider wrote, as they wrote it. */
  rawOutsiderText?: boolean;
  changes: string;
  /** What it hands over or takes is the business's figures, which are for the person who gave the task. */
  forSetter?: boolean;
};

/** What a tool changes when what it writes is read by other people, or by a later task that someone else gave. */
const READ_BY_OTHERS = new Set(["files_draft", "files_report", "own_notes", "files_video", "files_script"]);

/**
 * Why a set of tool settings may not be saved. Empty when it may.
 *
 * Three rules. No tool is set looser than its ceiling. No AI employee holds both a tool that
 * returns an outsider's own words and a tool that changes anything: text that can carry
 * instructions is kept away from the ability to act on them. And no AI employee holds both a tool
 * that hands it the business's figures and a tool whose writing other people read: a draft, a
 * findings report, a note kept for later tasks. What it writes about the figures goes only where
 * the rule on who may read it is kept (figures-access.ts), which is a summary and its questions.
 */
export function versionProblems(tools: ToolSettings, known: ToolFacts[]): string[] {
  const problems: string[] = [];
  const byKey = new Map(known.map((t) => [t.key, t]));
  const granted: ToolFacts[] = [];
  for (const [key, setting] of Object.entries(tools)) {
    const tool = byKey.get(key);
    if (!tool) {
      if (setting !== "off") problems.push(`"${key}" is not an ability this system has.`);
      continue;
    }
    if (setting !== "auto" && setting !== "ask" && setting !== "off") {
      problems.push(`"${key}" has a setting this system does not know.`);
      continue;
    }
    if (setting === "auto" && tool.loosest === "ask") problems.push(`"${key}" must ask first. It can never act on its own.`);
    if (setting !== "off") granted.push(tool);
  }
  const reads = granted.filter((t) => t.rawOutsiderText).map((t) => t.key);
  const acts = granted.filter((t) => t.changes !== "nothing").map((t) => t.key);
  if (reads.length && acts.length) {
    problems.push(`One AI employee cannot both read an outsider's own words (${reads.join(", ")}) and change things (${acts.join(", ")}).`);
  }
  const figures = granted.filter((t) => t.forSetter).map((t) => t.key);
  const carries = granted.filter((t) => !t.forSetter && READ_BY_OTHERS.has(t.changes)).map((t) => t.key);
  if (figures.length && carries.length) {
    problems.push(`One AI employee cannot both read the business's figures (${figures.join(", ")}) and file or keep words that other people read (${carries.join(", ")}).`);
  }
  return problems;
}

/** The same value always gives the same text, whatever order its keys were written in. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(",")}}`;
}

export const hashOf = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");

/** Everything that makes one version what it is. Two versions with the same hash are the same. */
export function configHash(v: {
  role: string;
  duties: string[];
  instructions: string;
  tools: ToolSettings;
  knowledge: string[];
  model: string;
  effort: string;
  taskBudgetCents: number;
  taught?: string;
  lessonRefs?: { lessonId: string; number: number }[];
}): string {
  return hashOf({
    role: v.role,
    duties: v.duties,
    instructions: v.instructions,
    tools: v.tools,
    knowledge: v.knowledge,
    model: v.model,
    effort: v.effort,
    taskBudgetCents: v.taskBudgetCents,
    // Left out while there is nothing taught, so a version made before training existed keeps its hash.
    taught: v.taught || undefined,
    lessonRefs: v.lessonRefs?.length ? v.lessonRefs : undefined,
  });
}

/** Spending is kept in millionths of a US dollar; limits are whole US cents. */
export const centsToMicro = (cents: number) => cents * 10_000;
export const microToUsd = (micro: number) => micro / 1_000_000;

export type SpendLevel = "ok" | "warn" | "stop";
/** Where spending stands against a limit. At the limit, new tasks stop. */
export function spendLevel(spentMicroUsd: number, capCents: number): SpendLevel {
  const cap = centsToMicro(capCents);
  if (cap <= 0 || spentMicroUsd >= cap) return "stop";
  return spentMicroUsd >= cap * WARN_AT ? "warn" : "ok";
}

/**
 * Whether a new task may start, given the month's spending. The task's own limit counts in
 * full, so a month's limit is never passed by the size of one task.
 */
export function mayStart(input: { taskBudgetCents: number; employee: { spentMicroUsd: number; capCents: number }; team: { spentMicroUsd: number; capCents: number } }): { ok: true } | { ok: false; reason: "task_budget" | "employee_limit" | "team_limit" } {
  if (!Number.isInteger(input.taskBudgetCents) || input.taskBudgetCents <= 0) return { ok: false, reason: "task_budget" };
  const need = centsToMicro(input.taskBudgetCents);
  if (input.employee.spentMicroUsd + need > centsToMicro(input.employee.capCents)) return { ok: false, reason: "employee_limit" };
  if (input.team.spentMicroUsd + need > centsToMicro(input.team.capCents)) return { ok: false, reason: "team_limit" };
  return { ok: true };
}

export const DAY_MS = 86_400_000;
/** When a finished task's copies are to be deleted. Counted from the moment given. */
export function retention(from: Date) {
  return {
    remoteDeleteAfter: new Date(from.getTime() + RETENTION.remoteDays * DAY_MS),
    contentPurgeAfter: new Date(from.getTime() + RETENTION.contentDays * DAY_MS),
  };
}

/** A session budget as the provider takes it: whole cents, as text. */
export function budgetAmount(cents: number): string {
  if (!Number.isInteger(cents) || cents <= 0) throw new Error("A budget is a whole number of cents above zero.");
  return String(cents);
}

const UK = "Europe/London";
/** The month a moment falls in, in UK time, as "2026-12". */
export const monthKey = (now: Date) => formatZonedDate(now, UK).slice(0, 7);
/** The start of the calendar month in UK time, which is the month a spending limit covers. */
export const monthStart = (now: Date) => zonedTimeToUtc(`${monthKey(now)}-01`, "00:00", UK);

/**
 * What a session may spend. A task's limit covers everything; where the AI employee may use the
 * research step, part of it is held back for that, because research is billed outside the session.
 */
export function sessionBudgetCents(taskBudgetCents: number, tools: ToolSettings): number {
  return taskBudgetCents - (mayUse({ tools }, RESEARCH.tool) ? RESEARCH.reserveCents : 0);
}

/** The least a task's limit may be for an AI employee with these tools. */
export const minTaskBudgetCents = (tools: ToolSettings) => Math.max(TASK_BUDGET.minCents, TASK_BUDGET.minSessionCents + (mayUse({ tools }, RESEARCH.tool) ? RESEARCH.reserveCents : 0));

/**
 * A task as the model is first told it. Written by code: the title, each part of the brief on its
 * own line, the date, what counts as a result, and the limits. Nothing here is typed by the model.
 */
export function briefText(task: { title: string; brief: Record<string, unknown> }, extra: { today?: string; results?: string[]; limits?: string[] } = {}): string {
  const lines = Object.entries(task.brief)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
  const out = [`Task: ${task.title}`, ...lines];
  if (extra.today) out.push("", `Today's date: ${extra.today}`);
  if (extra.results?.length) out.push("", "What counts as finishing this task:", ...extra.results.map((r) => `- ${r}`));
  if (extra.limits?.length) out.push("", "Limits on this task:", ...extra.limits.map((l) => `- ${l}`));
  return out.join("\n");
}

/** How a finished task is marked in the cost ledger. */
export function ledgerOutcome(state: TaskState, reason: Reason | null): "ok" | "refused" | "error" | "over_budget" | "stopped" {
  if (state === "declined") return "refused";
  if (state === "stopped") return "stopped";
  if (state === "failed") return reason === "employee_limit" || reason === "team_limit" ? "over_budget" : "error";
  return "ok";
}
