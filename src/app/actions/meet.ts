"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { recordAudit } from "@/lib/audit";
import { ForbiddenError, UnauthenticatedError } from "@/lib/authz";
import { requireCapability } from "@/lib/guard";
import type { MeetFormState } from "@/lib/meet/admin-state";
import { meetService, thrivMeetConfigured } from "@/lib/meet/server";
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
    const { publicId } = await meetService().createTeamCall(actor, { startsAt, minutes: Number(str(formData, "minutes")) });
    revalidatePath("/admin/meet");
    return { status: "ok", message: "Your call is ready.", path: `/meet/${publicId}` };
  } catch (err) {
    return refused(err);
  }
}

const whole = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const SETTINGS = z.object({
  earlyMinutes: whole(0, 60),
  graceMinutes: whole(0, 60),
  includedMinutes: whole(1, 10_000_000),
  includedGb: whole(1, 1_000_000),
  fallbackAt: whole(50, 100),
});

export async function saveMeetSettings(_prev: MeetFormState, formData: FormData): Promise<MeetFormState> {
  try {
    const actor = await requireCapability("meet:manage", { entity: "meeting_settings", action: "update", detail: "changed ThrivMeet settings" });
    const parsed = SETTINGS.safeParse(Object.fromEntries(Object.keys(SETTINGS.shape).map((k) => [k, str(formData, k) || "x"])));
    if (!parsed.success) return { status: "error", message: "Please use whole numbers within the limits shown." };
    const warnAt = [...new Set(str(formData, "warnAt").split(/[\s,%]+/).filter(Boolean).map(Number))].sort((a, b) => a - b);
    if (warnAt.length > 8 || warnAt.some((n) => !Number.isInteger(n) || n < 1 || n > 100)) return { status: "error", message: "Warnings are percentages from 1 to 100, such as 50, 75, 90, 95." };
    const enabled = formData.get("enabled") === "on";
    await saveSettings(getDb(), { ...parsed.data, warnAt, enabled }, actor.userId, new Date());
    await recordAudit({ actorId: actor.userId, action: "update", entity: "meeting_settings", detail: `ThrivMeet ${enabled ? "on" : "off"}, opens ${parsed.data.earlyMinutes} min early, ${parsed.data.graceMinutes} min grace` });
    revalidatePath("/admin/meet");
    return { status: "ok", message: "Saved." };
  } catch (err) {
    return refused(err);
  }
}
