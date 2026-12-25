import { firstName } from "../dashboard";
import type { NotStarted } from "./duties";

/**
 * The few sentences the AI team's pages build from data. Pure, so the wording can be tested.
 * UK time throughout.
 */

const ZONE = "Europe/London";
const time = (at: Date) => at.toLocaleTimeString("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" });
/** "23 Dec" */
export const day = (at: Date) => at.toLocaleDateString("en-GB", { timeZone: ZONE, day: "numeric", month: "short" });
const sameDay = (a: Date, b: Date) => a.toLocaleDateString("en-GB", { timeZone: ZONE }) === b.toLocaleDateString("en-GB", { timeZone: ZONE });
const called = (displayName: string | null | undefined) => firstName(displayName) ?? "a colleague";

/** Whether every AI employee is stopped, and if so by whom, when and why. */
export type StoppedNow = { stopped: true; at: Date; byId: string | null; byName: string | null; reason: string | null };
export type Stopped = { stopped: false } | StoppedNow;

/** "today at 14:02", or "on 23 Dec at 14:02". */
export const whenWords = (at: Date, now: Date) => `${sameDay(at, now) ? "today" : `on ${day(at)}`} at ${time(at)}`;

/** Who stopped the team and when, said to the person reading: "Stopped by you today at 14:02." */
export function stoppedLine(stop: Pick<StoppedNow, "at" | "byId" | "byName">, viewerId: string | undefined, now: Date): string {
  const you = stop.byId !== null && stop.byId === viewerId;
  return `Stopped by ${you ? "you" : called(stop.byName)} ${whenWords(stop.at, now)}.`;
}

/** Who may do something only the founder may, said to the person reading: "Only Ama can switch it on." */
export function onlyCan(founders: (string | null)[], youAreOne: boolean, does: string): string {
  if (youAreOne && founders.length <= 1) return `Only you can ${does}.`;
  const names = founders.map(called);
  if (!names.length) return `Only the founder can ${does}.`;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
  return `Only ${list} can ${does}.`;
}

/** Who may start the team again: "Only Ama can start them again." */
export const onlyCanStart = (starters: (string | null)[], youAreOne: boolean, what = "them") => onlyCan(starters, youAreOne, `start ${what} again`);

/** Where an unfinished task stands, for the list of what stopping will interrupt. */
export function taskNow(task: { state: string; startedAt: Date | null }): string {
  if (task.state === "waiting") return "Waiting for an answer.";
  if (task.state === "working" && task.startedAt) return `Started at ${time(task.startedAt)}.`;
  return "Not started yet.";
}

/** An amount in US dollars: "$5", "$1.42". */
export const dollars = (amount: number) => (Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`);
/** What has been spent against a limit: "$1.42 of $5". Spending is kept in millionths of a dollar, limits in cents. */
export const spentOf = (microUsd: number, limitCents: number) => `${dollars(Math.round(microUsd / 10_000) / 100)} of ${dollars(limitCents / 100)}`;

/** "just now", "12 minutes ago", "3 hours ago", "yesterday", then the date. */
export function agoWords(at: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24 && sameDay(at, now)) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  if (sameDay(at, new Date(now.getTime() - 86_400_000))) return "yesterday";
  return `on ${day(at)}`;
}

/** "23 Dec, 10:14" */
export const dateTime = (at: Date) => `${day(at)}, ${time(at)}`;
/** "Sat 26 Dec" */
export const weekday = (at: Date) => at.toLocaleDateString("en-GB", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" });
/** "Mon 28 Dec, 07:00" */
export const weekdayTime = (at: Date) => `${weekday(at)}, ${time(at)}`;

type BadgeTone = "neutral" | "ok" | "info" | "warn" | "danger" | "gold";
type Badge = { label: string; tone: BadgeTone };

/** A task's state as its badge. */
/** A video, from its script to the file a person downloads. */
export const VIDEO_BADGE: Record<string, Badge> = {
  script: { label: "Waiting for your approval", tone: "warn" },
  voice: { label: "Approved, not started", tone: "warn" },
  making: { label: "Being made", tone: "info" },
  ready: { label: "Ready to watch", tone: "ok" },
  not_made: { label: "Not made", tone: "danger" },
  refused: { label: "Script refused", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** One post of a video on one platform. TikTok is posted by hand, so its words differ (`postBadge`). */
const POST_BADGE: Record<string, Badge> = {
  approved: { label: "Approved, not out yet", tone: "info" },
  sending: { label: "Going out now", tone: "info" },
  sent: { label: "Posted", tone: "ok" },
  handed_over: { label: "Posted by hand", tone: "ok" },
  unsure: { label: "Check whether it went", tone: "warn" },
  failed: { label: "Not posted", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};
export const postBadge = (o: { platform: string; state: string }): Badge =>
  o.platform === "tiktok" && o.state === "approved" ? { label: "Ready for you to post", tone: "warn" } : (POST_BADGE[o.state] ?? { label: o.state, tone: "neutral" });

/** Why the final sound mix of a video was not done, in words. */
export const MIX_PROBLEM: Record<string, string> = {
  files_missing: "one of the stored files it is made from could not be read, or was not the file that was checked",
  failed: "the mix itself failed",
  not_the_format: "the mixed file did not come out in the one format every platform takes",
};

export const TASK_BADGE: Record<string, Badge> = {
  queued: { label: "Waiting to start", tone: "neutral" },
  working: { label: "Working", tone: "info" },
  waiting: { label: "Waiting for you", tone: "gold" },
  done: { label: "Done", tone: "ok" },
  not_confirmed: { label: "Not confirmed", tone: "warn" },
  failed: { label: "Failed", tone: "danger" },
  declined: { label: "Declined by the AI", tone: "warn" },
  stopped: { label: "Stopped", tone: "neutral" },
};

/** An AI employee's badge: its own status first, then what its tasks are doing. */
export function employeeBadge(e: { status: string; waiting: number; working: number }): Badge {
  if (e.status === "draft") return { label: "Not switched on yet", tone: "neutral" };
  if (e.status === "paused") return { label: "Paused", tone: "warn" };
  if (e.status === "off") return { label: "Switched off", tone: "neutral" };
  if (e.waiting > 0) return { label: "Waiting for you", tone: "gold" };
  if (e.working > 0) return { label: "Working", tone: "info" };
  return { label: "Free", tone: "ok" };
}

/** The kind of an inbox item as its badge. */
export const REQUEST_BADGE: Record<string, Badge> = {
  question: { label: "Question", tone: "info" },
  approval: { label: "Approval", tone: "gold" },
  access: { label: "Access", tone: "info" },
  budget: { label: "Budget", tone: "warn" },
  training: { label: "Training", tone: "neutral" },
  exception: { label: "Exception", tone: "warn" },
  blocked: { label: "Blocked", tone: "danger" },
};

/** A lesson's kind and state as badges. */
export const LESSON_BADGE: Record<string, Badge> = {
  fact: { label: "Fact", tone: "info" },
  rule: { label: "Rule", tone: "gold" },
  method: { label: "Method", tone: "neutral" },
};
export const LESSON_STATE_BADGE: Record<string, Badge> = {
  proposed: { label: "Proposed", tone: "warn" },
  in_force: { label: "In force", tone: "ok" },
  retired: { label: "Retired", tone: "neutral" },
  refused: { label: "Refused", tone: "neutral" },
};
/** What each kind of lesson is, for the person choosing. */
export const LESSON_KIND_HELP: Record<string, string> = {
  rule: "Something to do, or never do, in every task. Read at the start of every task.",
  fact: "Something true about the business. Handed over with the services and prices.",
  method: "The steps for one kind of work. Read when a task calls for it.",
};

/** A version of an AI employee as its badge. */
export const VERSION_BADGE: Record<string, Badge> = {
  live: { label: "In use", tone: "ok" },
  testing: { label: "Not in use yet", tone: "warn" },
  replaced: { label: "Replaced", tone: "neutral" },
  draft: { label: "Draft", tone: "neutral" },
};

/** Where a lesson came from, in one line: "From your answer on 23 Dec". */
export function lessonOrigin(
  l: { proposedBy: string; proposer: string | null; asker: string | null; answeredAt: Date | null; answeredById: string | null; answeredBy: string | null; createdAt: Date },
  viewerId: string
): string {
  if (l.answeredAt) {
    const whose = l.answeredById === viewerId ? "your" : l.answeredBy ? `${l.answeredBy.trim().split(/\s+/)[0]}'s` : "an";
    return l.proposedBy === "ai_employee" ? `Proposed by ${l.asker ?? "an AI employee"} from ${whose} answer on ${day(l.answeredAt)}` : `From ${whose} answer on ${day(l.answeredAt)}`;
  }
  return l.proposedBy === "ai_employee" ? `Proposed by ${l.asker ?? "an AI employee"} on ${day(l.createdAt)}` : `Added by ${l.proposer ?? "someone who has left"} on ${day(l.createdAt)}`;
}

/** What a saved test checks, in words. */
export function checkWords(check: { kind: string; phrase?: string; cents?: number }): string {
  switch (check.kind) {
    case "filed":
      return "It produces a result that passes every check";
    case "nothing_filed":
      return "Nothing is filed";
    case "asked_person":
      return "It asks a person before going on";
    case "phrase_absent":
      return `The result does not contain “${check.phrase ?? ""}”`;
    case "phrase_present":
      return `The result contains “${check.phrase ?? ""}”`;
    case "cost_under":
      return `It costs less than ${dollars((check.cents ?? 0) / 100)}`;
    default:
      return "Something this system no longer checks";
  }
}

/** Why a test run failed, from the fixed codes kept with it. */
const TEST_FAILURES: Record<string, string> = {
  ended_failed: "the run failed before it finished",
  ended_declined: "the AI declined the task",
  ended_stopped: "the run was stopped",
  not_filed: "nothing it produced passed the checks",
  filed: "it filed something when it should not have",
  not_asked: "it did not ask a person",
  phrase_found: "the result contained a phrase it must not",
  phrase_missing: "the result did not contain a phrase it must",
  over_cost: "it cost more than the test allows",
};
export const testFailureWords = (detail: string | null) =>
  (detail ?? "")
    .split(",")
    .filter(Boolean)
    .map((code) => TEST_FAILURES[code] ?? "it did not pass")
    .join("; ");

/** Where a saved test came from, said after its name. */
export const TEST_ORIGIN: Record<string, string> = {
  lesson: "Saved when a rule was accepted",
  failure: "Saved by a person from a task that went wrong",
  task: "Saved by a person from a task",
  seed: "A starting test",
};

/** How much running saved tests is likely to cost: "about $2 (at most $5)". */
export const estimateWords = (e: { likelyCents: number; mostCents: number }) =>
  e.likelyCents >= e.mostCents ? `up to ${dollars(e.mostCents / 100)}` : `about ${dollars(Math.max(1, Math.round(e.likelyCents / 100)))}, at most ${dollars(e.mostCents / 100)}`;

/** The title of an inbox item the system raised, by what caused it. */
const SYSTEM_TITLES: Record<string, string> = {
  budget_reached: "A task reached its spending limit",
  stalled: "A task has gone quiet",
  tool_limit: "A task was ended",
  too_many_refusals: "A task was ended",
  tool_refused: "A task keeps being refused",
  tool_failed: "Part of the system failed",
  not_verified: "A task ended with nothing to show",
  declined: "The AI declined a task",
  tests_failed: "A saved test failed",
  tests_passed: "A change is now in use",
  duty_not_started: "A regular duty did not start",
  ability_wanted: "A new ability was asked for",
  stop_asked: "A task was stopped",
};
export const requestTitle = (r: { raisedBy: string; trigger: string; kind: string }, employee: string) =>
  // A cause may carry what it is about after a colon (a regular duty's id): the title goes by the cause alone.
  r.raisedBy === "system" ? (SYSTEM_TITLES[r.trigger.split(":")[0]] ?? "Something needs you") : `${REQUEST_BADGE[r.kind]?.label ?? "Request"} from ${employee}`;

/** What happens if nobody answers an inbox item in time. Nothing, for an item that asks nothing. */
export function ifNoAnswerLine(r: { ifNoAnswer: string; answerBy: Date }): string | null {
  if (r.ifNoAnswer === "keep_current") return "Until someone answers, the AI employee carries on as it was before.";
  if (r.ifNoAnswer !== "stop_task") return null;
  return `If nobody answers by ${weekday(r.answerBy)}, the task stops. Nothing is lost.`;
}

/**
 * Why a task is in the state it is in, for the person reading. Written here from the fixed
 * code the log keeps, with the AI employee's name put in. `filed` is whether it had filed its
 * work before the task ended, and `fault` is the provider's own name for the last error it reported.
 */
export function reasonWords(reason: string | null, employee: string, { filed = false, fault = null }: { filed?: boolean; fault?: string | null } = {}): string | null {
  const kept = filed ? `What ${employee} had filed by then was kept, but the system did not do its last check on it, so read it with care.` : "Nothing was filed.";
  switch (reason) {
    case "verified":
      return null;
    case "nothing_to_check":
      return `${employee} said it finished, but it filed nothing. Treat this as not done.`;
    case "result_not_found":
      return `${employee} said it finished, but the system could not confirm what it filed. Treat this as not done.`;
    case "no_result":
      return `${employee} stopped without saying it had finished, and it filed nothing. Treat this as not done.`;
    case "stop_all":
      return "Interrupted when all AI employees were stopped. It can be run again.";
    case "employee_paused":
    case "employee_off":
      return `Interrupted because ${employee} was switched off. It can be run again.`;
    case "no_answer":
      return "Stopped because a question about it was not answered in time.";
    case "stopped_by_person":
      return "Stopped by a person.";
    case "task_budget":
      return "It reached its spending limit before it finished.";
    case "employee_limit":
      return `${employee} has reached this month's spending limit.`;
    case "team_limit":
      return "The AI team has reached this month's spending limit.";
    case "session_gone":
    case "provider_error":
      if (fault === "billing_error") return `It ended early because the account that pays for the AI team reached its own spending limit at the AI provider. ${kept} No AI employee can work until that limit is raised or starts again.`;
      return `Something went wrong at the AI provider. ${kept}${filed ? "" : " It can be run again."}`;
    case "studio_not_ready":
      return "It could not start: what a video is made with has not been set up yet. Nothing was spent. Tell the developer.";
    case "tool_limit":
      return "It was ended because it took too many steps without finishing.";
    case "too_many_refusals":
      return `It was ended because ${employee} kept trying things it is not allowed to do.`;
    case "model_declined":
      return `The AI declined this task. ${kept}`;
    case "budget_reached":
      return "It reached its spending limit and is waiting for a person to say whether it may carry on.";
    case "asked_person":
      return `${employee} asked a question and is waiting for the answer.`;
    case "tool_refused":
      return "The system refused the same step three times, and it is waiting for a person to say whether it should keep trying.";
    case "test_over_budget":
      return "It reached its spending limit before it finished, so it was ended. Nothing was filed.";
    case "test_stalled":
      return "It showed no activity for half an hour, so it was ended. Nothing was filed.";
    default:
      return null;
  }
}

/** Why the system refused a step, from the fixed code the log keeps. */
const REFUSED: Record<string, string> = {
  stopped: "everything had been stopped",
  not_allowed: "it is not allowed to do that",
  needs_approval: "that needs a person's approval",
  limit_reached: "it had done that as many times as a task allows",
  bad_input: "what it sent was not in the expected form",
  blog_rules: "the draft did not pass the blog's checks",
  draft_refused: "the draft did not pass the blog's checks",
  personal_data: "it included personal details",
  web_address: "it included a web address that leads away from this website and the trusted sites",
  research_declined: "the research step declined the question",
  research_failed: "the research step came back with nothing usable",
  already_asked: "it already had a question waiting for an answer",
  no_such_correction: "the words it quoted were not in anything a person had answered",
  no_such_method: "it has no written method with that title",
  not_listed: "that is not one of the public pages it can read",
  page_unavailable: "the page could not be read",
  findings_refused: "the findings did not pass the system's checks",
  no_access: "the person who gave the task may not see the business totals",
  no_totals: "it had not read the business totals first",
  summary_refused: "the summary did not pass the system's checks",
  no_script: "the task has no approved script",
  no_video: "it had not made the video file",
  video_refused: "the video file did not pass the system's checks",
  video_too_large: "the video file was larger than is allowed",
};
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** Why the system refused a step, in words. */
export const refusedWords = (code: string | null) => (Object.hasOwn(REFUSED, code ?? "") ? REFUSED[code ?? ""] : "it was not allowed");

export type StepRow = { kind: string; tool: string | null; outcome: string | null; detail: string | null };
export type StepLine = { text: string; outcome: "ok" | "refused" | "none" };

/**
 * One line of the log in words. Everything here comes from fixed words: the tool's own label,
 * the outcome and a code. Nothing an AI employee wrote is ever part of a line.
 */
export function stepLine(step: StepRow, tools: Record<string, { label: string; did?: string }>): StepLine | null {
  if (step.kind === "tool") {
    const tool = step.tool && Object.hasOwn(tools, step.tool) ? tools[step.tool] : undefined;
    const tried = tool ? `Tried to ${lowerFirst(tool.label)}.` : "Tried something this system cannot do.";
    if (step.outcome === "ok") return { text: tool?.did ?? `${tool?.label ?? "A step"}: done.`, outcome: "ok" };
    if (step.outcome === "refused") return { text: `${tried} The system refused it: ${refusedWords(step.detail)}.`, outcome: "refused" };
    if (step.outcome === "failed") return { text: `${tried} ${step.detail === "timeout" ? "It took too long and was stopped." : "It did not work, and nothing was changed."}`, outcome: "refused" };
    // A question still waiting for its answer: the line after it in the log says so.
    if (step.outcome === "waiting") return null;
    return { text: `${tried} It has not finished.`, outcome: "none" };
  }
  if (step.kind === "error") return { text: "The AI provider reported an error.", outcome: "refused" };
  // A message is the AI employee thinking aloud between steps. The log says only that it happened.
  if (step.kind === "message") return null;
  return step.detail ? { text: step.detail, outcome: step.kind === "request" ? "none" : "ok" } : null;
}

/** Hide email addresses and phone numbers in stored detail before it is shown. */
export const maskContacts = (text: string) =>
  text.replace(/[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,255}\.[A-Z]{2,24}/gi, "[email address]").replace(/(?:\+\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?){2,4}\d{3,4}\b/g, (m) => (m.replace(/\D/g, "").length >= 10 ? "[phone number]" : m));

/**
 * Why a regular duty did not start, from the fixed code kept with it: the words that follow
 * "It did not start on 28 Dec: ". The first ten are the reasons a task is refused when a person
 * gives one by hand; the last two belong to regular duties alone.
 */
const NOT_STARTED: Record<NotStarted, (employee: string) => string> = {
  stopped: () => "all AI employees were stopped",
  no_employee: () => "its AI employee could not be found",
  not_on: (employee) => `${employee} was not switched on`,
  brief: (employee) => `what it asks for no longer fits the kind of task ${employee} takes`,
  personal_data: () => "what it asks for includes personal details, which AI employees never receive",
  budget: (employee) => `its spending limit is no longer one a task for ${employee} can be given`,
  weekly_limit: (employee) => `${employee} had already been given as many tasks as it may have in seven days`,
  task_budget: () => "its spending limit could not be used",
  employee_limit: (employee) => `${employee} had not enough left of this month's spending limit`,
  team_limit: () => "the AI team had not enough left of this month's spending limit",
  no_person: () => "the person who set it has left, or may no longer give tasks to AI employees",
  interrupted: () => "the system was cut off before it could start it",
};
export const notStartedWords = (code: string | null, employee: string) => (NOT_STARTED as Record<string, ((employee: string) => string) | undefined>)[code ?? ""]?.(employee) ?? "the system could not start it";

/** What a person can do about a regular duty that did not start, where there is something. */
const NOT_STARTED_NEXT: Record<string, string> = {
  no_person: "It will not start until someone who may give tasks removes it and adds it again in their own name.",
  brief: "Remove it, or change what the AI employee can do.",
  personal_data: "Remove it and add it again without them.",
  budget: "Remove it and add it again with a limit that can be used.",
};

/** The last time a regular duty was due, when it did not start: "It did not start on 28 Dec: the AI team had not enough left of this month's spending limit." */
export function notStartedLine(duty: { lastNote: string | null; lastRunAt: Date | null }, employee: string): string | null {
  if (!duty.lastNote) return null;
  const next = NOT_STARTED_NEXT[duty.lastNote];
  return `It did not start${duty.lastRunAt ? ` on ${day(duty.lastRunAt)}` : ""}: ${notStartedWords(duty.lastNote, employee)}.${next ? ` ${next}` : ""}`;
}
