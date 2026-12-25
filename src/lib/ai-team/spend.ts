import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { aiTasks, aiUsage } from "@/db/schema";
import { LEDGER_FEATURE } from "./config";
import type { Db, Task } from "./context";
import { OPEN_STATES, centsToMicro, ledgerOutcome, monthStart, spendLevel, type SpendLevel } from "./rules";
import { readSettings, type Settings } from "./settings";

/**
 * The AI team's spending. It is kept in the same ledger as the rest of the app's AI use
 * (`ai_usage`), one row per session, so one place answers "what did AI cost this month".
 * Amounts are millionths of a US dollar; limits are whole US cents.
 */

/** What the AI team has spent this calendar month, UK time. For one AI employee, or all of them. */
async function spentThisMonth(db: Db, now: Date, employeeId?: string): Promise<number> {
  const [row] = await db
    .select({ micro: sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint` })
    .from(aiUsage)
    .where(and(eq(aiUsage.feature, LEDGER_FEATURE), gte(aiUsage.createdAt, monthStart(now)), employeeId ? eq(aiUsage.aiEmployeeId, employeeId) : undefined));
  return Number(row?.micro ?? 0);
}

/**
 * What unfinished tasks may still spend. Counted against a limit before another task starts, so
 * several tasks given at once cannot together pass it.
 */
async function heldByOpenTasks(db: Db, exceptTaskId: string, employeeId?: string): Promise<number> {
  const [row] = await db
    .select({ micro: sql<string>`coalesce(sum(greatest(${aiTasks.budgetCents}::bigint * 10000 - ${aiTasks.costMicroUsd}, 0)), 0)::bigint` })
    .from(aiTasks)
    .where(and(inArray(aiTasks.state, OPEN_STATES), ne(aiTasks.id, exceptTaskId), employeeId ? eq(aiTasks.employeeId, employeeId) : undefined));
  return Number(row?.micro ?? 0);
}

/** Where one AI employee and the whole team stand this month, as `mayStart` wants them. */
export async function spendFor(db: Db, now: Date, task: Pick<Task, "id" | "employeeId">, employee: { monthlyBudgetCents: number }) {
  const [settings, mine, mineHeld, all, allHeld] = await Promise.all([
    readSettings(db),
    spentThisMonth(db, now, task.employeeId),
    heldByOpenTasks(db, task.id, task.employeeId),
    spentThisMonth(db, now),
    heldByOpenTasks(db, task.id),
  ]);
  return {
    employee: { spentMicroUsd: mine + mineHeld, capCents: employee.monthlyBudgetCents },
    team: { spentMicroUsd: all + allHeld, capCents: settings.teamMonthlyCapCents },
  };
}

export type TeamSpend = { spentMicroUsd: number; capCents: number; level: SpendLevel };

/** The team's spending this month against its limit, for the page and the warnings. */
export async function teamSpend(db: Db, now: Date, known?: Settings): Promise<TeamSpend> {
  const [settings, spentMicroUsd] = await Promise.all([known ?? readSettings(db), spentThisMonth(db, now)]);
  return { spentMicroUsd, capCents: settings.teamMonthlyCapCents, level: spendLevel(spentMicroUsd, settings.teamMonthlyCapCents) };
}

/** Whether this much is left of the team's month, for work that belongs to no task: what unfinished tasks may still spend is counted as gone. */
export async function teamHasLeft(db: Db, now: Date, cents: number): Promise<boolean> {
  const [settings, spent, held] = await Promise.all([readSettings(db), spentThisMonth(db, now), heldByOpenTasks(db, randomUUID())]);
  return spent + held + centsToMicro(cents) <= centsToMicro(settings.teamMonthlyCapCents);
}

/** Write a session's cost to the ledger: one row per session, brought up to date as it grows. */
export async function recordSessionCost(db: Db, now: Date, task: Task, model: string, cost: { costMicroUsd: number; activeSeconds: number }): Promise<void> {
  if (!task.sessionId) return;
  const outcome = ledgerOutcome(task.state, task.stateReason);
  await db
    .insert(aiUsage)
    .values({
      feature: LEDGER_FEATURE,
      provider: "anthropic",
      model,
      // The person who gave the task: the one the spending is for.
      actorId: task.setBy,
      entity: "ai_tasks",
      entityId: task.id,
      aiEmployeeId: task.employeeId,
      aiTaskId: task.id,
      sessionId: task.sessionId,
      costMicroUsd: cost.costMicroUsd,
      runtimeSeconds: cost.activeSeconds,
      outcome,
      createdAt: now,
    })
    .onConflictDoUpdate({ target: aiUsage.sessionId, set: { costMicroUsd: cost.costMicroUsd, runtimeSeconds: cost.activeSeconds, outcome } });
}
