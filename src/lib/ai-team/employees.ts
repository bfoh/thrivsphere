import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { aiEmployeeVersions, aiEmployees } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import type { Db } from "./context";
import { configHash, versionProblems } from "./rules";
import type { Template } from "./templates";
import { toolFacts } from "./tools/registry";
import type { ToolDef } from "./tools/types";

/**
 * Hiring an AI employee and switching it on. Editing, pausing and the hiring form come with the
 * hiring phase; until then an AI employee is made from a template, exactly as the template reads.
 */

export type Hired = { ok: true; employeeId: string } | { ok: false; message: string };

/**
 * Make an AI employee from a template. It starts as "not switched on yet": it exists, and can be
 * read, but it is given no tasks until someone who may manage the team switches it on.
 */
export async function hireFromTemplate(deps: { db: Db; now: () => Date; tools: ToolDef[] }, template: Template, by: string): Promise<Hired> {
  const { db } = deps;
  // The same checks the hiring form will run: no setting looser than a tool allows, and nothing personal in the standing text.
  const problems = versionProblems(template.tools, toolFacts(deps.tools));
  if (problems.length) return { ok: false, message: problems[0] };
  const found = personalDataFound([template.name, template.role, ...template.duties, template.instructions].join("\n"));
  if (found) return { ok: false, message: `An AI employee's standing instructions cannot include ${found}.` };

  const [existing] = await db.select({ id: aiEmployees.id }).from(aiEmployees).where(eq(aiEmployees.name, template.name)).limit(1);
  if (existing) return { ok: false, message: `You already have an AI employee called ${template.name}.` };

  const settings = { role: template.role, duties: template.duties, instructions: template.instructions, tools: template.tools, knowledge: template.knowledge, model: template.model, effort: template.effort, taskBudgetCents: template.taskBudgetCents };
  const at = deps.now();
  const employeeId = randomUUID();
  const versionId = randomUUID();
  // The AI employee and its first version point at each other, so they are saved in one statement: both or neither.
  const first = db.$with("first_version").as(
    db
      .insert(aiEmployeeVersions)
      .values({ id: versionId, employeeId, number: 1, ...settings, configHash: configHash(settings), state: "live", authorId: by, reason: `Hired from the ${template.name} template.`, createdAt: at })
      .returning({ id: aiEmployeeVersions.id })
  );
  await db.with(first).insert(aiEmployees).values({
    id: employeeId,
    name: template.name,
    ownerId: by,
    status: "draft",
    currentVersionId: versionId,
    monthlyBudgetCents: template.monthlyBudgetCents,
    weeklyItemLimit: template.weeklyItemLimit,
    createdBy: by,
    createdAt: at,
    updatedAt: at,
  });
  return { ok: true, employeeId };
}

/** Switch on an AI employee that has not been on before. False when it is not waiting to be switched on. */
export async function switchOn(deps: { db: Db; now: () => Date }, employeeId: string): Promise<boolean> {
  const rows = await deps.db
    .update(aiEmployees)
    .set({ status: "on", updatedAt: deps.now() })
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.status, "draft")))
    .returning({ id: aiEmployees.id });
  return rows.length > 0;
}
