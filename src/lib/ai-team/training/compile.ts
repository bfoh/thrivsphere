import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { aiLessonVersions, aiLessons, type AiLessonRef } from "@/db/schema";
import type { Db } from "../context";

/**
 * From lessons to what an AI employee reads.
 *
 * An AI employee is trained by changing what it reads, and it reads exactly what one version
 * holds. So a version keeps the list of lessons it was made from, each with the exact wording,
 * and the text written from them. Rules are written into its standing instructions. Methods are
 * listed there by title and read in full with `get_procedure`. Facts about the business are not
 * written there at all, because standing instructions stay at the provider for good: a fact is
 * handed over inside a task, by the tool that reads the service's details.
 */

export type LessonKind = "fact" | "rule" | "method";
export type Taught = { kind: LessonKind; title: string; body: string };

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The part of an AI employee's standing instructions that is written from its lessons. Empty when it has none. */
export function taughtText(lessons: Taught[], canReadMethods: boolean): string {
  const rules = lessons.filter((l) => l.kind === "rule");
  const methods = canReadMethods ? lessons.filter((l) => l.kind === "method") : [];
  const out: string[] = [];
  if (rules.length) out.push("Rules the people you work for have given you. Follow them in every task:", ...rules.map((r, i) => `${i + 1}. ${oneLine(r.title)}: ${oneLine(r.body)}`));
  if (methods.length) {
    if (out.length) out.push("");
    out.push("Written methods you can read with get_procedure, by title. Read the one that fits the task before you start:", ...methods.map((m) => `- ${oneLine(m.title)}`));
  }
  return out.join("\n");
}

/** The lessons in force for one AI employee, in the order they were accepted: its own, and those for every AI employee. */
export async function lessonsInForce(db: Db, employeeId: string): Promise<(Taught & AiLessonRef)[]> {
  const rows = await db
    .select({ lessonId: aiLessons.id, number: aiLessons.currentVersion, kind: aiLessons.kind, title: aiLessons.title, body: aiLessons.body })
    .from(aiLessons)
    .where(and(eq(aiLessons.state, "in_force"), gt(aiLessons.currentVersion, 0), or(eq(aiLessons.employeeId, employeeId), isNull(aiLessons.employeeId))))
    .orderBy(asc(aiLessons.decidedAt), asc(aiLessons.id));
  return rows;
}

/** The lessons one version reads, in its own order and exact wording, whatever has happened to them since. */
export async function lessonsRead(db: Db, refs: AiLessonRef[], kind?: LessonKind): Promise<(Taught & AiLessonRef)[]> {
  if (!refs.length) return [];
  const rows = await db
    .select({ lessonId: aiLessonVersions.lessonId, number: aiLessonVersions.number, kind: aiLessonVersions.kind, title: aiLessonVersions.title, body: aiLessonVersions.body })
    .from(aiLessonVersions)
    .where(inArray(aiLessonVersions.lessonId, [...new Set(refs.map((r) => r.lessonId))]));
  const byRef = new Map(rows.map((row) => [`${row.lessonId}:${row.number}`, row]));
  return refs.flatMap((ref) => byRef.get(`${ref.lessonId}:${ref.number}`) ?? []).filter((l) => !kind || l.kind === kind);
}
