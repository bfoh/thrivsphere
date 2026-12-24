import { and, eq, ne, sql } from "drizzle-orm";
import { aiEmployees, aiLessonVersions, aiLessons, aiTasks, aiTestCases, type AiTestCheck } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { MOST_TESTS_IN_USE, TRAINING } from "../config";
import type { Db } from "../context";
import type { LessonKind } from "./compile";

/**
 * Lessons: what AI employees are taught, and who decided it.
 *
 * A correction on a task affects that task only. To apply again it has to become a lesson: it is
 * proposed, by a person or by an AI employee quoting a person, and it changes nothing until
 * someone who may train accepts it. Accepting, rewording and restoring each write a new wording
 * with its author and reason; no wording is ever changed or removed. The functions here only
 * change lessons. Bringing AI employees up to date with them is `bringUpToDate`.
 */

type Deps = { db: Db; now: () => Date };

export const LESSON_KINDS: LessonKind[] = ["rule", "fact", "method"];

/** `employeeIds` are the AI employees whose reading may have changed. `label` names the lesson: rule “No promises”. */
export type Saved = { ok: true; lessonId: string; employeeIds: string[]; label: string } | { ok: false; message: string };
const labelOf = (l: { kind: string; title: string }) => `${l.kind} “${l.title}”`;
const no = (message: string): Saved => ({ ok: false, message });

export type Wording = { kind: LessonKind; title: string; body: string; /** Null means every AI employee. */ employeeId: string | null };

const tidy = (text: string) => text.replace(/\r\n?/g, "\n").trim();

/** Why a wording may not be saved. Null when it may. Nothing an AI employee is taught may hold personal details. */
export function wordingProblem(w: { kind: string; title: string; body: string; reason?: string; /** A phrase a saved test looks for. */ phrase?: string }): string | null {
  if (!LESSON_KINDS.includes(w.kind as LessonKind)) return "Choose what kind of thing this is.";
  const title = tidy(w.title);
  const body = tidy(w.body);
  if (title.length < 3) return "Give it a short title.";
  if (title.length > TRAINING.title) return `Keep the title under ${TRAINING.title} characters.`;
  if (body.length < 3) return "Write the wording.";
  const most = w.kind === "method" ? TRAINING.method : TRAINING.rule;
  if (body.length > most) return `Keep the wording under ${most.toLocaleString("en-GB")} characters.${w.kind === "method" ? "" : " If it needs several steps, make it a method."}`;
  if ((w.reason ?? "").trim().length > TRAINING.reason) return `Keep the reason under ${TRAINING.reason} characters.`;
  const found = personalDataFound([title, body, w.reason ?? "", w.phrase ?? ""].join("\n"));
  return found ? `Nothing was saved: the text includes ${found}. What AI employees are taught never holds details about clients or anyone else. Take it out and try again.` : null;
}

/** The AI employees a lesson reaches: the one it names, or all of them. */
async function reached(db: Db, ...scopes: (string | null)[]): Promise<string[]> {
  if (scopes.some((scope) => scope === null)) return (await db.select({ id: aiEmployees.id }).from(aiEmployees)).map((e) => e.id);
  return [...new Set(scopes as string[])];
}

async function scopeProblem(db: Db, employeeId: string | null): Promise<string | null> {
  if (employeeId === null) return null;
  const [employee] = await db.select({ id: aiEmployees.id }).from(aiEmployees).where(eq(aiEmployees.id, employeeId)).limit(1);
  return employee ? null : "Choose who this is for.";
}

/**
 * Propose a lesson. It changes nothing until it is accepted. `source` is the inbox answer that
 * prompted it, when there was one; its words are kept so whoever decides can see where it came from.
 */
export async function proposeLesson(deps: Deps, by: string, input: Wording & { source?: { requestId: string; taskId: string | null; quote: string } }): Promise<Saved> {
  const { db } = deps;
  const problem = wordingProblem(input) ?? (await scopeProblem(db, input.employeeId));
  if (problem) return no(problem);
  const quote = input.source ? tidy(input.source.quote).slice(0, TRAINING.quote) : null;
  if (quote && personalDataFound(quote)) return no("Nothing was saved: the answer it comes from includes personal details. Write the rule without them.");
  const at = deps.now();
  const [lesson] = await db
    .insert(aiLessons)
    .values({
      employeeId: input.employeeId,
      kind: input.kind,
      title: tidy(input.title),
      body: tidy(input.body),
      proposedBy: "person",
      proposedById: by,
      sourceRequestId: input.source?.requestId ?? null,
      sourceTaskId: input.source?.taskId ?? null,
      sourceQuote: quote,
      createdAt: at,
      updatedAt: at,
    })
    .returning({ id: aiLessons.id });
  return { ok: true, lessonId: lesson.id, employeeIds: [], label: labelOf({ kind: input.kind, title: tidy(input.title) }) };
}

/**
 * Write the next wording of a lesson and put it in force. The one place a lesson's wording changes.
 * The wording and the lesson are written in one statement, so there is never a wording the lesson
 * does not know of: that would block every later save.
 */
async function writeWording(deps: Deps, by: string, lesson: typeof aiLessons.$inferSelect, w: Wording, reason: string): Promise<boolean> {
  const { db } = deps;
  const at = deps.now();
  const number = lesson.currentVersion + 1;
  // Two people saving at once: the numbering lets one through.
  const written = db.$with("written").as(
    db
      .insert(aiLessonVersions)
      .values({ lessonId: lesson.id, number, kind: w.kind, title: tidy(w.title), body: tidy(w.body), authorId: by, reason, createdAt: at })
      .onConflictDoNothing()
      .returning({ lessonId: aiLessonVersions.lessonId })
  );
  const saved = await db
    .with(written)
    .update(aiLessons)
    .set({ state: "in_force", kind: w.kind, title: tidy(w.title), body: tidy(w.body), employeeId: w.employeeId, currentVersion: number, decidedBy: lesson.decidedBy ?? by, decidedAt: lesson.decidedAt ?? at, updatedAt: at })
    .where(sql`${aiLessons.id} in (select "lesson_id" from "written")`)
    .returning({ id: aiLessons.id });
  return saved.length > 0;
}

const CHANGED = "That could not be saved. Someone else may have changed it: open it again.";

/**
 * Accept a proposed lesson, as proposed or reworded, or reword one that is in force. Either way
 * a new wording is written with its author and reason.
 *
 * On first acceptance, the task that prompted the lesson is saved as a test for the AI employee
 * that did it, to be run before later changes come into use. `phrase`, when given, is something
 * the result must never contain.
 */
export async function saveLesson(deps: Deps, by: string, lessonId: string, input: Wording & { reason: string; phrase?: string }): Promise<Saved> {
  const { db } = deps;
  const [lesson] = await db.select().from(aiLessons).where(eq(aiLessons.id, lessonId)).limit(1);
  if (!lesson || (lesson.state !== "proposed" && lesson.state !== "in_force")) return no("That can no longer be changed here. Open it again to see where it stands.");
  const accepting = lesson.state === "proposed";
  const reason = tidy(input.reason);
  if (!accepting && reason.length < 3) return no("Say why you are changing it. The reason is kept with the new wording.");
  const phrase = tidy(input.phrase ?? "");
  if (phrase.length > TRAINING.phrase) return no(`Keep the phrase under ${TRAINING.phrase} characters.`);
  const problem = wordingProblem({ ...input, reason, phrase }) ?? (await scopeProblem(db, input.employeeId));
  if (problem) return no(problem);

  const reworded = tidy(input.body) !== lesson.body || tidy(input.title) !== lesson.title;
  if (!(await writeWording(deps, by, lesson, input, reason || (reworded ? "Accepted, reworded." : "Accepted as proposed.")))) return no(CHANGED);
  if (accepting) await saveCase(deps, by, lesson, input, phrase);
  return { ok: true, lessonId, employeeIds: await reached(db, lesson.employeeId, input.employeeId), label: labelOf({ kind: input.kind, title: tidy(input.title) }) };
}

/** Save the task behind a lesson as a test, once, for the AI employee that did the task. */
async function saveCase({ db, now }: Deps, by: string, lesson: typeof aiLessons.$inferSelect, w: Wording, phrase: string): Promise<void> {
  if (!lesson.sourceTaskId) return;
  const [task] = await db
    .select({ employeeId: aiTasks.employeeId, brief: aiTasks.brief, resultRef: aiTasks.resultRef, dryRun: aiTasks.dryRun })
    .from(aiTasks)
    .where(eq(aiTasks.id, lesson.sourceTaskId))
    .limit(1);
  // A test run is not a case, and a lesson for another AI employee says nothing about this one's work.
  if (!task || task.dryRun || (w.employeeId !== null && w.employeeId !== task.employeeId)) return;
  const [already] = await db.select({ id: aiTestCases.id }).from(aiTestCases).where(eq(aiTestCases.lessonId, lesson.id)).limit(1);
  if (already) return;
  const checks: AiTestCheck[] = [...(task.resultRef ? [{ kind: "filed" as const }] : []), ...(phrase ? [{ kind: "phrase_absent" as const, phrase }] : [])];
  await db.insert(aiTestCases).values({ employeeId: task.employeeId, title: tidy(w.title), input: task.brief, checks, origin: "lesson", lessonId: lesson.id, createdBy: by, createdAt: now() });
}

/** Refuse a proposed lesson. It stays on record as refused and is never read by an AI employee. */
export async function refuseLesson({ db, now }: Deps, by: string, lessonId: string): Promise<Saved> {
  const rows = await db
    .update(aiLessons)
    .set({ state: "refused", decidedBy: by, decidedAt: now(), updatedAt: now() })
    .where(and(eq(aiLessons.id, lessonId), eq(aiLessons.state, "proposed")))
    .returning({ kind: aiLessons.kind, title: aiLessons.title });
  return rows.length ? { ok: true, lessonId, employeeIds: [], label: labelOf(rows[0]) } : no("That is no longer waiting for a decision.");
}

/** Take a lesson out of force. Its wordings are kept, and it can be restored. */
export async function retireLesson({ db, now }: Deps, lessonId: string): Promise<Saved> {
  const rows = await db
    .update(aiLessons)
    .set({ state: "retired", updatedAt: now() })
    .where(and(eq(aiLessons.id, lessonId), eq(aiLessons.state, "in_force")))
    .returning({ employeeId: aiLessons.employeeId, kind: aiLessons.kind, title: aiLessons.title });
  return rows.length ? { ok: true, lessonId, employeeIds: await reached(db, rows[0].employeeId), label: labelOf(rows[0]) } : no("That is not in force, so it cannot be retired.");
}

/**
 * Restore an earlier wording of a lesson, or bring a retired lesson back as it last read.
 * Restoring writes a new wording that copies the old one: nothing is rewound.
 */
export async function restoreLesson(deps: Deps, by: string, lessonId: string, number: number | null, reason: string): Promise<Saved> {
  const { db } = deps;
  const [lesson] = await db
    .select()
    .from(aiLessons)
    .where(and(eq(aiLessons.id, lessonId), ne(aiLessons.state, "proposed"), ne(aiLessons.state, "refused")))
    .limit(1);
  if (!lesson) return no("That cannot be restored.");
  const from = number ?? lesson.currentVersion;
  if (lesson.state === "in_force" && from === lesson.currentVersion) return no("That is the wording in force now.");
  const [old] = await db
    .select()
    .from(aiLessonVersions)
    .where(and(eq(aiLessonVersions.lessonId, lessonId), eq(aiLessonVersions.number, from)))
    .limit(1);
  if (!old) return no("That wording could not be found.");
  const why = tidy(reason);
  if (why.length > TRAINING.reason || personalDataFound(why)) return no(`Keep the reason under ${TRAINING.reason} characters, with no personal details.`);
  if (!(await writeWording(deps, by, lesson, { kind: old.kind, title: old.title, body: old.body, employeeId: lesson.employeeId }, why || `Restored the wording of version ${from}.`))) return no(CHANGED);
  return { ok: true, lessonId, employeeIds: await reached(db, lesson.employeeId), label: labelOf(old) };
}

/**
 * Stop using a saved test, or use it again. Its past runs are kept. One is not put back into use
 * when its AI employee already has as many in use as it may: `full`.
 */
export async function setCaseActive({ db }: Deps, caseId: string, active: boolean): Promise<"done" | "missing" | "full"> {
  // The table is named in full inside the count: left to itself, a column there would be read as the inner table's.
  const room = sql`(${aiTestCases.active} or (select count(*) from "ai_test_cases" c where c."employee_id" = "ai_test_cases"."employee_id" and c."active") < ${MOST_TESTS_IN_USE})`;
  const rows = await db
    .update(aiTestCases)
    .set({ active })
    .where(and(eq(aiTestCases.id, caseId), active ? room : undefined))
    .returning({ id: aiTestCases.id });
  if (rows.length) return "done";
  const [there] = await db.select({ id: aiTestCases.id }).from(aiTestCases).where(eq(aiTestCases.id, caseId)).limit(1);
  return there ? "full" : "missing";
}
