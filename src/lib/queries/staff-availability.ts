import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { practitionerSettings, users } from "@/db/schema";
import { can } from "@/lib/authz";
import { ukDate } from "@/lib/dashboard";
import { requireCapability } from "@/lib/guard";
import { getActiveStaff, getAvailability, getBookableSlots } from "@/lib/queries/availability";

/**
 * One practitioner's hours, for /admin/availability and the phone app.
 *
 * The owner and admins see everyone's calendar; a practitioner their own,
 * whoever they ask for. The access is checked and logged here.
 */
export async function getStaffAvailability(requested: string | undefined, now: Date) {
  const actor = await requireCapability("availability:manage", { entity: "availability_rules", action: "view", detail: "viewed availability" });
  const manageAny = can(actor, "availability:manage:any");
  const staff = manageAny ? await getActiveStaff() : [];
  const subject = staff.find((s) => s.id === requested) ?? null;
  const ownerId = subject?.id ?? actor.userId;
  const forOther = ownerId !== actor.userId ? ownerId : undefined;
  if (forOther) {
    await requireCapability("availability:manage:any", { entity: "availability_rules", action: "view", detail: `viewed availability (for ${forOther})` });
  }

  const [{ rules, exceptions }, slots, [settings], [owner]] = await Promise.all([
    getAvailability(ownerId),
    getBookableSlots({ practitionerId: ownerId, days: 14 }),
    getDb().select().from(practitionerSettings).where(eq(practitionerSettings.userId, ownerId)).limit(1),
    getDb().select({ displayName: users.displayName }).from(users).where(eq(users.id, ownerId)).limit(1),
  ]);
  // Past dates no longer affect anything, so only today onwards is listed.
  const today = ukDate(now);
  const current = exceptions.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));

  // The next 14 days' slots, one row per day.
  const slotDays: { date: string; times: Date[] }[] = [];
  for (const slot of slots) {
    const date = ukDate(slot.startsAt);
    const last = slotDays.at(-1);
    if (last?.date === date) last.times.push(slot.startsAt);
    else slotDays.push({ date, times: [slot.startsAt] });
  }

  return {
    actor,
    staff,
    ownerId,
    forOther,
    whose: subject && forOther ? `${subject.name}'s` : "Your",
    /** Clients choose by name; without one they are only offered "First available". */
    named: !!owner?.displayName,
    rules,
    extraHours: current.filter((e) => !e.blocked),
    blocked: current.filter((e) => e.blocked),
    slotCount: slots.length,
    slotDays,
    room: { provider: settings?.defaultProvider ?? "external_link", meetingLinkEncrypted: settings?.defaultMeetingLinkEncrypted ?? null },
  };
}
