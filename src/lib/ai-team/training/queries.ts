import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { aiEmployeeVersions, aiEmployees, aiLessonVersions, aiLessons, aiRequests, aiTasks, aiTestCases, aiTestRuns, users } from "@/db/schema";
import { WITHHELD, handedFigures, mayReadWords, setterOf, type Viewer } from "../figures-access";
import { nameOf } from "../queries";
import { answerWords } from "../requests";
import { TOOLS, standingInstructions } from "../tools/registry";
import { lessonsRead } from "./compile";
import { startingTestsLeft } from "./cases";
import { testEstimate } from "./tests";
import { nextSettings } from "./versions";

/** What the Training pages read. Nothing here changes anything. */

const n = sql<number>`count(*)::int`;
const proposer = alias(users, "proposer");
const answerer = alias(users, "answerer");
const asker = alias(aiEmployees, "asker");

/** How many proposed lessons are waiting for a decision. Shown beside "Training" in the area's own menu. */
export async function proposedCount(): Promise<number> {
  const [row] = await getDb().select({ n }).from(aiLessons).where(eq(aiLessons.state, "proposed"));
  return row?.n ?? 0;
}

const lessonRow = {
  id: aiLessons.id,
  kind: aiLessons.kind,
  title: aiLessons.title,
  body: aiLessons.body,
  state: aiLessons.state,
  employeeId: aiLessons.employeeId,
  /** Who it is for. Null means every AI employee. */
  employee: aiEmployees.name,
  proposedBy: aiLessons.proposedBy,
  proposer: nameOf(proposer),
  /** The AI employee whose question the answer was to. */
  asker: asker.name,
  answeredAt: aiRequests.answeredAt,
  answeredById: aiRequests.answeredBy,
  answeredBy: nameOf(answerer),
  sourceRequestId: aiLessons.sourceRequestId,
  sourceTaskId: aiLessons.sourceTaskId,
  /** The answer it came from, as it was worded then. */
  sourceQuote: aiLessons.sourceQuote,
  /** How many wordings have been accepted. 0 until the first. */
  currentVersion: aiLessons.currentVersion,
  createdAt: aiLessons.createdAt,
  updatedAt: aiLessons.updatedAt,
  /** The task it came from: who gave it, and whether it was handed figures about the business. These decide who may read what an AI employee wrote there. */
  sourceSetBy: setterOf(aiLessons.sourceTaskId),
  sourceHandedFigures: handedFigures(aiLessons.sourceTaskId),
};

type Row = { currentVersion: number; proposedBy: string; title: string; body: string; sourceQuote: string | null; sourceSetBy: string | null; sourceHandedFigures: boolean };
/**
 * A lesson as this person may read it. One that came from a task that was handed figures about
 * the business carries an AI employee's words from that task: the answer it is quoted from, which
 * may be an option the AI employee wrote, and its own wording of the rule for as long as no
 * person has accepted or reworded it (refused, it stays the AI employee's). Those are for the
 * person who gave the task and the founder. `withheld` says the answer it came from is not shown;
 * `wordingWithheld` that its wording is not either.
 */
function asReadBy<T extends Row>(lesson: T, viewer: Viewer): T & { withheld: boolean; wordingWithheld: boolean } {
  if (mayReadWords({ handedFigures: lesson.sourceHandedFigures, setBy: lesson.sourceSetBy }, viewer)) return { ...lesson, withheld: false, wordingWithheld: false };
  const wordingWithheld = lesson.proposedBy === "ai_employee" && lesson.currentVersion === 0;
  return { ...lesson, sourceQuote: null, ...(wordingWithheld ? { title: WITHHELD.ruleTitle, body: WITHHELD.ruleBody } : {}), withheld: true, wordingWithheld };
}
const lessons = () =>
  getDb()
    .select(lessonRow)
    .from(aiLessons)
    .leftJoin(aiEmployees, eq(aiEmployees.id, aiLessons.employeeId))
    .leftJoin(proposer, eq(proposer.id, aiLessons.proposedById))
    .leftJoin(aiRequests, eq(aiRequests.id, aiLessons.sourceRequestId))
    .leftJoin(asker, eq(asker.id, aiRequests.employeeId))
    .leftJoin(answerer, eq(answerer.id, aiRequests.answeredBy));

export type LessonView = "proposed" | "in_force" | "retired";

/** Lessons by where they stand: waiting for a decision (oldest first), in force, or no longer read (refused ones with them). */
export async function lessonList(view: LessonView, viewer: Viewer, limit = 200) {
  const rows = await lessons()
    .where(inArray(aiLessons.state, view === "retired" ? ["retired", "refused"] : [view]))
    .orderBy(view === "proposed" ? asc(aiLessons.createdAt) : desc(aiLessons.updatedAt))
    .limit(limit);
  return rows.map((row) => asReadBy(row, viewer));
}
export type LessonRow = Awaited<ReturnType<typeof lessonList>>[number];

/** Every AI employee, by name, for "Applies to". */
export const employeeNames = () => getDb().select({ id: aiEmployees.id, name: aiEmployees.name }).from(aiEmployees).orderBy(asc(aiEmployees.createdAt));

/** Each saved test's newest run. */
async function lastRuns(caseIds: string[]) {
  if (!caseIds.length) return new Map<string, { outcome: string; detail: string | null; taskId: string | null; at: Date }>();
  const rows = await getDb()
    .selectDistinctOn([aiTestRuns.caseId], { caseId: aiTestRuns.caseId, outcome: aiTestRuns.outcome, detail: aiTestRuns.detail, taskId: aiTestRuns.taskId, at: aiTestRuns.createdAt })
    .from(aiTestRuns)
    .where(inArray(aiTestRuns.caseId, caseIds))
    .orderBy(aiTestRuns.caseId, desc(aiTestRuns.createdAt));
  return new Map(rows.map((row) => [row.caseId, row]));
}

const caseRow = { id: aiTestCases.id, title: aiTestCases.title, checks: aiTestCases.checks, active: aiTestCases.active, origin: aiTestCases.origin, lessonId: aiTestCases.lessonId, employeeId: aiTestCases.employeeId, createdAt: aiTestCases.createdAt };
async function withLastRun<T extends { id: string }>(cases: T[]) {
  const runs = await lastRuns(cases.map((c) => c.id));
  return cases.map((c) => ({ ...c, lastRun: runs.get(c.id) ?? null }));
}

/**
 * What accepting a change would set off, for the AI employees it reaches: how many saved tests
 * there are to run and what running them is likely to cost. `extra` adds tests that the change
 * itself will save, for the AI employee named.
 */
async function testsFor(employeeIds: string[], extra?: { employeeId: string }) {
  const db = getDb();
  if (!employeeIds.length) return { cases: 0, likelyCents: 0, mostCents: 0 };
  const rows = await db
    .select({ id: aiEmployees.id, taskBudgetCents: aiEmployeeVersions.taskBudgetCents })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(inArray(aiEmployees.id, employeeIds));
  const total = { cases: 0, likelyCents: 0, mostCents: 0 };
  for (const row of rows) {
    const e = await testEstimate(db, row.id, row.taskBudgetCents);
    const more = extra?.employeeId === row.id ? 1 : 0;
    // A test not saved yet costs what this AI employee's others do, or its usual limit when it has none.
    const each = e.cases ? e.likelyCents / e.cases : row.taskBudgetCents;
    total.cases += e.cases + more;
    total.likelyCents += Math.round(e.likelyCents + more * each);
    total.mostCents += e.mostCents + more * row.taskBudgetCents;
  }
  return total;
}

/** One lesson: where it came from, every wording it has had, its saved test, and what a decision on it would set off. */
export async function lessonDetail(id: string, viewer: Viewer) {
  const db = getDb();
  const [found] = await lessons().where(eq(aiLessons.id, id)).limit(1);
  if (!found) return null;
  const lesson = asReadBy(found, viewer);

  const author = alias(users, "author");
  const [versions, source, cases, everyone] = await Promise.all([
    db
      .select({ number: aiLessonVersions.number, kind: aiLessonVersions.kind, title: aiLessonVersions.title, body: aiLessonVersions.body, reason: aiLessonVersions.reason, author: nameOf(author), createdAt: aiLessonVersions.createdAt })
      .from(aiLessonVersions)
      .leftJoin(author, eq(author.id, aiLessonVersions.authorId))
      .where(eq(aiLessonVersions.lessonId, id))
      .orderBy(desc(aiLessonVersions.number)),
    lesson.sourceRequestId
      ? db
          .select({ id: aiRequests.id, ask: aiRequests.ask, raisedBy: aiRequests.raisedBy, options: aiRequests.options, answer: aiRequests.answer, taskEmployeeId: aiTasks.employeeId, taskDryRun: aiTasks.dryRun })
          .from(aiRequests)
          .leftJoin(aiTasks, eq(aiTasks.id, aiRequests.taskId))
          .where(eq(aiRequests.id, lesson.sourceRequestId))
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : null,
    db.select(caseRow).from(aiTestCases).where(eq(aiTestCases.lessonId, id)).then(withLastRun),
    employeeNames(),
  ]);

  // Accepting saves the task behind the lesson as a test for the AI employee that did it, when there is one and none is saved yet.
  const willSave = lesson.state === "proposed" && !cases.length && !!lesson.sourceTaskId && !!source?.taskEmployeeId && !source.taskDryRun;
  const reached = lesson.employeeId ? [lesson.employeeId] : everyone.map((e) => e.id);
  const tests = await testsFor(reached, willSave ? { employeeId: source!.taskEmployeeId! } : undefined);

  return {
    ...lesson,
    versions,
    /** The question and the answer the lesson came from, while they are still kept. */
    source: source && !lesson.withheld ? { id: source.id, ask: source.ask, askedByAi: source.raisedBy === "ai_employee", answer: answerWords(source) } : null,
    cases,
    willSave,
    tests,
    everyone,
  };
}

/**
 * Where each AI employee stands with Training: whether it reads everything in force, whether a
 * new version is waiting on its saved tests, and what bringing it up to date would cost.
 */
export async function standing(employeeId?: string) {
  const db = getDb();
  const rows = await db
    .select({ employee: { id: aiEmployees.id, name: aiEmployees.name, status: aiEmployees.status }, live: aiEmployeeVersions })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(employeeId ? eq(aiEmployees.id, employeeId) : undefined)
    .orderBy(asc(aiEmployees.createdAt));
  if (!rows.length) return [];

  const testing = await db
    .select({ employeeId: aiEmployeeVersions.employeeId, versionId: aiEmployeeVersions.id, number: aiEmployeeVersions.number, outcome: aiTestRuns.outcome, taskId: aiTestRuns.taskId })
    .from(aiEmployeeVersions)
    .leftJoin(aiTestRuns, eq(aiTestRuns.versionId, aiEmployeeVersions.id))
    .where(and(eq(aiEmployeeVersions.state, "testing"), inArray(aiEmployeeVersions.employeeId, rows.map((row) => row.employee.id))));

  return Promise.all(
    rows.map(async ({ employee, live }) => {
      const next = await nextSettings(db, TOOLS, live);
      const runs = testing.filter((t) => t.employeeId === employee.id && t.taskId);
      return {
        ...employee,
        live,
        behind: next.behind,
        /** What every AI employee can do that this one has not been given yet. */
        added: next.added,
        /** Its saved tests are running against a new version now. */
        running: runs.filter((r) => r.outcome === "running").map((r) => r.taskId!),
        /** Its newest version failed a saved test and is waiting for a person's decision. */
        failed: runs.length > 0 && runs.every((r) => r.outcome !== "running") && runs.some((r) => r.outcome === "failed"),
        tests: next.behind ? await testEstimate(db, employee.id, live.taskBudgetCents) : { cases: 0, likelyCents: 0, mostCents: 0 },
      };
    })
  );
}
export type Standing = Awaited<ReturnType<typeof standing>>[number];

/**
 * What one AI employee has been trained on: the text it is given at the start of every task,
 * exactly as it reads it, the lessons that text was written from, its saved tests and its versions.
 */
export async function trainedOn(employeeId: string) {
  const db = getDb();
  const [stands] = await standing(employeeId);
  if (!stands) return null;
  const { live } = stands;
  const author = alias(users, "author");

  const [read, titles, cases, versions, starting, estimate] = await Promise.all([
    lessonsRead(db, live.lessonRefs),
    live.lessonRefs.length
      ? db
          .select({ id: aiLessons.id, state: aiLessons.state, currentVersion: aiLessons.currentVersion })
          .from(aiLessons)
          .where(inArray(aiLessons.id, live.lessonRefs.map((ref) => ref.lessonId)))
      : [],
    db.select(caseRow).from(aiTestCases).where(eq(aiTestCases.employeeId, employeeId)).orderBy(asc(aiTestCases.createdAt)).then(withLastRun),
    db
      .select({ id: aiEmployeeVersions.id, number: aiEmployeeVersions.number, state: aiEmployeeVersions.state, reason: aiEmployeeVersions.reason, author: nameOf(author), createdAt: aiEmployeeVersions.createdAt })
      .from(aiEmployeeVersions)
      .leftJoin(author, eq(author.id, aiEmployeeVersions.authorId))
      .where(eq(aiEmployeeVersions.employeeId, employeeId))
      .orderBy(desc(aiEmployeeVersions.number)),
    startingTestsLeft(db, employeeId),
    testEstimate(db, employeeId, live.taskBudgetCents),
  ]);
  const now = new Map(titles.map((t) => [t.id, t]));

  return {
    ...stands,
    /** The standing text, exactly as the model is given it. */
    reads: standingInstructions(live, TOOLS),
    /** The lessons this version was made with, in the wording it was made with. */
    lessons: read.map((lesson) => {
      const current = now.get(lesson.lessonId);
      return { ...lesson, changedSince: !current || current.state !== "in_force" || current.currentVersion !== lesson.number };
    }),
    cases,
    /** Starting tests for an AI employee of its kind that it has not been given. */
    starting,
    /** What running the saved tests in use is likely to cost, and what one task of its kind has usually cost. */
    estimate,
    versions,
  };
}
