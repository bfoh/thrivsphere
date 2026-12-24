import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { aiEmployeeVersions, aiEmployees } from "@/db/schema";
import type { Db } from "../context";
import { mayStart } from "../rules";
import { readSettings } from "../settings";
import { spendFor } from "../spend";
import type { ToolDef } from "../tools/types";
import { dollars } from "../words";
import { activeCases, startTests } from "./tests";
import { discard, makeVersion, nextSettings, promote } from "./versions";

type Deps = { db: Db; now: () => Date; tools: ToolDef[]; runtimeName: string };

export type Brought =
  /** It already reads everything in force. */
  | { ok: true; state: "unchanged" }
  /** live: the new version is in use. testing: its saved tests are running, as the tasks named. */
  | { ok: true; state: "live" | "testing"; versionId: string; taskIds: string[] }
  | { ok: false; message: string };

/**
 * Bring one AI employee up to date with Training: make a new version from the lessons in force
 * now, then either run its saved tests against that version first (`test`), or put it into use
 * at once. Putting it into use without running tests that exist is recorded on the version.
 *
 * The tests are paid runs. Before any starts, the stop switch, the AI employee's status and the
 * month's spending limits are checked for the whole batch, so tests never start that cannot finish.
 */
export async function bringUpToDate(deps: Deps, employeeId: string, by: string, opts: { test: boolean; reason: string; /** False when the AI provider is not connected, so no test could run. */ connected?: boolean }): Promise<Brought> {
  const { db } = deps;
  const [row] = await db
    .select({ employee: aiEmployees, live: aiEmployeeVersions })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(eq(aiEmployees.id, employeeId))
    .limit(1);
  if (!row) return { ok: false, message: "That AI employee could not be found." };
  const { employee, live } = row;

  const next = await nextSettings(db, deps.tools, live);
  if (!next.behind) return { ok: true, state: "unchanged" };

  const saved = await activeCases(db, employeeId);
  const cases = opts.test ? saved : [];
  if (cases.length) {
    const otherwise = "Put it into use without testing, or try again later.";
    if (opts.connected === false) return { ok: false, message: `The AI team is not connected to its AI provider yet, so ${employee.name}'s saved tests cannot run. ${otherwise}` };
    if ((await readSettings(db)).stoppedAt) return { ok: false, message: `All AI employees are stopped, so ${employee.name}'s saved tests cannot run. ${otherwise}` };
    if (employee.status === "paused" || employee.status === "off") return { ok: false, message: `${employee.name} is switched off, so its saved tests cannot run. ${otherwise}` };
    const mostCents = cases.length * live.taskBudgetCents;
    const allowed = mayStart({ taskBudgetCents: mostCents, ...(await spendFor(db, deps.now(), { id: randomUUID(), employeeId }, employee)) });
    if (!allowed.ok) {
      return { ok: false, message: `There is not enough left of this month's spending limit to run ${employee.name}'s saved ${cases.length === 1 ? "test" : "tests"} (up to ${dollars(mostCents / 100)}). ${otherwise}` };
    }
  }

  const reason = [
    opts.reason,
    next.added.length ? `Added what every AI employee can do: ${next.added.join(", ")}.` : "",
    saved.length && !cases.length ? "Put into use without running its saved tests." : "",
  ]
    .filter(Boolean)
    .join(" ");
  const version = await makeVersion(deps, employeeId, next.settings, by, reason);
  if (!cases.length) {
    await promote(deps, version.id);
    return { ok: true, state: "live", versionId: version.id, taskIds: [] };
  }
  try {
    return { ok: true, state: "testing", versionId: version.id, taskIds: await startTests(deps, version, cases, by, deps.runtimeName) };
  } catch (err) {
    // No test started, so the version would never be judged. Put it aside; the AI employee still shows as behind.
    await discard(deps, version.id).catch(() => {});
    throw err;
  }
}
