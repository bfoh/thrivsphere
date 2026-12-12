import { and, count, eq, gte, isNull, lt, or } from "drizzle-orm";
import { meetingAttendance, meetingEngineChanges, meetingFailures, meetingSettings, meetingUsageAlerts } from "@/db/schema";
import type { Health } from "./engines";
import { directUse, dueWarnings, summarise, usageMonth, type DirectUse, type Usage } from "./usage";
import { readSettings, type Db } from "./service";
import type { Settings } from "./rules";

/** LiveKit's allowance and Cloudflare's, each from the calls it carried. */
export async function readUsage(db: Db, now: Date): Promise<{ settings: Settings; usage: Usage; direct: DirectUse }> {
  const month = usageMonth(now);
  const [settings, rows] = await Promise.all([
    readSettings(db),
    db
      .select({ meetingId: meetingAttendance.meetingId, joinedAt: meetingAttendance.joinedAt, leftAt: meetingAttendance.leftAt, receivedMb: meetingAttendance.receivedMb, engine: meetingAttendance.engine, route: meetingAttendance.route })
      .from(meetingAttendance)
      .where(and(gte(meetingAttendance.joinedAt, month.from), lt(meetingAttendance.joinedAt, month.to))),
  ]);
  return { settings, usage: summarise(rows.filter((r) => r.engine === "livekit"), settings, now), direct: directUse(rows.filter((r) => r.engine === "direct"), settings, now) };
}

/** How both engines did in the last day, and how much of each allowance has gone. */
export async function readHealth(db: Db, now: Date): Promise<Health> {
  const since = new Date(now.getTime() - 86_400_000);
  const [{ usage, direct }, worked, failed] = await Promise.all([
    readUsage(db, now),
    db.select({ engine: meetingAttendance.engine, n: count() }).from(meetingAttendance).where(gte(meetingAttendance.joinedAt, since)).groupBy(meetingAttendance.engine),
    db.select({ engine: meetingFailures.engine, n: count() }).from(meetingFailures).where(gte(meetingFailures.createdAt, since)).groupBy(meetingFailures.engine),
  ]);
  const by = (rows: { engine: "livekit" | "direct"; n: number }[]) => ({ livekit: 0, direct: 0, ...Object.fromEntries(rows.map((r) => [r.engine, r.n])) });
  return { livekitPercent: usage.percent, relayPercent: direct.percent, worked: by(worked), failed: by(failed) };
}

export type Quality = { calls: number; joinMs: number | null; firstAudioMs: number | null; firstVideoMs: number | null; rttMs: number | null; packetLoss: number | null; jitterMs: number | null; reconnects: number; freezes: number; failures: number };

/** This month's connections, put together so that no one person or meeting can be picked out. */
export async function readQuality(db: Db, now: Date): Promise<{ engines: Record<"livekit" | "direct", Quality>; browsers: { browser: string; failures: number }[]; moves: number }> {
  const { from } = usageMonth(now);
  const [rows, failures, moves] = await Promise.all([
    db.select().from(meetingAttendance).where(gte(meetingAttendance.joinedAt, from)),
    db.select().from(meetingFailures).where(gte(meetingFailures.createdAt, from)),
    db.select({ n: count() }).from(meetingEngineChanges).where(and(gte(meetingEngineChanges.createdAt, from), gte(meetingEngineChanges.version, 1))),
  ]);
  const middle = (list: (number | null)[]) => {
    const known = list.filter((n): n is number => n !== null).sort((a, b) => a - b);
    return known.length ? known[Math.floor(known.length / 2)] : null;
  };
  const of = (engine: "livekit" | "direct"): Quality => {
    const mine = rows.filter((r) => r.engine === engine);
    const sum = (k: "reconnects" | "freezes") => mine.reduce((n, r) => n + (r[k] ?? 0), 0);
    return {
      calls: mine.length, joinMs: middle(mine.map((r) => r.joinMs)), firstAudioMs: middle(mine.map((r) => r.firstAudioMs)), firstVideoMs: middle(mine.map((r) => r.firstVideoMs)),
      rttMs: middle(mine.map((r) => r.rttMs)), packetLoss: middle(mine.map((r) => r.packetLoss)), jitterMs: middle(mine.map((r) => r.jitterMs)),
      reconnects: sum("reconnects"), freezes: sum("freezes"), failures: failures.filter((f) => f.engine === engine).length,
    };
  };
  const browsers = new Map<string, number>();
  for (const f of failures) if (f.browser) browsers.set(f.browser, (browsers.get(f.browser) ?? 0) + 1);
  return { engines: { livekit: of("livekit"), direct: of("direct") }, browsers: [...browsers].map(([browser, n]) => ({ browser, failures: n })).sort((a, b) => b.failures - a.failures), moves: moves[0].n };
}

export async function saveSettings(db: Db, s: Settings, by: string, now: Date): Promise<void> {
  const values = { ...s, updatedBy: by, updatedAt: now };
  await db.insert(meetingSettings).values({ id: 1, ...values }).onConflictDoUpdate({ target: meetingSettings.id, set: values });
}

export type Warning = { percent: number; of: "livekit" | "relay"; usage: Usage; direct: DirectUse; settings: Settings };

/**
 * Email the owner as an allowance runs down: at each percentage, once a month,
 * for LiveKit's and for Cloudflare's relay.
 *
 * A warning is marked only once its email has gone, so a failed one is tried
 * again next hour.
 */
export async function sendUsageWarnings(db: Db, now: Date, send: (w: Warning) => Promise<boolean>): Promise<number | null> {
  const month = usageMonth(now).key;
  const { settings, usage, direct } = await readUsage(db, now);
  let warned: number | null = null;
  for (const [of, key, used] of [["livekit", month, usage.percent], ["relay", `${month} relay`, direct.percent]] as const) {
    const sent = await db.select({ percent: meetingUsageAlerts.percent }).from(meetingUsageAlerts).where(eq(meetingUsageAlerts.month, key));
    const due = dueWarnings(used, settings.warnAt, sent.map((s) => s.percent));
    if (due.length === 0) continue;
    const percent = due[due.length - 1];
    if (!(await send({ percent, of, usage, direct, settings }))) continue;
    await db.insert(meetingUsageAlerts).values(due.map((p) => ({ month: key, percent: p, sentAt: now }))).onConflictDoNothing();
    warned = Math.max(warned ?? 0, percent);
  }
  return warned;
}

/** Calls going on now that we know of, for when LiveKit can't be asked. */
export async function openConnections(db: Db, now: Date): Promise<number> {
  const rows = await db
    .select({ id: meetingAttendance.id })
    .from(meetingAttendance)
    .where(and(isNull(meetingAttendance.leftAt), or(gte(meetingAttendance.joinedAt, new Date(now.getTime() - 6 * 3_600_000)))));
  return rows.length;
}
