import { and, eq, ne, sql } from "drizzle-orm";
import { aiEmployeeVersions, aiEmployees } from "@/db/schema";
import type { Db, Version } from "../context";
import { configHash, mayUse } from "../rules";
import { withEveryoneTools } from "../tools/registry";
import type { ToolDef } from "../tools/types";
import { lessonsInForce, taughtText } from "./compile";

/**
 * Versions of an AI employee, as training makes them.
 *
 * What an AI employee reads never changes in place. Accepting, rewording, retiring or restoring
 * a lesson makes a new version, which holds the lessons then in force and the text written from
 * them. A new version starts out of use (`testing`). It comes into use only by being promoted:
 * at once when there are no saved tests to run, after they pass, or by a person's recorded
 * decision. The version in use until then is untouched, and tasks already running keep the
 * version they started with.
 */

type Deps = { db: Db; now: () => Date };

/** Everything that makes one version what it is, as a new version copies it. */
export const settingsOf = (v: Version) => ({
  role: v.role,
  duties: v.duties,
  instructions: v.instructions,
  tools: v.tools,
  knowledge: v.knowledge,
  model: v.model,
  effort: v.effort,
  taskBudgetCents: v.taskBudgetCents,
  taught: v.taught,
  lessonRefs: v.lessonRefs,
});
export type VersionSettings = ReturnType<typeof settingsOf>;

/**
 * What an AI employee's next version would hold: the settings of the one in use, the lessons in
 * force now, and anything every AI employee has that it has not been given yet. `behind` says
 * whether that differs from the version in use.
 */
export async function nextSettings(db: Db, tools: ToolDef[], live: Version): Promise<{ settings: VersionSettings; added: string[]; behind: boolean }> {
  const grants = withEveryoneTools(live.tools, tools);
  const lessons = await lessonsInForce(db, live.employeeId);
  const settings: VersionSettings = {
    ...settingsOf(live),
    tools: grants.tools,
    taught: taughtText(lessons, mayUse({ tools: grants.tools }, "get_procedure") !== null),
    lessonRefs: lessons.map(({ lessonId, number }) => ({ lessonId, number })),
  };
  return { settings, added: grants.added, behind: configHash(settings) !== live.configHash };
}

/**
 * Write a new version, out of use. A version still waiting on its tests is overtaken by it,
 * unless `keepPending`: that is for a version that reads exactly what the one in use reads, made
 * only to keep a record, which decides nothing about a change still being tested.
 * `changes` says what differs from the version before, one plain line each.
 */
export async function makeVersion({ db, now }: Deps, employeeId: string, settings: VersionSettings, by: string, reason: string, opts: { changes?: string[]; keepPending?: boolean } = {}): Promise<Version> {
  const [{ top }] = await db
    .select({ top: sql<number>`coalesce(max(${aiEmployeeVersions.number}), 0)::int` })
    .from(aiEmployeeVersions)
    .where(eq(aiEmployeeVersions.employeeId, employeeId));
  if (!opts.keepPending) {
    await db
      .update(aiEmployeeVersions)
      .set({ state: "replaced" })
      .where(and(eq(aiEmployeeVersions.employeeId, employeeId), eq(aiEmployeeVersions.state, "testing")));
  }
  const [made] = await db
    .insert(aiEmployeeVersions)
    .values({ employeeId, number: top + 1, ...settings, configHash: configHash(settings), state: "testing", authorId: by, reason, changes: opts.changes?.length ? opts.changes : null, createdAt: now() })
    .returning();
  return made;
}

/**
 * Put a version into use. Only a version that is still out of use and not overtaken can be
 * promoted, and only once: false when it was not. `note` is added to the version's reason.
 */
export async function promote({ db, now }: Deps, versionId: string, note?: string): Promise<boolean> {
  // Claiming the version and pointing its AI employee at it are one statement: both or neither.
  const claimed = db.$with("claimed").as(
    db
      .update(aiEmployeeVersions)
      .set({ state: "live", ...(note ? { reason: sql`btrim(coalesce(${aiEmployeeVersions.reason}, '') || ' ' || ${note})` } : {}) })
      .where(and(eq(aiEmployeeVersions.id, versionId), eq(aiEmployeeVersions.state, "testing")))
      .returning({ employeeId: aiEmployeeVersions.employeeId })
  );
  const pointed = await db
    .with(claimed)
    .update(aiEmployees)
    .set({ currentVersionId: versionId, updatedAt: now() })
    .where(sql`${aiEmployees.id} in (select "employee_id" from "claimed")`)
    .returning({ id: aiEmployees.id });
  if (!pointed.length) return false;
  await db
    .update(aiEmployeeVersions)
    .set({ state: "replaced" })
    .where(and(eq(aiEmployeeVersions.employeeId, pointed[0].id), eq(aiEmployeeVersions.state, "live"), ne(aiEmployeeVersions.id, versionId)));
  return true;
}

/** Leave a version out of use for good. The version in use carries on. */
export async function discard({ db }: Deps, versionId: string): Promise<void> {
  await db
    .update(aiEmployeeVersions)
    .set({ state: "replaced" })
    .where(and(eq(aiEmployeeVersions.id, versionId), eq(aiEmployeeVersions.state, "testing")));
}
