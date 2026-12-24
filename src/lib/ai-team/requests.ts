import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { aiRequests, type AiRequestOption } from "@/db/schema";
import { usd } from "@/lib/ai/budget-rules";
import { personalDataFound } from "@/lib/ai/personal-data";
import { TASK_LIMITS, TIMING } from "./config";
import type { Db, Task } from "./context";
import { DAY_MS } from "./rules";
import { day, weekdayTime } from "./words";

/**
 * What goes in the inbox, and what a person's answer means.
 *
 * Two kinds of item. One the system raises: every word of it is written here, by code, so none
 * carries text the model wrote. The other an AI employee raises by asking a person: its words
 * are the AI employee's, and the pages always show them as such.
 */

/** Why the system raised a request. A task has at most one open request per cause. */
export type SystemRequest =
  | { trigger: "budget_reached"; limitCents: number; moreCents: number }
  | { trigger: "stalled" }
  | { trigger: "tool_limit" }
  | { trigger: "too_many_refusals" }
  /** One ability was refused three times in a task. `tool` is its label; `reasons` are fixed words, one per refusal. */
  | { trigger: "tool_refused"; tool: string; reasons: string[] }
  /** One ability failed twice in a task, through a fault of the system's. */
  | { trigger: "tool_failed"; tool: string }
  /** The task ended and the system could not find a result. `said`: the AI employee had said it finished. */
  | { trigger: "not_verified"; said: boolean }
  | { trigger: "declined" }
  /** `which`: the tests that failed, by the title a person gave each, and why in fixed words. */
  | { trigger: "tests_failed"; failed: number; of: number; which: { title: string; why: string }[] }
  | { trigger: "tests_passed"; of: number }
  /** A regular duty was due and did not start. `title` is the duty's own, as a person wrote it; `why` is fixed words; `next` is when it is due again. */
  | { trigger: "duty_not_started"; title: string; on: Date; why: string; next: Date }
  /** A person asked the developer for an ability the system does not have. `by` is their first name; `words` are theirs, checked for personal details. */
  | { trigger: "ability_wanted"; by: string; words: string };
export type SystemTrigger = SystemRequest["trigger"];

/** The one cause every question from an AI employee is filed under, so a task has one open question at a time. */
export const ASK = "ask";
/**
 * The cause a person's "stop this task" is filed under. It is stored the way every answer to a
 * task is, already answered and not yet delivered, so the call that next looks at the task ends it.
 */
export const STOP_ASKED = "stop_asked";
/** How long a person's own answer may be. */
export const OWN_ANSWER_MAX = 1000;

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

/** "a (twice); b" from one reason per refusal. */
function counted(reasons: string[]): string {
  const seen = new Map<string, number>();
  for (const reason of reasons) seen.set(reason, (seen.get(reason) ?? 0) + 1);
  const times = (n: number) => (n === 1 ? "" : n === 2 ? " (twice)" : ` (${n} times)`);
  return [...seen].map(([reason, n]) => `${reason}${times(n)}`).join("; ");
}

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
    case "tool_refused":
      return {
        kind: "blocked" as const,
        ask: `The AI employee tried "${request.tool}" three times in this task and the system refused it each time: ${counted(request.reasons)}. The task is waiting.`,
        ...carryOnOrStop("Let it keep trying"),
      };
    case "tool_failed":
      return { kind: "blocked" as const, ask: `"${request.tool}" failed twice during this task. The fault is the system's, not the AI employee's.`, ...notice, forDeveloper: true };
    case "not_verified":
      return {
        kind: "blocked" as const,
        ask: request.said
          ? "The AI employee said it had finished this task, but the system could not find what it filed. Treat the task as not done."
          : "This task ended without the AI employee saying it had finished, and the system found nothing filed. Treat the task as not done.",
        ...notice,
      };
    case "declined":
      return { kind: "blocked" as const, ask: "The AI declined this task. It gives no reason the system can pass on. Nothing was filed.", ...notice };
    case "tests_failed":
      return {
        kind: "training" as const,
        ask: `${request.failed} of ${request.of} saved ${request.of === 1 ? "test" : "tests"} failed, so the change is not in use yet. ${request.which.map((f) => `“${f.title}”: ${f.why}.`).join(" ")}`.trim(),
        options: [
          { label: "Put it into use anyway", means: "continue" },
          { label: "Leave it out of use", means: "stop" },
        ] satisfies AiRequestOption[],
        recommended: 1,
        ifNoAnswer: "keep_current",
      };
    case "tests_passed":
      return { kind: "training" as const, ask: request.of === 1 ? "The saved test passed, so the change is now in use." : `All ${request.of} saved tests passed, so the change is now in use.`, ...notice };
    case "ability_wanted":
      return { kind: "access" as const, ask: `${request.by} asked for a new ability for this AI employee: “${request.words}”`, ...notice, forDeveloper: true };
    case "duty_not_started":
      return { kind: "blocked" as const, ask: `The regular duty “${request.title}” did not start on ${day(request.on)}: ${request.why}. It is due again on ${weekdayTime(request.next)}.`, ...notice };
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

/** The cause a regular duty's item is filed under. It carries the duty, because there is no task to carry it. */
export const dutyTrigger = (dutyId: string) => `duty_not_started:${dutyId}`;

/**
 * Tell a person that a regular duty did not start. Nothing was given, so there is no task to hang
 * the item on, and the rule of one open item for each cause and task does not reach it. A duty
 * has one open item at most all the same: while one is unread, a later miss adds nothing.
 * Only the caller that claimed the duty's run gets here, so two never look at once.
 */
export async function raiseDutyRequest(db: Db, now: Date, duty: { id: string; employeeId: string }, request: Extract<SystemRequest, { trigger: "duty_not_started" }>): Promise<boolean> {
  const trigger = dutyTrigger(duty.id);
  const [open] = await db.select({ id: aiRequests.id }).from(aiRequests).where(and(eq(aiRequests.trigger, trigger), eq(aiRequests.state, "open"))).limit(1);
  if (open) return false;
  await db.insert(aiRequests).values({
    employeeId: duty.employeeId,
    raisedBy: "system",
    ...describe(request),
    trigger,
    answerBy: new Date(now.getTime() + TIMING.answerDays * DAY_MS),
    createdAt: now,
  });
  return true;
}

/** How long a person's request for a new ability may be. */
export const ABILITY_ASK = { min: 10, max: 600 } as const;

/**
 * File a person's request for a new ability on the developer's list. It is about an AI employee,
 * not a task, and each one is kept: asking twice is two requests.
 */
export async function raiseAbilityRequest(db: Db, now: Date, employeeId: string, request: Extract<SystemRequest, { trigger: "ability_wanted" }>): Promise<void> {
  await db.insert(aiRequests).values({ employeeId, raisedBy: "system", trigger: request.trigger, ...describe(request), answerBy: new Date(now.getTime() + TIMING.answerDays * DAY_MS), createdAt: now });
}

/** The kinds of thing an AI employee may ask a person for. */
export const QUESTION_KINDS = ["question", "access", "training", "exception", "blocked"] as const;
export type Question = {
  kind: (typeof QUESTION_KINDS)[number];
  ask: string;
  tried: string | null;
  options: string[];
  /** Which option it suggests, by its place in the list, from 0. */
  recommended: number;
};

/**
 * Put an AI employee's question in the inbox. The task then waits for the answer. Returns the
 * item's id, or null when the task already has a question open.
 *
 * Asking for an ability it has not been given is something only the developer can settle, so it
 * goes to the developer's list. If nobody answers in time the task stops: silence never lets an
 * AI employee go ahead.
 */
export async function raiseQuestion(db: Db, now: Date, task: Pick<Task, "id" | "employeeId">, q: Question): Promise<string | null> {
  const rows = await db
    .insert(aiRequests)
    .values({
      taskId: task.id,
      employeeId: task.employeeId,
      raisedBy: "ai_employee",
      trigger: ASK,
      kind: q.kind,
      ask: q.ask,
      tried: q.tried,
      options: q.options.map((label) => ({ label })),
      recommended: q.recommended,
      ifNoAnswer: "stop_task",
      answerBy: new Date(now.getTime() + TIMING.answerDays * DAY_MS),
      forDeveloper: q.kind === "access",
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: aiRequests.id });
  return rows[0]?.id ?? null;
}

const Choice = z.object({ choice: z.number().int().min(0) });
const Own = z.object({ text: z.string().trim().min(1).max(OWN_ANSWER_MAX) });

/** An answer: one of the item's options, by its place in the list, or the person's own words. */
export type Answer = number | { text: string };

/**
 * Record a person's answer to an open request. False when the request is no longer open, the
 * choice is not one it offers, or own words are given to an item that takes none or hold
 * personal details: only a question from an AI employee can be answered in a person's own words.
 */
export async function answerRequest(db: Db, now: Date, requestId: string, given: Answer, answeredBy: string | null): Promise<boolean> {
  const open = and(eq(aiRequests.id, requestId), eq(aiRequests.state, "open"));
  const [request] = await db.select({ options: aiRequests.options, raisedBy: aiRequests.raisedBy }).from(aiRequests).where(open).limit(1);
  if (!request) return false;
  let answer: Record<string, unknown>;
  if (typeof given === "number") {
    if (!Choice.safeParse({ choice: given }).success || !request.options[given]) return false;
    answer = { choice: given };
  } else {
    const own = Own.safeParse(given);
    // The words go to the AI employee, so they may hold nothing about a client or anyone's contact details.
    if (!own.success || request.raisedBy !== "ai_employee" || personalDataFound(own.data.text)) return false;
    answer = { text: own.data.text };
  }
  const rows = await db.update(aiRequests).set({ state: "answered", answer, answeredBy, answeredAt: now }).where(open).returning({ id: aiRequests.id });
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

type Answered = { options: AiRequestOption[]; answer: unknown };

/** What a person answered, in words: the option they picked, or what they wrote. Null when there is no readable answer. */
export function answerWords(request: Answered): string | null {
  const choice = Choice.safeParse(request.answer);
  if (choice.success) return request.options[choice.data.choice]?.label ?? null;
  const own = Own.safeParse(request.answer);
  return own.success ? own.data.text : null;
}

/**
 * What an answer means for the task. Any answer to an AI employee's own question lets it carry
 * on: the answer is what it was waiting for. For a question the system asked, the option says
 * which, and anything that cannot be read means stop, which is the safe side.
 */
export function answerMeans(request: Answered & { raisedBy?: string }): "continue" | "stop" {
  if (request.raisedBy === "ai_employee") return answerWords(request) === null ? "stop" : "continue";
  const answer = Choice.safeParse(request.answer);
  const chosen = answer.success ? request.options[answer.data.choice] : undefined;
  return chosen?.means === "continue" ? "continue" : "stop";
}

/** A person's answer as the AI employee that asked is told it. The frame is written here; only the answer is the person's. */
export function answerForModel(request: Answered): string {
  const picked = Choice.safeParse(request.answer).success;
  const words = answerWords(request) ?? "";
  return [`A person has answered your question.`, picked ? `They chose: ${words}` : `Their answer: ${words}`, "Carry on with the task in line with this answer."].join("\n");
}
