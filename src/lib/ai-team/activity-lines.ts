import { firstName } from "../dashboard";
import { addDays, formatZonedDate, zonedDayOfWeek } from "../time";
import { refusedWords } from "./words";

/**
 * The words and the dates of the "Activity and cost" page. Pure, so both can be tested.
 * UK time throughout, and a week starts on a Monday.
 */

const UK = "Europe/London";

/** The Monday a moment's week begins on, in UK time, as "2026-12-21". */
export const weekKey = (at: Date) => addDays(formatZonedDate(at, UK), -((zonedDayOfWeek(at, UK) + 6) % 7));

/** The last `n` weeks up to the one `now` falls in, oldest first, each as its Monday. */
export function weekKeys(now: Date, n: number): string[] {
  const last = weekKey(now);
  return Array.from({ length: n }, (_, i) => addDays(last, -7 * (n - 1 - i)));
}

const dated = (key: string, options: Intl.DateTimeFormatOptions) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...options });
/** "21 Dec" */
export const weekLabel = (key: string) => dated(key, { day: "numeric", month: "short" });
/** "Week of 21 December 2026" */
export const weekFullLabel = (key: string) => `Week of ${dated(key, { day: "numeric", month: "long", year: "numeric" })}`;

/** What was spent in each of the last `n` weeks, oldest first. A week with no spending is there with nothing in it. */
export function spendByWeek(rows: { at: Date; microUsd: number }[], now: Date, n: number): { key: string; microUsd: number }[] {
  const sums = new Map(weekKeys(now, n).map((key) => [key, 0]));
  for (const row of rows) {
    const key = weekKey(row.at);
    if (sums.has(key)) sums.set(key, sums.get(key)! + row.microUsd);
  }
  return [...sums].map(([key, microUsd]) => ({ key, microUsd }));
}

/** One row of the log, as the activity list reads it. */
export type ActivityRow = {
  action: string;
  detail: string | null;
  /** Whether a signed-in person did it, and their name. */
  byPerson: boolean;
  person: string | null;
  /** The AI employee that did it, where one did. Its name is null if it can no longer be found. */
  byEmployee: boolean;
  employee: string | null;
  /** The row is about a task that was a trial or a run of a saved test, where nothing is filed or kept. */
  trial?: boolean | null;
};
export type ActivityLine = { text: string; outcome: "ok" | "refused" | "none" };

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** How a task ended, said of the AI employee that had it. */
const ENDED: Record<string, (who: string) => ActivityLine> = {
  done: (who) => ({ text: `${who} finished a task, and the system confirmed the result.`, outcome: "ok" }),
  not_confirmed: (who) => ({ text: `${who} ended a task, but the system could not confirm a result.`, outcome: "refused" }),
  failed: (who) => ({ text: `${who}'s task failed.`, outcome: "refused" }),
  declined: (who) => ({ text: `${who} declined a task.`, outcome: "refused" }),
  stopped: (who) => ({ text: `${who}'s task was stopped.`, outcome: "none" }),
};

/** Steps whose usual words would say more than had happened when the row was written. */
const DID_INSTEAD: Record<string, string> = { ask_person: "Asked a person a question." };
/** Steps that do something else in a trial or a run of a saved test, where nothing is filed, kept or asked. */
const DID_IN_TRIAL: Record<string, string> = {
  file_blog_draft: "Wrote a blog draft in a trial or test run. Nothing was filed.",
  file_findings: "Wrote a findings report in a trial or test run. Nothing was filed.",
  file_summary: "Wrote a summary in a trial or test run. Nothing was filed.",
  propose_video: "Wrote a video script in a trial or test run. Nothing was put on the Videos page.",
  save_note: "Went to keep a working note in a trial or test run. Nothing was kept.",
  propose_rule: "Went to propose a rule in a trial or test run. Nothing was proposed.",
  ask_person: "Went to ask a person a question in a trial or test run. Nobody was asked.",
};
/** A value kept under a name, and nothing a plain object comes with: the name may be anything a model sent. */
const own = <T>(of: Record<string, T>, key: string): T | undefined => (Object.hasOwn(of, key) ? of[key] : undefined);

/**
 * One event in words: "Content assistant filed a blog draft.", "Ama gave an AI employee a task."
 * Everything comes from fixed words: a step's own label, an outcome code, and the short note our
 * code wrote when a person did something. Nothing an AI employee wrote is ever part of a line.
 * Null for a row this list does not show.
 */
export function activityLine(row: ActivityRow, tools: Record<string, { label: string; did?: string }>): ActivityLine | null {
  if (row.byEmployee) {
    const who = row.employee ?? "An AI employee";
    // The step's name is whatever the model asked for, so it may be anything at all: it is looked up, never shown.
    const step = /^tool ([\s\S]+): (\S+)$/.exec(row.detail ?? "");
    if (step) {
      const [, key, code] = step;
      const tool = own(tools, key);
      if (row.action === "permission_denied") return { text: `${who} tried to ${tool ? lowerFirst(tool.label) : "do something this system cannot do"}. The system refused it: ${refusedWords(code)}.`, outcome: "refused" };
      const did = (row.trial ? own(DID_IN_TRIAL, key) : undefined) ?? own(DID_INSTEAD, key) ?? tool?.did;
      return did ? { text: `${who} ${lowerFirst(did)}`, outcome: "ok" } : null;
    }
    const ended = /^task (\w+): /.exec(row.detail ?? "");
    return ended ? (own(ENDED, ended[1])?.(who) ?? null) : null;
  }
  // What a person did, in the words our code recorded: "gave an AI employee a task". Looking at a page is not listed.
  if (row.action === "view" || !row.detail) return null;
  const who = firstName(row.person) ?? (row.byPerson ? "A colleague" : "Someone who was not signed in");
  if (row.action === "permission_denied") return { text: `${who} was not allowed to do something in the AI team area.`, outcome: "refused" };
  return { text: `${who} ${row.detail}.`, outcome: "none" };
}

/** A blog draft an AI employee filed, as it stands now. `exists` is false once the post has been deleted. */
export type FiledDraft = { exists: boolean; status: string | null; everPublished: boolean; publishedOrigin: string | null; personChanged: boolean };
export type DraftOutcome = "as_written" | "after_changes" | "not_used" | "with_a_person";

/**
 * What became of a blog draft an AI employee filed. Published as the AI employee wrote it; published
 * after a person changed it; not used (deleted, or archived without ever going live); or still with
 * a person. Which version went live decides the first two: a person starting a later version of a
 * post that is already live does not change what was published.
 */
export function draftOutcome(d: FiledDraft): DraftOutcome {
  if (!d.exists) return "not_used";
  if (d.everPublished) {
    // The version that is live now says so itself. If none is live any more, any version a person made counts as a change.
    const changed = d.publishedOrigin ? d.publishedOrigin !== "ai_draft" : d.personChanged;
    return changed ? "after_changes" : "as_written";
  }
  return d.status === "archived" ? "not_used" : "with_a_person";
}

/** How many of an AI employee's drafts ended each way. */
export function draftCounts(drafts: FiledDraft[]): Record<DraftOutcome, number> & { filed: number } {
  const counts = { as_written: 0, after_changes: 0, not_used: 0, with_a_person: 0, filed: drafts.length };
  for (const d of drafts) counts[draftOutcome(d)]++;
  return counts;
}
