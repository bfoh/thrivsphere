import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { aiDuties, aiEmployeeVersions, aiEmployees, aiTasks, users, type AiSchedule } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { can } from "@/lib/authz";
import { addDays, formatZonedDate, zonedDayOfWeek, zonedTimeToUtc } from "../time";
import { briefKind, giveTask, type NotGiven } from "./assign";
import { taskTitle } from "./brief";
import { DUTIES, TASK_BUDGET } from "./config";
import type { Db } from "./context";
import { raiseDutyRequest } from "./requests";
import { minTaskBudgetCents } from "./rules";
import { dollars, notStartedWords } from "./words";

/**
 * Regular duties: the same task given again on a schedule.
 *
 * A duty holds a request in words, when it repeats and the most each run may spend. When one is
 * due the scheduled job gives it as an ordinary task, in the name of the person who set it, so
 * every check and limit on a task given by hand applies to it too. A run that cannot start is
 * recorded with why, a person is told, and the duty moves on to its next date: a run that was
 * missed is never made up later.
 */

const UK = "Europe/London";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** The days of the week as a schedule numbers them: 1 is Monday, 7 is Sunday. */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** Why a schedule cannot be used, in words for the person setting it. Null when it can. */
export function scheduleProblem(schedule: AiSchedule): string | null {
  const s = schedule as { every?: unknown; weekday?: unknown; day?: unknown; time?: unknown };
  const whole = (v: unknown, from: number, to: number) => typeof v === "number" && Number.isInteger(v) && v >= from && v <= to;
  if (s.every !== "week" && s.every !== "month") return "Choose every week or every month.";
  if (s.every === "week" && !whole(s.weekday, 1, 7)) return "Choose a day of the week.";
  if (s.every === "month" && !whole(s.day, 1, 28)) return "Choose a day of the month from 1 to 28, so that it comes in every month.";
  if (typeof s.time !== "string" || !TIME.test(s.time)) return "Give the time in hours and minutes, like 07:00.";
  return null;
}

/**
 * The first time a schedule comes round after a moment, in UK time: 07:00 stays 07:00 on the
 * clock when the clocks change. A time the clocks skip in spring runs an hour later that once,
 * and a time they repeat in autumn runs once, at the second.
 */
export function nextRun(schedule: AiSchedule, after: Date): Date {
  const today = formatZonedDate(after, UK);
  const at = (date: string) => zonedTimeToUtc(date, schedule.time, UK);
  if (schedule.every === "week") {
    const todayIs = zonedDayOfWeek(after, UK) || 7;
    const date = addDays(today, (schedule.weekday - todayIs + 7) % 7);
    const first = at(date);
    return first > after ? first : at(addDays(date, 7));
  }
  const two = (n: number) => String(n).padStart(2, "0");
  const inMonth = (year: number, month: number) => at(`${year}-${two(month)}-${two(schedule.day)}`);
  const [year, month] = today.split("-").map(Number);
  const first = inMonth(year, month);
  if (first > after) return first;
  return month === 12 ? inMonth(year + 1, 1) : inMonth(year, month + 1);
}

/** "1st", "2nd", "23rd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const end = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${end}`;
}

/** A schedule in words: "Every week on Monday at 07:00", "Every month on the 1st at 07:00". */
export const scheduleWords = (schedule: AiSchedule): string =>
  schedule.every === "week" ? `Every week on ${WEEKDAYS[schedule.weekday - 1] ?? "a day not set"} at ${schedule.time}` : `Every month on the ${ordinal(schedule.day)} at ${schedule.time}`;

/**
 * Why a regular duty did not start, as a fixed code: one of the reasons a task is refused when
 * given by hand, or one of two that only a duty has. `no_person`: whoever set it has left or may
 * no longer give tasks. `interrupted`: the run was claimed and nothing more was recorded.
 */
export type NotStarted = NotGiven | "no_person" | "interrupted";

type Deps = { db: Db; now: () => Date };
export type DutyInput = { employeeId: string; request: string; schedule: AiSchedule; budgetCents: number };
export type DutySaved = { ok: true; dutyId: string; employeeId: string } | { ok: false; message: string };
const no = (message: string): DutySaved => ({ ok: false, message });
const NOT_FOUND = "That regular duty could not be found.";

/**
 * Set a regular duty. Checked as a task given by hand is: the request's length, that it holds
 * nothing about a person, and the spending limit. Nothing runs now: the first run is the next
 * time the schedule comes round. `by` is the person its tasks will be given for.
 */
export async function addDuty(deps: Deps, by: string, raw: DutyInput): Promise<DutySaved> {
  const { db } = deps;
  const now = deps.now();
  const [row] = await db
    .select({ employee: aiEmployees, tools: aiEmployeeVersions.tools })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(eq(aiEmployees.id, raw.employeeId))
    .limit(1);
  if (!row) return no("That AI employee could not be found.");
  const { employee, tools } = row;
  if (employee.status === "off") return no(`${employee.name} is switched off, so it cannot be given a regular duty.`);
  const kind = briefKind({ tools });
  if (kind === "video") return no("A video starts from a script a person approves, so it cannot repeat.");
  if (kind !== "request") return no("A blog draft needs its own brief each time, so it cannot repeat.");

  const request = typeof raw.request === "string" ? raw.request.replace(/\r\n?/g, "\n").trim() : "";
  if (request.length < 10) return no("Say what you want done each time.");
  if (request.length > 2000) return no("Keep the request under 2,000 characters.");
  const found = personalDataFound(request);
  if (found) return no(`Nothing was saved: the text includes ${found}. AI employees never receive details about clients or anyone else. Take it out and try again.`);

  const problem = scheduleProblem(raw.schedule);
  if (problem) return no(problem);
  const schedule: AiSchedule = raw.schedule.every === "week" ? { every: "week", weekday: raw.schedule.weekday, time: raw.schedule.time } : { every: "month", day: raw.schedule.day, time: raw.schedule.time };

  const least = minTaskBudgetCents(tools);
  if (!Number.isInteger(raw.budgetCents) || raw.budgetCents < least || raw.budgetCents > TASK_BUDGET.maxCents) {
    return no(`Set a spending limit between ${dollars(least / 100)} and ${dollars(TASK_BUDGET.maxCents / 100)}.`);
  }

  const [have] = await db.select({ n: sql<number>`count(*)::int` }).from(aiDuties).where(eq(aiDuties.employeeId, employee.id));
  if ((have?.n ?? 0) >= DUTIES.perEmployee) return no(`${employee.name} already has ${DUTIES.perEmployee} regular duties, which is the most one AI employee may have. Remove one first.`);

  const brief = { request };
  const [duty] = await db
    .insert(aiDuties)
    .values({ employeeId: employee.id, title: taskTitle(brief), brief, schedule, budgetCents: raw.budgetCents, nextRunAt: nextRun(schedule, now), createdBy: by, createdAt: now, updatedAt: now })
    .returning({ id: aiDuties.id });
  return { ok: true, dutyId: duty.id, employeeId: employee.id };
}

/**
 * Pause a regular duty, or resume it. A resumed duty waits for the next time its schedule comes
 * round: nothing it missed while paused is run.
 */
export async function setDutyActive(deps: Deps, dutyId: string, active: boolean): Promise<DutySaved> {
  const now = deps.now();
  const [duty] = await deps.db.select({ schedule: aiDuties.schedule }).from(aiDuties).where(eq(aiDuties.id, dutyId)).limit(1);
  if (!duty) return no(NOT_FOUND);
  const [saved] = await deps.db
    .update(aiDuties)
    .set({ active, updatedAt: now, ...(active ? { nextRunAt: nextRun(duty.schedule, now) } : {}) })
    .where(eq(aiDuties.id, dutyId))
    .returning({ employeeId: aiDuties.employeeId });
  return saved ? { ok: true, dutyId, employeeId: saved.employeeId } : no(NOT_FOUND);
}

/** Remove a regular duty. The tasks it gave stay as they are. */
export async function removeDuty(deps: Pick<Deps, "db">, dutyId: string): Promise<DutySaved> {
  const [gone] = await deps.db.delete(aiDuties).where(eq(aiDuties.id, dutyId)).returning({ employeeId: aiDuties.employeeId });
  return gone ? { ok: true, dutyId, employeeId: gone.employeeId } : no(NOT_FOUND);
}

/** One AI employee's regular duties, oldest first, each with who set it and the last task it gave. */
export async function dutiesOf(db: Db, employeeId: string) {
  const duties = await db
    .select({
      id: aiDuties.id,
      title: aiDuties.title,
      brief: aiDuties.brief,
      schedule: aiDuties.schedule,
      budgetCents: aiDuties.budgetCents,
      nextRunAt: aiDuties.nextRunAt,
      active: aiDuties.active,
      lastNote: aiDuties.lastNote,
      lastRunAt: aiDuties.lastRunAt,
      employee: aiEmployees.name,
      setById: aiDuties.createdBy,
      // A person's name as the pages show it: their display name, or their email if they have set none.
      setBy: sql<string | null>`coalesce(nullif(btrim(${users.displayName}), ''), ${users.email})`,
    })
    .from(aiDuties)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiDuties.employeeId))
    .leftJoin(users, eq(users.id, aiDuties.createdBy))
    .where(eq(aiDuties.employeeId, employeeId))
    .orderBy(asc(aiDuties.createdAt), asc(aiDuties.id));
  if (!duties.length) return [];
  const given = await db
    .selectDistinctOn([aiTasks.dutyId], { dutyId: aiTasks.dutyId, id: aiTasks.id, state: aiTasks.state, createdAt: aiTasks.createdAt })
    .from(aiTasks)
    .where(
      inArray(
        aiTasks.dutyId,
        duties.map((d) => d.id)
      )
    )
    .orderBy(aiTasks.dutyId, desc(aiTasks.createdAt));
  const last = new Map(given.map((t) => [t.dutyId, { id: t.id, state: t.state, createdAt: t.createdAt }]));
  return duties.map((duty) => {
    const lastTask = last.get(duty.id) ?? null;
    // A task given at the last run is proof that it started, whatever was recorded after.
    const startedLast = !!lastTask && !!duty.lastRunAt && lastTask.createdAt >= duty.lastRunAt;
    return { ...duty, lastNote: startedLast ? null : duty.lastNote, lastTask };
  });
}
export type DutyRow = Awaited<ReturnType<typeof dutiesOf>>[number];

/** Whether the person who set a duty may still give an AI employee a task: here, active, and in a role that may. */
async function mayStillGive(db: Db, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  const [person] = await db.select({ role: users.role, status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
  return !!person && can({ userId, role: person.role, status: person.status }, "aiteam:assign");
}

/**
 * Start every regular duty that is due, a few in one run, and return the tasks that were given.
 *
 * Each duty is claimed and moved on to its next date in one statement, which only one caller can
 * win, so two runs of the scheduled job never start it twice, and one that cannot start is not
 * tried again every five minutes. The next date is counted from now, not from the date missed:
 * a duty that is late runs once. Until the outcome is recorded the duty says it was interrupted,
 * so a run that is cut off between the two is not taken for one that started.
 */
export async function startDueDuties(deps: Deps & { runtimeName: string }, now: Date = deps.now()): Promise<string[]> {
  const due = await deps.db
    .select({ duty: aiDuties, employee: aiEmployees.name })
    .from(aiDuties)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiDuties.employeeId))
    .where(and(eq(aiDuties.active, true), lte(aiDuties.nextRunAt, now)))
    .orderBy(asc(aiDuties.nextRunAt))
    .limit(DUTIES.perRun);

  const started: string[] = [];
  for (const { duty, employee } of due) {
    // One duty that cannot be dealt with does not hold up the others.
    const taskId = await startOne(deps, now, duty, employee).catch((err) => {
      console.error("[ai-team] a regular duty could not be dealt with", { dutyId: duty.id, err });
      return null;
    });
    if (taskId) started.push(taskId);
  }
  return started;
}

/** Claim one due duty, give its task, record how that went, and tell a person if it did not start. Returns the task given, if one was. */
async function startOne(deps: Deps & { runtimeName: string }, now: Date, duty: typeof aiDuties.$inferSelect, employee: string): Promise<string | null> {
  const { db } = deps;
  const next = nextRun(duty.schedule, now);
  const interrupted: NotStarted = "interrupted";
  // Still due, and so not yet claimed: the next date is always after now.
  const [mine] = await db
    .update(aiDuties)
    .set({ nextRunAt: next, lastRunAt: now, lastNote: interrupted, updatedAt: now })
    .where(and(eq(aiDuties.id, duty.id), eq(aiDuties.active, true), lte(aiDuties.nextRunAt, now)))
    .returning({ id: aiDuties.id });
  if (!mine) return null;

  let note: NotStarted | null = interrupted;
  let taskId: string | null = null;
  try {
    if (!(await mayStillGive(db, duty.createdBy))) note = "no_person";
    else {
      const given = await giveTask(deps, duty.createdBy!, { employeeId: duty.employeeId, brief: duty.brief, budgetCents: duty.budgetCents, dutyId: duty.id });
      note = given.ok ? null : given.code;
      if (given.ok) taskId = given.taskId;
    }
    await db.update(aiDuties).set({ lastNote: note }).where(eq(aiDuties.id, duty.id));
  } catch (err) {
    console.error("[ai-team] a regular duty could not be started", { dutyId: duty.id, err });
  }
  // A duty that did not start has nobody waiting on it, so a person is told.
  if (note) await raiseDutyRequest(db, now, { id: duty.id, employeeId: duty.employeeId }, { trigger: "duty_not_started", title: duty.title, on: now, why: notStartedWords(note, employee), next });
  return taskId;
}
