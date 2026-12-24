import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { STAFF_ROLES, can } from "@/lib/authz";
import { aiEmployeeVersions, aiEmployees, aiTasks, users } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";
import { HIRING, TASK_BUDGET } from "./config";
import type { Db, Employee, Version } from "./context";
import { OPEN_STATES, configHash, mayUse, minTaskBudgetCents, versionProblems, type EmployeeStatus, type ToolSetting, type ToolSettings } from "./rules";
import { BLANK, compileInstructions, templateByKey, type Template } from "./templates";
import { toolFacts, withEveryoneTools } from "./tools/registry";
import type { ToolDef } from "./tools/types";
import { lessonsInForce, taughtText } from "./training/compile";
import { applySettings, type Applied } from "./training/update";
import { makeVersion, promote, type VersionSettings } from "./training/versions";
import { dollars } from "./words";

/**
 * Hiring an AI employee, changing one, and switching it on and off.
 *
 * The person hiring writes a name, a role and duties, chooses what it may do from what the system
 * can already do, and sets its limits. Its way of working and its fixed rules are never typed
 * into a form: code writes its standing instructions from the form and from the ready-made AI
 * employee it started as (templates.ts).
 *
 * Nothing about an AI employee changes in place. Every change to what it reads or may do makes a
 * new version, with who made it and why, and any earlier version can be brought back.
 */

type Deps = { db: Db; now: () => Date; tools: ToolDef[]; runtimeName: string };

/** What the hiring form holds. Amounts are whole US cents. */
export type EmployeeInput = {
  name: string;
  role: string;
  duties: string[];
  tools: ToolSettings;
  /** The person who looks after it. */
  ownerId: string | null;
  taskBudgetCents: number;
  monthlyBudgetCents: number;
  weeklyItemLimit: number;
};

export type Hired = { ok: true; employeeId: string } | { ok: false; message: string };

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The form's text as it is stored: no stray spaces, no empty duties. */
export function tidy(input: EmployeeInput): EmployeeInput {
  return { ...input, name: squash(input.name), role: squash(input.role), duties: input.duties.map(squash).filter(Boolean) };
}

/**
 * Every ability this system has, each with a setting. One the form did not name is off, except
 * one no AI employee can work without. A key that is not an ability of ours is kept as it came,
 * so that the checks refuse it.
 */
export function everyTool(settings: ToolSettings, tools: ToolDef[]): ToolSettings {
  const ours = Object.fromEntries(tools.map((t) => [t.key, t.always ? "auto" : Object.hasOwn(settings, t.key) ? settings[t.key] : "off"]));
  return { ...settings, ...ours } as ToolSettings;
}

/** Why nothing can be set to ask first yet. Said once in the form, under the list. */
export const ASK_FIRST_LATER = "None of these sends or publishes anything, so none needs a person's approval each time. \"Asks first\" arrives with the first ability that does.";

/** One ability as the hiring form shows it. Plain data, so a page can hand it to the form. */
export type Ability = {
  key: string;
  label: string;
  explains: string;
  /** Listed under "What it knows", with these words. */
  knows: string | null;
  /** Why it cannot be switched off. */
  always: string | null;
  /** Why it cannot be switched on. */
  locked: string | null;
  /** Every AI employee has it unless it is switched off: on when starting blank. */
  everyone: boolean;
};
export const abilitiesOf = (tools: ToolDef[]): Ability[] =>
  tools.map((t) => ({
    key: t.key,
    label: t.label,
    explains: t.explains,
    knows: t.knows ?? null,
    always: t.always ?? null,
    locked: t.loosest === "ask" ? "It may only act after a person approves each time, which is not built yet." : null,
    everyone: t.everyone === true,
  }));

/** What the form starts with when nothing is copied from a ready-made AI employee: only what every AI employee has. */
export const blankInput = (tools: ToolDef[], ownerId: string | null): EmployeeInput => ({
  name: "",
  role: "",
  duties: [""],
  tools: Object.fromEntries(tools.map((t) => [t.key, t.everyone ? "auto" : "off"])) as ToolSettings,
  ownerId,
  taskBudgetCents: BLANK.taskBudgetCents,
  monthlyBudgetCents: BLANK.monthlyBudgetCents,
  weeklyItemLimit: BLANK.weeklyItemLimit,
});

/**
 * Why a form may not be saved, in words for the person filling it in. Null when it may.
 * The same checks run for a new hire, a change and a restored version.
 */
export function inputProblem(raw: EmployeeInput, tools: ToolDef[]): string | null {
  const input = tidy(raw);
  const { name, role, duties } = HIRING;
  if (input.name.length < name.min || input.name.length > name.max) return `Give it a name of ${name.min} to ${name.max} characters.`;
  if (input.role.length < role.min) return "Say in a sentence or two what this AI employee is for.";
  if (input.role.length > role.max) return `Keep the role under ${role.max} characters.`;
  if (!input.duties.length) return "Give it at least one duty.";
  if (input.duties.length > duties.most) return `Keep to ${duties.most} duties or fewer.`;
  if (input.duties.some((d) => d.length > duties.chars)) return `Keep each duty under ${duties.chars} characters.`;
  const found = personalDataFound([input.name, input.role, ...input.duties].join("\n"));
  if (found) return `An AI employee's name, role and duties cannot include ${found}. They are kept by the AI provider and cannot be deleted there.`;

  for (const tool of tools) {
    const setting: ToolSetting | undefined = input.tools[tool.key];
    if (tool.always && setting !== "auto") return `"${tool.label}" cannot be switched off. ${tool.always}`;
    // Acting only after a person approves comes with the first ability that sends or publishes. Until then nothing can be set to it.
    if (setting === "ask") return `"${tool.label}" cannot be set to ask first yet. Choose "Does this on its own" or "Off".`;
  }
  const problems = versionProblems(input.tools, toolFacts(tools));
  if (problems.length) return problems[0];

  const least = minTaskBudgetCents(input.tools);
  if (!Number.isInteger(input.taskBudgetCents) || input.taskBudgetCents < least || input.taskBudgetCents > TASK_BUDGET.maxCents) {
    return `Set the usual limit for one task between ${dollars(least / 100)} and ${dollars(TASK_BUDGET.maxCents / 100)}.`;
  }
  const { monthlyCents, weekly } = HIRING;
  if (!Number.isInteger(input.monthlyBudgetCents) || input.monthlyBudgetCents < Math.max(monthlyCents.min, input.taskBudgetCents) || input.monthlyBudgetCents > monthlyCents.max) {
    return `Set the monthly limit between ${dollars(Math.max(monthlyCents.min, input.taskBudgetCents) / 100)} and ${dollars(monthlyCents.max / 100)}. It cannot be less than the limit for one task.`;
  }
  if (!Number.isInteger(input.weeklyItemLimit) || input.weeklyItemLimit < weekly.min || input.weeklyItemLimit > weekly.max) return `Set how many tasks it may be given each week between ${weekly.min} and ${weekly.max}.`;
  return null;
}

/** What "What it knows" records: the labels' keys of the reading abilities it holds. Kept with the version, for the record. */
const knowledgeOf = (settings: ToolSettings, tools: ToolDef[]) => tools.filter((t) => t.knows && mayUse({ tools: settings }, t.key)).map((t) => t.key.replace(/^get_/, ""));

/**
 * One version's settings, from the form: the standing instructions are written by code from the
 * role, the duties and the way of working of what it started as, and what it has been taught is
 * whatever is in force in Training at this moment.
 */
async function settingsFrom(db: Db, tools: ToolDef[], employeeId: string, template: Template | null, input: EmployeeInput, base: { model: string; effort: string }): Promise<VersionSettings> {
  const lessons = await lessonsInForce(db, employeeId);
  return {
    role: input.role,
    duties: input.duties,
    instructions: compileInstructions(template, input),
    tools: input.tools,
    knowledge: knowledgeOf(input.tools, tools),
    model: base.model,
    effort: base.effort,
    taskBudgetCents: input.taskBudgetCents,
    taught: taughtText(lessons, mayUse({ tools: input.tools }, "get_procedure") !== null),
    lessonRefs: lessons.map(({ lessonId, number }) => ({ lessonId, number })),
  };
}

const isTakenName = (err: unknown) => /ai_employees_name_uq|23505/.test(`${(err as { code?: string })?.code ?? ""} ${(err as { cause?: { code?: string; message?: string } })?.cause?.code ?? ""} ${(err as Error)?.message ?? ""} ${(err as { cause?: { message?: string } })?.cause?.message ?? ""}`);
const taken = (name: string) => `You already have an AI employee called ${name}.`;

async function ownerProblem(db: Db, ownerId: string | null): Promise<string | null> {
  if (!ownerId) return "Choose who looks after it.";
  const roles = STAFF_ROLES.filter((role) => can({ userId: "", role, status: "active" }, "aiteam:view"));
  const [owner] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, ownerId), eq(users.status, "active"), inArray(users.role, roles))).limit(1);
  return owner ? null : "Choose a member of staff who can use the AI team to look after it.";
}

/**
 * Hire an AI employee. `templateKey` says which ready-made one it started as, or null for one
 * started blank. It is made switched on, or as "not switched on yet": it exists, can be read and
 * tried, and is given no tasks until someone who may manage the team switches it on.
 */
export async function hire(deps: Deps, by: string, raw: EmployeeInput, opts: { templateKey: string | null; on: boolean }): Promise<Hired> {
  const { db } = deps;
  const template = templateByKey(opts.templateKey);
  if (opts.templateKey && !template) return { ok: false, message: "Choose what to start from." };
  const input = { ...tidy(raw), tools: everyTool(raw.tools, deps.tools) };
  const problem = inputProblem(input, deps.tools) ?? (await ownerProblem(db, input.ownerId));
  if (problem) return { ok: false, message: problem };

  const [existing] = await db.select({ id: aiEmployees.id }).from(aiEmployees).where(sql`lower(${aiEmployees.name}) = ${input.name.toLowerCase()}`).limit(1);
  if (existing) return { ok: false, message: taken(input.name) };

  const at = deps.now();
  const employeeId = randomUUID();
  const versionId = randomUUID();
  const settings = await settingsFrom(db, deps.tools, employeeId, template, input, template ?? BLANK);
  // The AI employee and its first version point at each other, so they are saved in one statement: both or neither.
  const first = db.$with("first_version").as(
    db
      .insert(aiEmployeeVersions)
      .values({ id: versionId, employeeId, number: 1, ...settings, configHash: configHash(settings), state: "live", authorId: by, reason: template ? `Hired from the ${template.name} template.` : "Hired, started blank.", createdAt: at })
      .returning({ id: aiEmployeeVersions.id })
  );
  try {
    await db.with(first).insert(aiEmployees).values({
      id: employeeId,
      name: input.name,
      templateKey: template?.key ?? null,
      ownerId: input.ownerId,
      status: opts.on ? "on" : "draft",
      currentVersionId: versionId,
      monthlyBudgetCents: input.monthlyBudgetCents,
      weeklyItemLimit: input.weeklyItemLimit,
      createdBy: by,
      createdAt: at,
      updatedAt: at,
    });
  } catch (err) {
    // Two people hiring the same name at the same moment: the database lets one through.
    if (isTakenName(err)) return { ok: false, message: taken(input.name) };
    throw err;
  }
  return { ok: true, employeeId };
}

/** What the hiring form starts with for one ready-made AI employee: the template, exactly as it reads. */
export const inputFromTemplate = (template: Template, ownerId: string | null): EmployeeInput => ({
  name: template.name,
  role: template.role,
  duties: template.duties,
  tools: template.tools,
  ownerId,
  taskBudgetCents: template.taskBudgetCents,
  monthlyBudgetCents: template.monthlyBudgetCents,
  weeklyItemLimit: template.weeklyItemLimit,
});

/** Hire a ready-made AI employee exactly as its template reads, looked after by the person hiring. Not switched on. */
export const hireFromTemplate = (deps: Deps, template: Template, by: string): Promise<Hired> => hire(deps, by, inputFromTemplate(template, by), { templateKey: template.key, on: false });

/** What an AI employee is now, as the form would hold it. */
export const inputOf = (employee: Employee, version: Version): EmployeeInput => ({
  name: employee.name,
  role: version.role,
  duties: version.duties,
  tools: version.tools,
  ownerId: employee.ownerId,
  taskBudgetCents: version.taskBudgetCents,
  monthlyBudgetCents: employee.monthlyBudgetCents,
  weeklyItemLimit: employee.weeklyItemLimit,
});

/**
 * What changed between two states of an AI employee, in plain words. `widened` is the part that
 * gives it more reach. `record` is the part kept on its own record and not in a version: its name,
 * who looks after it, and its monthly and weekly limits. Those are not something a saved test can
 * check, so they change at once even when the rest waits for its tests.
 */
export type Change = { lines: string[]; widened: string[]; record: string[] };

const rank: Record<string, number> = { off: 0, ask: 1, auto: 2 };

/**
 * Put words to a change. `widened` holds the parts that let the AI employee do, see or spend
 * more than before: those are the changes staff are told about by email.
 */
export function describeChange(before: EmployeeInput, after: EmployeeInput, tools: ToolDef[]): Change {
  const lines: string[] = [];
  const widened: string[] = [];
  const record: string[] = [];
  const more = (line: string) => {
    lines.push(line);
    widened.push(line);
  };
  /** A line about its own record. */
  const own = (line: string, wider = false) => {
    (wider ? more : (l: string) => lines.push(l))(line);
    record.push(line);
  };
  if (before.name !== after.name) own(`Renamed from ${before.name} to ${after.name}.`);
  if (before.role !== after.role) lines.push("Its role was reworded.");
  if (before.duties.join("\n") !== after.duties.join("\n")) lines.push("Its duties were changed.");
  for (const tool of tools) {
    const was = rank[before.tools[tool.key] ?? "off"] ?? 0;
    const is = rank[after.tools[tool.key] ?? "off"] ?? 0;
    if (was === is) continue;
    const label = tool.knows ?? tool.label;
    if (is === 0) lines.push(`${tool.knows ? "No longer knows" : "May no longer"}: ${label}.`);
    else if (was === 0) more(`${tool.knows ? "Now knows" : "May now"}: ${label}${is === 1 ? " (asks first)" : ""}.`);
    else if (is > was) more(`No longer asks first: ${label}.`);
    else lines.push(`Now asks first: ${label}.`);
  }
  const money = (what: string, was: number, is: number) => {
    if (was === is) return;
    const line = `${what}: ${dollars(was / 100)} to ${dollars(is / 100)}.`;
    if (is > was) more(line);
    else lines.push(line);
  };
  money("Usual limit for one task", before.taskBudgetCents, after.taskBudgetCents);
  if (before.monthlyBudgetCents !== after.monthlyBudgetCents) own(`Monthly limit: ${dollars(before.monthlyBudgetCents / 100)} to ${dollars(after.monthlyBudgetCents / 100)}.`, after.monthlyBudgetCents > before.monthlyBudgetCents);
  if (before.weeklyItemLimit !== after.weeklyItemLimit) own(`Tasks it may be given each week: ${before.weeklyItemLimit} to ${after.weeklyItemLimit}.`, after.weeklyItemLimit > before.weeklyItemLimit);
  if (before.ownerId !== after.ownerId) own("Someone else now looks after it.");
  return { lines, widened, record };
}

export type Changed =
  /** Nothing in the form differed from what it is now. */
  | { ok: true; state: "unchanged"; employeeId: string }
  /** live: in use now. testing: its saved tests are running, as the tasks named; the old settings stay in use until they pass. */
  | { ok: true; state: "live" | "testing"; employeeId: string; name: string; change: Change; taskIds: string[] }
  | { ok: false; message: string };

type ChangeOpts = { reason: string; /** Run its saved tests against the new version before it comes into use. */ test: boolean; connected?: boolean };

/** One AI employee with the version in use. Null when there is no such AI employee. */
export async function employeeWithVersion(db: Db, employeeId: string) {
  const [row] = await db
    .select({ employee: aiEmployees, live: aiEmployeeVersions })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(eq(aiEmployees.id, employeeId))
    .limit(1);
  return row ?? null;
}

/**
 * Change an AI employee to what the form now holds. Every change makes a new version, which
 * keeps who made it, why, and what changed. What it reads or may do is in the version itself, and
 * can wait for its saved tests. Its name, who looks after it and its monthly and weekly limits
 * are on its own record: those change at once, because a saved test has nothing to say about them.
 */
export async function changeEmployee(deps: Deps, by: string, employeeId: string, raw: EmployeeInput, opts: ChangeOpts): Promise<Changed> {
  const { db } = deps;
  const row = await employeeWithVersion(db, employeeId);
  if (!row) return { ok: false, message: "That AI employee could not be found." };
  const { employee, live } = row;

  const input = { ...tidy(raw), tools: everyTool(raw.tools, deps.tools) };
  const reason = squash(opts.reason);
  if (reason.length < HIRING.reason.min) return { ok: false, message: "Say why you are making this change. It is kept with the change." };
  if (reason.length > HIRING.reason.max) return { ok: false, message: `Keep the reason under ${HIRING.reason.max} characters.` };
  const personal = personalDataFound(reason);
  if (personal) return { ok: false, message: `The reason cannot include ${personal}.` };
  const problem = inputProblem(input, deps.tools) ?? (input.ownerId === employee.ownerId ? null : await ownerProblem(db, input.ownerId));
  if (problem) return { ok: false, message: problem };

  const before = { ...inputOf(employee, live), tools: everyTool(live.tools, deps.tools) };
  const change = describeChange(before, input, deps.tools);
  const settings = await settingsFrom(db, deps.tools, employee.id, templateByKey(employee.templateKey), input, live);
  const reads = configHash(settings) !== live.configHash;
  if (!change.lines.length && !reads) return { ok: true, state: "unchanged", employeeId };
  // Nothing in the form differs, but what it reads would: its training has moved on since its last version, or that version was made before instructions were written by code.
  if (!change.lines.length) change.lines.push("Its instructions were brought up to date with its settings and training.");

  // A name another AI employee has is refused before anything is written.
  if (input.name.toLowerCase() !== employee.name.toLowerCase()) {
    const [clash] = await db.select({ id: aiEmployees.id }).from(aiEmployees).where(and(sql`lower(${aiEmployees.name}) = ${input.name.toLowerCase()}`, ne(aiEmployees.id, employee.id))).limit(1);
    if (clash) return { ok: false, message: taken(input.name) };
  }
  // The new version first: it is the part that can be refused (its saved tests may not be able to run), and nothing is written when it is.
  let applied: Applied;
  if (reads) {
    applied = await applySettings(deps, { employee: { ...employee, name: input.name, monthlyBudgetCents: input.monthlyBudgetCents }, live }, settings, by, { ...opts, reason, changes: change.lines });
    if (!applied.ok) return applied;
  } else {
    // Only its own record changes. It reads exactly what it read before, so there is nothing to test:
    // the version is made to keep the change and its reason in the history, and a change still being tested is left alone.
    const version = await makeVersion(deps, employee.id, settings, by, reason, { changes: change.lines, keepPending: true });
    await promote(deps, version.id);
    applied = { ok: true, state: "live", versionId: version.id, taskIds: [] };
  }
  if (input.name !== employee.name || input.ownerId !== employee.ownerId || input.monthlyBudgetCents !== employee.monthlyBudgetCents || input.weeklyItemLimit !== employee.weeklyItemLimit) {
    try {
      await db.update(aiEmployees).set({ name: input.name, ownerId: input.ownerId, monthlyBudgetCents: input.monthlyBudgetCents, weeklyItemLimit: input.weeklyItemLimit, updatedAt: deps.now() }).where(eq(aiEmployees.id, employee.id));
    } catch (err) {
      // Two people taking the same name at the same moment: the database lets one through.
      if (isTakenName(err)) return { ok: false, message: taken(input.name) };
      throw err;
    }
  }
  return { ok: true, state: applied.state, employeeId, name: input.name, change, taskIds: applied.taskIds };
}

/**
 * Bring back an earlier version: its role, duties, abilities and limit for one task, as they were.
 * It becomes a new version that copies the old one. What it has been taught stays as it is now,
 * because that is changed in Training; its name and its monthly and weekly limits stay too.
 */
export async function restoreVersion(deps: Deps, by: string, employeeId: string, number: number, opts: Omit<ChangeOpts, "reason">): Promise<Changed> {
  const { db } = deps;
  const row = await employeeWithVersion(db, employeeId);
  if (!row) return { ok: false, message: "That AI employee could not be found." };
  const [old] = await db.select().from(aiEmployeeVersions).where(and(eq(aiEmployeeVersions.employeeId, employeeId), eq(aiEmployeeVersions.number, number))).limit(1);
  if (!old) return { ok: false, message: "That version could not be found." };
  if (old.id === row.live.id) return { ok: false, message: "That version is the one in use." };
  // An ability added since then is one every AI employee now has; one removed since then is dropped.
  const ours = Object.fromEntries(Object.entries(old.tools).filter(([key]) => deps.tools.some((t) => t.key === key)));
  const tools = withEveryoneTools(ours, deps.tools).tools;
  return changeEmployee(deps, by, employeeId, { ...inputOf(row.employee, old), tools }, { ...opts, reason: `Restored version ${number}.` });
}

/** The changes of status a person may make, and what each needs the AI employee to be now. */
const FROM: Record<Exclude<EmployeeStatus, "draft">, EmployeeStatus[]> = {
  on: ["draft", "paused", "off"],
  paused: ["on"],
  off: ["draft", "on", "paused"],
};

/**
 * Switch an AI employee on, pause it, or switch it off. Paused or off, it is given no new tasks
 * and its running tasks stop at their next step. False when it was not in a state that allows it.
 */
export async function setStatus(deps: Pick<Deps, "db" | "now">, employeeId: string, to: Exclude<EmployeeStatus, "draft">): Promise<boolean> {
  const rows = await deps.db
    .update(aiEmployees)
    .set({ status: to, updatedAt: deps.now() })
    .where(and(eq(aiEmployees.id, employeeId), inArray(aiEmployees.status, FROM[to]), ne(aiEmployees.status, to)))
    .returning({ id: aiEmployees.id });
  return rows.length > 0;
}

/** Switch on an AI employee that has not been on before. False when it is not waiting to be switched on. */
export async function switchOn(deps: Pick<Deps, "db" | "now">, employeeId: string): Promise<boolean> {
  const rows = await deps.db
    .update(aiEmployees)
    .set({ status: "on", updatedAt: deps.now() })
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.status, "draft")))
    .returning({ id: aiEmployees.id });
  return rows.length > 0;
}

/** The unfinished tasks of one AI employee. Once it is paused or switched off, looking at each one ends it. */
export const openTasksOf = (db: Db, employeeId: string) => db.select({ id: aiTasks.id }).from(aiTasks).where(and(eq(aiTasks.employeeId, employeeId), inArray(aiTasks.state, OPEN_STATES)));
