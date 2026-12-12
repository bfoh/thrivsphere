"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { recordAudit } from "@/lib/audit";
import { ForbiddenError, UnauthenticatedError } from "@/lib/authz";
import { requireCapability } from "@/lib/guard";
import type { Check, MeetFormState } from "@/lib/meet/admin-state";
import { runChecks } from "@/lib/meet/checks";
import { meetService, thrivMeetConfigured } from "@/lib/meet/server";
import { turnConfig, type IceServer } from "@/lib/meet/turn";
import { saveSettings } from "@/lib/meet/usage-store";
import { zonedTimeToUtc } from "@/lib/time";

function refused(err: unknown): MeetFormState {
  if (err instanceof UnauthenticatedError) return { status: "error", message: "Your session has expired. Please sign in again." };
  if (err instanceof ForbiddenError) return { status: "error", message: err.message };
  console.error("[meet] settings", err instanceof Error ? err.name : "error");
  return { status: "error", message: "Something went wrong. Please try again." };
}

const str = (fd: FormData, name: string) => {
  const v = fd.get(name);
  return typeof v === "string" ? v.trim() : "";
};

/** A call between staff, now or at a time. */
export async function startTeamCall(_prev: MeetFormState, formData: FormData): Promise<MeetFormState> {
  try {
    const actor = await requireCapability("appointment:manage:any", { entity: "meetings", action: "create", detail: "set up a team call" });
    if (!thrivMeetConfigured()) return { status: "error", message: "ThrivMeet isn't set up yet." };
    const now = new Date();
    let startsAt = now;
    if (str(formData, "when") === "later") {
      const date = str(formData, "date");
      const time = str(formData, "time");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return { status: "error", message: "Choose a date and time." };
      startsAt = zonedTimeToUtc(date, time, "Europe/London");
      if (Number.isNaN(startsAt.getTime()) || startsAt < now) return { status: "error", message: "Choose a time that hasn't passed." };
      if (startsAt.getTime() > now.getTime() + 90 * 86_400_000) return { status: "error", message: "Choose a time in the next 90 days." };
    }
    const engine = str(formData, "engine");
    const { publicId } = await meetService().createTeamCall(actor, { startsAt, minutes: Number(str(formData, "minutes")), engine: engine === "livekit" || engine === "direct" ? engine : null });
    revalidatePath("/admin/meet");
    return { status: "ok", message: "Your call is ready.", path: `/meet/${publicId}` };
  } catch (err) {
    return refused(err);
  }
}

const whole = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const tick = z.enum(["on", "x"]).transform((v) => v === "on");
const SETTINGS = z.object({
  enabled: tick,
  earlyMinutes: whole(0, 60),
  graceMinutes: whole(0, 60),
  includedMinutes: whole(1, 10_000_000),
  includedGb: whole(1, 1_000_000),
  relayIncludedGb: whole(1, 1_000_000),
  fallbackAt: whole(50, 100),
  livekitEnabled: tick,
  directEnabled: tick,
  engineMode: z.enum(["livekit", "direct", "automatic"]),
  failover: tick,
  relayOnly: tick,
  defaultQuality: z.enum(["full", "low"]),
  maxPeople: whole(2, 100),
  guestsAllowed: tick,
  shareDefault: tick,
  chatDefault: tick,
});

export async function saveMeetSettings(_prev: MeetFormState, formData: FormData): Promise<MeetFormState> {
  try {
    const actor = await requireCapability("meet:manage", { entity: "meeting_settings", action: "update", detail: "changed ThrivMeet settings" });
    const parsed = SETTINGS.safeParse(Object.fromEntries(Object.keys(SETTINGS.shape).map((k) => [k, str(formData, k) || "x"])));
    if (!parsed.success) return { status: "error", message: "Please use whole numbers within the limits shown." };
    const next = parsed.data;
    const warnAt = [...new Set(str(formData, "warnAt").split(/[\s,%]+/).filter(Boolean).map(Number))].sort((a, b) => a - b);
    if (warnAt.length > 8 || warnAt.some((n) => !Number.isInteger(n) || n < 1 || n > 100)) return { status: "error", message: "Warnings are percentages from 1 to 100, such as 50, 75, 90, 95." };
    if (next.engineMode === "direct" && !next.directEnabled) return { status: "error", message: "Turn direct calls on before choosing them for every meeting." };
    if (next.engineMode === "livekit" && !next.livekitEnabled) return { status: "error", message: "Turn LiveKit on before choosing it for every meeting." };
    if (next.directEnabled && !turnConfig()) return { status: "error", message: "Direct calls need the two Cloudflare settings first. See docs/thrivmeet.md." };
    await saveSettings(getDb(), { ...next, warnAt }, actor.userId, new Date());
    await recordAudit({
      actorId: actor.userId,
      action: "update",
      entity: "meeting_settings",
      detail: `ThrivMeet ${next.enabled ? "on" : "off"}, opens ${next.earlyMinutes} min early, ${next.graceMinutes} min grace; engine ${next.engineMode}, direct ${next.directEnabled ? "on" : "off"}, LiveKit ${next.livekitEnabled ? "on" : "off"}, moving between them ${next.failover ? "on" : "off"}, relay only ${next.relayOnly ? "on" : "off"}`,
    });
    revalidatePath("/admin/meet");
    return { status: "ok", message: "Saved." };
  } catch (err) {
    return refused(err);
  }
}

/** Try out both video services. The relay pass it returns lasts two minutes, for the page to call itself with. */
export async function checkMeetings(): Promise<{ checks: Check[]; servers: IceServer[]; error?: string }> {
  try {
    const actor = await requireCapability("meet:manage", { entity: "meeting_settings", action: "view", detail: "tested the video services" });
    return await runChecks(actor.userId);
  } catch (err) {
    return { checks: [], servers: [], error: refused(err).message };
  }
}
