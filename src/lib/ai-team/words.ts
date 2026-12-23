import { firstName } from "../dashboard";

/**
 * The few sentences the AI team's pages build from data. Pure, so the wording can be tested.
 * UK time throughout.
 */

const ZONE = "Europe/London";
const time = (at: Date) => at.toLocaleTimeString("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" });
const day = (at: Date) => at.toLocaleDateString("en-GB", { timeZone: ZONE, day: "numeric", month: "short" });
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

/** Who may start the team again, said to the person reading: "Only Ama can start them again." */
export function onlyCanStart(starters: (string | null)[], youAreOne: boolean, what = "them"): string {
  if (youAreOne && starters.length <= 1) return `Only you can start ${what} again.`;
  const names = starters.map(called);
  if (!names.length) return `Only the founder can start ${what} again.`;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
  return `Only ${list} can start ${what} again.`;
}

/** Where an unfinished task stands, for the list of what stopping will interrupt. */
export function taskNow(task: { state: string; startedAt: Date | null }): string {
  if (task.state === "waiting") return "Waiting for an answer.";
  if (task.state === "working" && task.startedAt) return `Started at ${time(task.startedAt)}.`;
  return "Not started yet.";
}
