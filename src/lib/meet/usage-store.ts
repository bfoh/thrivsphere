import { and, eq, gte, isNull, lt, or } from "drizzle-orm";
import { meetingAttendance, meetingSettings, meetingUsageAlerts } from "@/db/schema";
import { dueWarnings, summarise, usageMonth, type Usage } from "./usage";
import { readSettings, type Db } from "./service";
import type { Settings } from "./rules";

export async function readUsage(db: Db, now: Date): Promise<{ settings: Settings; usage: Usage }> {
  const month = usageMonth(now);
  const [settings, rows] = await Promise.all([
    readSettings(db),
    db
      .select({ meetingId: meetingAttendance.meetingId, joinedAt: meetingAttendance.joinedAt, leftAt: meetingAttendance.leftAt, receivedMb: meetingAttendance.receivedMb })
      .from(meetingAttendance)
      .where(and(gte(meetingAttendance.joinedAt, month.from), lt(meetingAttendance.joinedAt, month.to))),
  ]);
  return { settings, usage: summarise(rows, settings, now) };
}

export async function saveSettings(db: Db, s: Settings, by: string, now: Date): Promise<void> {
  const values = { ...s, updatedBy: by, updatedAt: now };
  await db.insert(meetingSettings).values({ id: 1, ...values }).onConflictDoUpdate({ target: meetingSettings.id, set: values });
}

/**
 * Email the owner as the allowance runs down: at each percentage, once a month.
 *
 * A warning is marked only once its email has gone, so a failed one is tried
 * again next hour.
 */
export async function sendUsageWarnings(db: Db, now: Date, send: (percent: number, usage: Usage, settings: Settings) => Promise<boolean>): Promise<number | null> {
  const { key } = usageMonth(now);
  const { settings, usage } = await readUsage(db, now);
  const sent = await db.select({ percent: meetingUsageAlerts.percent }).from(meetingUsageAlerts).where(eq(meetingUsageAlerts.month, key));
  const due = dueWarnings(usage.percent, settings.warnAt, sent.map((s) => s.percent));
  if (due.length === 0) return null;
  const top = due[due.length - 1];
  if (!(await send(top, usage, settings))) return null;
  await db.insert(meetingUsageAlerts).values(due.map((percent) => ({ month: key, percent, sentAt: now }))).onConflictDoNothing();
  return top;
}

/** Calls going on now that we know of, for when LiveKit can't be asked. */
export async function openConnections(db: Db, now: Date): Promise<number> {
  const rows = await db
    .select({ id: meetingAttendance.id })
    .from(meetingAttendance)
    .where(and(isNull(meetingAttendance.leftAt), or(gte(meetingAttendance.joinedAt, new Date(now.getTime() - 6 * 3_600_000)))));
  return rows.length;
}
