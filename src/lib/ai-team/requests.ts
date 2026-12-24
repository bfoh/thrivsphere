import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { aiRequests, type AiRequestOption } from "@/db/schema";
import { usd } from "@/lib/ai/budget-rules";
import { TASK_LIMITS, TIMING } from "./config";
import type { Db, Task } from "./context";
import { DAY_MS } from "./rules";

/**
 * What the system itself puts in the inbox, and what a person's answer means. Every word of a
 * system request is written here, by code, so none carries text the model wrote.
 */

/** Why the system raised a request. A task has at most one open request per cause. */
export type SystemRequest = { trigger: "budget_reached"; limitCents: number; moreCents: number } | { trigger: "stalled" } | { trigger: "tool_limit" } | { trigger: "too_many_refusals" };
export type SystemTrigger = SystemRequest["trigger"];

/**
 * The system requests that ask something. They are withdrawn when their task ends. The others
 * tell a person that a task ended, and stay until they are read.
 */
export const QUESTIONS: SystemTrigger[] = ["budget_reached", "stalled"];

/** A question with two answers: carry on, in the words given, or stop. Stopping is recommended and is what silence means. */
const carryOnOrStop = (carryOn: string) => ({
  options: [
    { label: carryOn, means: "continue" },
    { label: "Stop the task", means: "stop" },
  ] satisfies AiRequestOption[],
  recommended: 1,
  ifNoAnswer: "stop_task",
});
/** Something a person is told. There is nothing to answer. */
const notice = { options: [] as AiRequestOption[], recommended: null, ifNoAnswer: "nothing" };

function describe(request: SystemRequest) {
  switch (request.trigger) {
    case "budget_reached":
      return {
        kind: "budget" as const,
        ask: `This task reached its spending limit of ${usd(request.limitCents / 100)} before it finished.`,
        ...carryOnOrStop(`Let it carry on, with up to ${usd(request.moreCents / 100)} more`),
      };
    case "stalled":
      return { kind: "blocked" as const, ask: `This task has shown no activity for ${TIMING.stalledMinutes} minutes.`, ...carryOnOrStop("Keep waiting") };
    case "tool_limit":
      return { kind: "blocked" as const, ask: `This task was ended because it took more than ${TASK_LIMITS.toolCalls} steps without finishing.`, ...notice };
    case "too_many_refusals":
      return { kind: "blocked" as const, ask: `This task was ended because the AI employee tried ${TASK_LIMITS.refusals} things it is not allowed to do.`, ...notice };
  }
}

/** Put an item in the inbox on a task's behalf. Raising the same one twice does nothing. Returns whether it was new. */
export async function raiseSystemRequest(db: Db, now: Date, task: Pick<Task, "id" | "employeeId">, request: SystemRequest): Promise<boolean> {
  const rows = await db
    .insert(aiRequests)
    .values({
      taskId: task.id,
      employeeId: task.employeeId,
      raisedBy: "system",
      trigger: request.trigger,
      ...describe(request),
      answerBy: new Date(now.getTime() + TIMING.answerDays * DAY_MS),
      createdAt: now,
    })
    // One open request per cause per task (a partial unique index).
    .onConflictDoNothing()
    .returning({ id: aiRequests.id });
  return rows.length > 0;
}

const Answer = z.object({ choice: z.number().int().min(0) });

/**
 * Record a person's answer to an open request: which of its options they picked.
 * False when the request is no longer open, or the choice is not one it offers.
 */
export async function answerRequest(db: Db, now: Date, requestId: string, choice: number, answeredBy: string | null): Promise<boolean> {
  const open = and(eq(aiRequests.id, requestId), eq(aiRequests.state, "open"));
  const [request] = await db.select({ options: aiRequests.options }).from(aiRequests).where(open).limit(1);
  if (!request || !Answer.safeParse({ choice }).success || !request.options[choice]) return false;
  const rows = await db.update(aiRequests).set({ state: "answered", answer: { choice }, answeredBy, answeredAt: now }).where(open).returning({ id: aiRequests.id });
  return rows.length > 0;
}

/**
 * Mark something the system told a person as read. Only for items that ask nothing: a question is
 * answered, not dismissed. False when it is no longer open or it does ask something.
 */
export async function markRead(db: Db, now: Date, requestId: string, readBy: string | null): Promise<boolean> {
  const rows = await db
    .update(aiRequests)
    // Nothing follows from reading it, so there is nothing left to deliver.
    .set({ state: "answered", answer: { read: true }, answeredBy: readBy, answeredAt: now, deliveredAt: now })
    .where(and(eq(aiRequests.id, requestId), eq(aiRequests.state, "open"), sql`jsonb_array_length(${aiRequests.options}) = 0`))
    .returning({ id: aiRequests.id });
  return rows.length > 0;
}

/** What an answer means for the task. Anything that cannot be read means stop, which is the safe side. */
export function answerMeans(request: { options: AiRequestOption[]; answer: unknown }): "continue" | "stop" {
  const answer = Answer.safeParse(request.answer);
  const chosen = answer.success ? request.options[answer.data.choice] : undefined;
  return chosen?.means === "continue" ? "continue" : "stop";
}
