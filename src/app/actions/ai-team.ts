"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { stopDeps } from "@/lib/ai-team/server";
import { saveStopReason, startAgain, stopAll } from "@/lib/ai-team/stop";

/**
 * The AI team's stop switch, from the back office.
 *
 * Stopping is open to anyone who may use the AI team. Starting again is the founder's alone.
 * Each is audited under the person's own name by the access check.
 */

function text(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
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
