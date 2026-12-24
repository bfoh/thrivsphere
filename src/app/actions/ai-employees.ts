"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { advanceTask } from "@/lib/ai-team/advance";
import { changeEmployee, employeeWithVersion, hire, inputOf, openTasksOf, restoreVersion, setStatus, type Changed, type EmployeeInput } from "@/lib/ai-team/employees";
import type { AiTeamFormState } from "@/lib/ai-team/form-state";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { tellStaff, type StaffNotice } from "@/lib/ai-team/notices";
import { ABILITY_ASK, raiseAbilityRequest } from "@/lib/ai-team/requests";
import { mayUse, type ToolSettings } from "@/lib/ai-team/rules";
import { aiTeamContext, stopDeps, teamDeps } from "@/lib/ai-team/server";
import { templateByKey } from "@/lib/ai-team/templates";
import { TOOLS } from "@/lib/ai-team/tools/registry";
import { dollars } from "@/lib/ai-team/words";
import { personalDataFound } from "@/lib/ai/personal-data";
import type { Actor, Capability } from "@/lib/authz";
import { firstName } from "@/lib/dashboard";
import { sendEmail } from "@/lib/email";
import { SITE_URL } from "@/lib/seo";

/**
 * Hiring an AI employee, changing one, bringing back an earlier version, and switching one on,
 * pausing it or switching it off.
 *
 * All of it is the founder's alone, except pausing: like the stop switch, anyone who may use the
 * AI team can pause one AI employee. Each is audited under the person's own name by the access
 * check, and hiring, switching on and every change are emailed to the staff who use the AI team.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE = "/admin/ai-team/employees";
const NOT_FOUND = "That AI employee could not be found.";
const failed = (message: string): AiTeamFormState => ({ status: "error", message });

function text(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}
function idOf(fd: FormData): string | undefined {
  const id = text(fd, "id");
  return UUID.test(id) ? id : undefined;
}

/** What the hiring form holds. An ability the form does not name as on is off; money is typed in dollars. */
function formInput(fd: FormData): EmployeeInput {
  const cents = (name: string) => Math.round(Number(text(fd, name) || "x") * 100);
  const owner = text(fd, "owner");
  return {
    name: text(fd, "name"),
    role: text(fd, "role"),
    duties: fd.getAll("duty").filter((d): d is string => typeof d === "string"),
    tools: Object.fromEntries(TOOLS.map((t) => [t.key, text(fd, `tool:${t.key}`) === "auto" ? "auto" : "off"])) as ToolSettings,
    ownerId: UUID.test(owner) ? owner : null,
    taskBudgetCents: cents("taskBudget"),
    monthlyBudgetCents: cents("monthlyBudget"),
    weeklyItemLimit: Number(text(fd, "weekly") || "x"),
  };
}

/** The first name of the person acting, for words written about what they did. */
async function nameOf(actor: Actor): Promise<string> {
  const [person] = await getDb().select({ displayName: users.displayName }).from(users).where(eq(users.id, actor.userId)).limit(1);
  return firstName(person?.displayName) ?? "A colleague";
}

/** Email the staff once the page has been sent. A send that fails changes nothing that was done. */
function tellSoon(actor: Actor, notice: Omit<StaffNotice, "by">) {
  after(async () => {
    try {
      await tellStaff({ db: getDb(), send: sendEmail, siteUrl: SITE_URL.replace(/\/$/, "") }, { ...notice, by: await nameOf(actor) });
    } catch (err) {
      console.error("[ai-team] could not email the staff about a change", { employeeId: notice.employee.id, err });
    }
  });
}

/** What a newly hired or switched-on AI employee can do, for the email. */
function reachLines(input: EmployeeInput): string[] {
  const held = TOOLS.filter((t) => !t.always && mayUse({ tools: input.tools }, t.key));
  const does = held.filter((t) => !t.knows).map((t) => t.label.charAt(0).toLowerCase() + t.label.slice(1));
  const knows = held.filter((t) => t.knows).map((t) => t.knows!.charAt(0).toLowerCase() + t.knows!.slice(1));
  return [
    does.length ? `It may: ${does.join(", ")}.` : "",
    knows.length ? `It knows: ${knows.join(", ")}.` : "",
    `It may spend up to ${dollars(input.monthlyBudgetCents / 100)} a month, usually up to ${dollars(input.taskBudgetCents / 100)} on one task.`,
  ].filter(Boolean);
}

/** Hire an AI employee from the form: as a draft, or switched on. */
export async function hireAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_employees", action: "create", detail: "hired an AI employee" });
  const from = text(fd, "from");
  if (from !== "blank" && !templateByKey(from)) return failed("Choose what to start from.");
  const on = text(fd, "intent") === "on";
  const input = formInput(fd);
  const hired = await hire(teamDeps(), actor.userId, input, { templateKey: from === "blank" ? null : from, on });
  if (!hired.ok) return failed(hired.message);
  tellSoon(actor, { employee: { id: hired.employeeId, name: input.name.replace(/\s+/g, " ").trim() }, did: "hired", lines: [on ? "It is switched on." : "It is not switched on yet.", ...reachLines(input)], widened: [] });
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}/${hired.employeeId}?done=${on ? "hired_on" : "hired"}`);
}

/** After a change or a restore: start any saved tests, tell the staff, and go back to its page. */
function changed(result: Changed, actor: Actor, id: string, reason: string): AiTeamFormState {
  if (!result.ok) return failed(result.message);
  if (result.state === "unchanged") redirect(`${BASE}/${id}?done=unchanged`);
  const ctx = aiTeamContext();
  if (result.state === "testing" && ctx) {
    for (const taskId of result.taskIds) after(() => advanceTask(ctx, taskId).catch((err) => console.error("[ai-team] could not start a saved test", { taskId, err })));
  }
  tellSoon(actor, { employee: { id, name: result.name }, did: "changed", lines: result.change.lines, widened: result.change.widened, reason, testing: result.state === "testing", atOnce: result.state === "testing" ? result.change.record : undefined });
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}/${id}?done=${result.state === "testing" ? "testing" : "changed"}`);
}

/** Change an AI employee to what the form holds. The reason is kept with the change. */
export async function changeEmployeeAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_employees", entityId: id, action: "update", detail: "changed an AI employee" });
  if (!id) return failed(NOT_FOUND);
  const reason = text(fd, "reason").replace(/\s+/g, " ").trim();
  return changed(await changeEmployee(teamDeps(), actor.userId, id, formInput(fd), { reason, test: text(fd, "then") === "test", connected: !!aiTeamContext() }), actor, id, reason);
}

/** Bring back an earlier version of an AI employee, as a new version. */
export async function restoreVersionAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_employees", entityId: id, action: "update", detail: "restored an earlier version of an AI employee" });
  if (!id) return failed(NOT_FOUND);
  const number = Number(text(fd, "number") || "x");
  if (!Number.isInteger(number) || number < 1) return failed("That version could not be found.");
  return changed(await restoreVersion(teamDeps(), actor.userId, id, number, { test: text(fd, "then") === "test", connected: !!aiTeamContext() }), actor, id, `Restored version ${number}.`);
}

const STATUS: Record<string, { to: "on" | "paused" | "off"; needs: Capability; detail: string; done: string; refused: string }> = {
  on: { to: "on", needs: "aiteam:manage", detail: "switched on an AI employee", done: "on", refused: "It is already switched on, or it no longer exists." },
  paused: { to: "paused", needs: "aiteam:stop", detail: "paused an AI employee", done: "paused", refused: "It is not switched on, so there is nothing to pause." },
  off: { to: "off", needs: "aiteam:manage", detail: "switched off an AI employee", done: "off", refused: "It is already switched off, or it no longer exists." },
};

/**
 * Switch an AI employee on, pause it, or switch it off. Paused or off, it is given nothing new
 * and whatever it was working on is stopped before the page comes back.
 */
export async function setStatusAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const to = text(fd, "to");
  const change = Object.hasOwn(STATUS, to) ? STATUS[to] : null;
  // The access check comes before anything is said, even for a change that does not exist.
  const actor = await requireAiTeam(change?.needs ?? "aiteam:manage", { entity: "ai_employees", entityId: id, action: "update", detail: change?.detail ?? "tried to change an AI employee's status" });
  if (!change) return failed("That could not be done.");
  if (!id) return failed(NOT_FOUND);
  const deps = teamDeps();
  if (!(await setStatus(deps, id, change.to))) return failed(change.refused);

  if (change.to === "on") {
    const row = await employeeWithVersion(deps.db, id);
    if (row) tellSoon(actor, { employee: { id, name: row.employee.name }, did: "switched on", lines: reachLines(inputOf(row.employee, row.live)), widened: [] });
  }
  if (change.to !== "on") {
    // Each task has its own lease, so they are ended together. One another call is working on stops itself at its next step.
    const { advance } = stopDeps();
    const open = await openTasksOf(deps.db, id);
    await Promise.all(open.map((task) => advance(task.id).catch((err) => console.error("[ai-team] could not stop a task", { taskId: task.id, err }))));
  }
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}/${id}?done=${change.done}`);
}

/**
 * Ask the developer for an ability the system does not have. An AI employee can only be given
 * what the system can already do, so this is how the list grows. It goes on the developer's list.
 */
export async function askForAbilityAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_requests", entityId: id, action: "create", detail: "asked the developer for a new ability for an AI employee" });
  if (!id) return failed(NOT_FOUND);
  const words = text(fd, "words").replace(/\s+/g, " ").trim();
  if (words.length < ABILITY_ASK.min) return failed("Say what you want it to be able to do.");
  if (words.length > ABILITY_ASK.max) return failed(`Keep it under ${ABILITY_ASK.max} characters.`);
  const found = personalDataFound(words);
  if (found) return failed(`Nothing was sent: the text includes ${found}. Take it out and try again.`);
  const db = getDb();
  if (!(await employeeWithVersion(db, id))) return failed(NOT_FOUND);
  await raiseAbilityRequest(db, new Date(), id, { trigger: "ability_wanted", by: await nameOf(actor), words });
  revalidatePath("/admin/ai-team", "layout");
  redirect(`${BASE}/${id}?done=asked`);
}
