"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { AiSchedule } from "@/db/schema";
import { addDuty, removeDuty, setDutyActive, type DutySaved } from "@/lib/ai-team/duties";
import type { AiTeamFormState } from "@/lib/ai-team/form-state";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { teamDeps } from "@/lib/ai-team/server";

/**
 * Regular duties: a task an AI employee is given again on a schedule.
 *
 * Setting, pausing and removing one is the founder's alone (`aiteam:manage`): each run spends
 * money with nobody there to give it. Each action is audited under the person's own name by the
 * access check. A duty's tasks are given in the name of the person who set it.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const failed = (message: string): AiTeamFormState => ({ status: "error", message });

function text(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}
function idOf(fd: FormData, name = "id"): string | undefined {
  const id = text(fd, name);
  return UUID.test(id) ? id : undefined;
}
/** A whole number a form gives, or NaN: the checks refuse that in words. */
const whole = (fd: FormData, name: string) => (/^\d{1,4}$/.test(text(fd, name)) ? Number(text(fd, name)) : Number.NaN);

/** Back to the AI employee's own page, at its regular duties. */
function back(saved: DutySaved, done: string): AiTeamFormState {
  if (!saved.ok) return failed(saved.message);
  revalidatePath("/admin/ai-team", "layout");
  redirect(`/admin/ai-team/employees/${saved.employeeId}?done=${done}#duties`);
}

/** Set a regular duty. Nothing runs now: the first run is the next time the schedule comes round. */
export async function addDutyAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const employeeId = idOf(fd, "employeeId");
  const actor = await requireAiTeam("aiteam:manage", { entity: "ai_duties", action: "create", detail: "set a regular duty for an AI employee" });
  if (!employeeId) return failed("That AI employee could not be found.");
  // Some browsers send a time with its seconds.
  const time = text(fd, "time").slice(0, 5);
  const schedule: AiSchedule = text(fd, "every") === "month" ? { every: "month", day: whole(fd, "day"), time } : { every: "week", weekday: whole(fd, "weekday"), time };
  const saved = await addDuty(teamDeps(), actor.userId, { employeeId, request: text(fd, "request"), schedule, budgetCents: Math.round(Number(text(fd, "budget") || "x") * 100) });
  return back(saved, "duty_added");
}

/** Pause a regular duty, or resume it. Resumed, it waits for the next time its schedule comes round. */
export async function setDutyActiveAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const active = text(fd, "active") === "1";
  await requireAiTeam("aiteam:manage", { entity: "ai_duties", entityId: id, action: "update", detail: active ? "resumed an AI employee's regular duty" : "paused an AI employee's regular duty" });
  if (!id) return failed("That regular duty could not be found.");
  return back(await setDutyActive(teamDeps(), id, active), active ? "duty_resumed" : "duty_paused");
}

/** Remove a regular duty. The tasks it gave stay as they are. */
export async function removeDutyAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  await requireAiTeam("aiteam:manage", { entity: "ai_duties", entityId: id, action: "delete", detail: "removed an AI employee's regular duty" });
  if (!id) return failed("That regular duty could not be found.");
  return back(await removeDuty(teamDeps(), id), "duty_removed");
}
