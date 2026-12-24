"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getDb } from "@/db";
import { aiRequests } from "@/db/schema";
import { advanceTask } from "@/lib/ai-team/advance";
import { giveTask, runAgain, type Given } from "@/lib/ai-team/assign";
import { hireFromTemplate, switchOn } from "@/lib/ai-team/employees";
import type { AiTeamFormState } from "@/lib/ai-team/form-state";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { answerRequest, markRead } from "@/lib/ai-team/requests";
import { aiTeamContext, stopDeps, teamDeps } from "@/lib/ai-team/server";
import { saveStopReason, startAgain, stopAll } from "@/lib/ai-team/stop";
import { templateByKey } from "@/lib/ai-team/templates";

/**
 * What people do to the AI team from the back office: stop it, hire, give a task, answer.
 *
 * Stopping is open to anyone who may use the AI team. Hiring, switching on and starting again
 * are the founder's alone. Each is audited under the person's own name by the access check.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const failed = (message: string): AiTeamFormState => ({ status: "error", message });
const NOT_SET_UP = "The AI team is not connected to its AI provider yet, so a task cannot start. The developer needs to finish setting it up.";

function text(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

/** The id a form names, when it has the form of one. The access check comes before anything is said about it. */
function idOf(fd: FormData): string | undefined {
  const id = text(fd, "id");
  return UUID.test(id) ? id : undefined;
}

export async function stopEverything(): Promise<void> {
  const actor = await requireAiTeam("aiteam:stop", { entity: "ai_settings", action: "update", detail: "stopped all AI employees" });
  await stopAll(stopDeps(), actor);
  revalidatePath("/admin/ai-team", "layout");
  redirect("/admin/ai-team/stop");
}

export async function saveWhyStopped(fd: FormData): Promise<void> {
  const actor = await requireAiTeam("aiteam:stop", { entity: "ai_settings", action: "update", detail: "said why the AI employees were stopped" });
  await saveStopReason(stopDeps(), actor, text(fd, "reason"));
  revalidatePath("/admin/ai-team", "layout");
  redirect("/admin/ai-team/stop?saved=1");
}

export async function startTeamAgain(): Promise<void> {
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_settings", action: "update", detail: "started the AI team again" });
  await startAgain(stopDeps(), actor);
  revalidatePath("/admin/ai-team", "layout");
  redirect("/admin/ai-team");
}

/** Start a task that was just stored, once the page has been sent. The scheduled job picks it up if this does not finish. */
function startSoon(taskId: string) {
  const ctx = aiTeamContext();
  if (!ctx) return;
  after(() => advanceTask(ctx, taskId).catch((err) => console.error("[ai-team] could not start a task", { taskId, err })));
}

function opened(given: Given): AiTeamFormState {
  if (!given.ok) return failed(given.message);
  startSoon(given.taskId);
  revalidatePath("/admin/ai-team", "layout");
  redirect(`/admin/ai-team/tasks/${given.taskId}`);
}

/** Hire an AI employee from a ready-made template. It starts switched off. */
export async function hireFromTemplateAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_employees", action: "create", detail: "hired an AI employee from a template" });
  const template = templateByKey(text(fd, "template"));
  if (!template) return failed("Choose which AI employee to hire.");
  const hired = await hireFromTemplate(teamDeps(), template, actor.userId);
  if (!hired.ok) return failed(hired.message);
  revalidatePath("/admin/ai-team", "layout");
  redirect("/admin/ai-team");
}

/** Switch on an AI employee for the first time, so it can be given tasks. */
export async function switchOnAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  await requireAiTeam("aiteam:manage", { entity: "ai_employees", entityId: id, action: "update", detail: "switched on an AI employee" });
  if (!id) return failed("That AI employee could not be found.");
  if (!(await switchOn(teamDeps(), id))) return failed("It is already switched on, or it no longer exists.");
  revalidatePath("/admin/ai-team", "layout");
  redirect("/admin/ai-team");
}

/** Give an AI employee a task. Nothing is stored or sent unless every check passes. */
export async function giveTaskAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_tasks", action: "create", detail: "gave an AI employee a task" });
  if (!aiTeamContext()) return failed(NOT_SET_UP);
  const employeeId = text(fd, "employeeId");
  if (!UUID.test(employeeId)) return failed("Choose an AI employee.");
  const dollars = Number(text(fd, "budget"));
  const brief = Object.fromEntries(["topic", "audience", "takeaway", "length", "notes", "request"].map((name) => [name, text(fd, name)]));
  return opened(await giveTask(teamDeps(), actor.userId, { employeeId, brief, budgetCents: Math.round(dollars * 100) }));
}

/** Give a task that has ended again, as a new task. */
export async function runAgainAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_tasks", entityId: id, action: "create", detail: "ran an AI employee's task again" });
  if (!id) return failed("That task could not be found.");
  if (!aiTeamContext()) return failed(NOT_SET_UP);
  return opened(await runAgain(teamDeps(), actor.userId, id));
}

/** Answer an inbox item by picking one of its options. The task carries on, or stops, once the page has been sent. */
export async function answerAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:answer", { entity: "ai_requests", entityId: id, action: "update", detail: "answered an AI team inbox item" });
  const choice = Number(text(fd, "choice") || "x");
  if (!id) return failed("That item could not be found.");
  if (!Number.isInteger(choice)) return failed("Choose an answer.");
  const db = getDb();
  if (!(await answerRequest(db, new Date(), id, choice, actor.userId))) return failed("That could not be saved. Someone may already have answered it.");
  const [request] = await db.select({ taskId: aiRequests.taskId }).from(aiRequests).where(eq(aiRequests.id, id)).limit(1);
  if (request?.taskId) startSoon(request.taskId);
  revalidatePath("/admin/ai-team", "layout");
  redirect("/admin/ai-team/inbox?done=answered");
}

/** Mark something the system told you as read. */
export async function markReadAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:answer", { entity: "ai_requests", entityId: id, action: "update", detail: "marked an AI team inbox item as read" });
  if (!id) return failed("That item could not be found.");
  if (!(await markRead(getDb(), new Date(), id, actor.userId))) return failed("That could not be saved. Someone may already have dealt with it.");
  revalidatePath("/admin/ai-team", "layout");
  redirect("/admin/ai-team/inbox?done=read");
}
