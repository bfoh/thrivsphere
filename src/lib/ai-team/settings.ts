import { eq } from "drizzle-orm";
import { aiSettings } from "@/db/schema";
import { DEFAULT_TEAM_CAP_CENTS } from "./config";
import type { Db } from "./context";

export type Settings = typeof aiSettings.$inferSelect;

const DEFAULTS: Settings = {
  id: 1,
  stoppedAt: null,
  stoppedBy: null,
  stopReason: null,
  teamMonthlyCapCents: DEFAULT_TEAM_CAP_CENTS,
  weeklyPostsCap: 3,
  remoteEnvironmentId: null,
  warnedMonth: null,
  warnedLevel: null,
  housekeptAt: null,
  updatedAt: new Date(0),
};

/** The team's one row of settings, or the defaults before anyone has changed anything. */
export async function readSettings(db: Db): Promise<Settings> {
  const [row] = await db.select().from(aiSettings).where(eq(aiSettings.id, 1)).limit(1);
  return row ?? DEFAULTS;
}

export async function saveSettings(db: Db, change: Partial<Omit<Settings, "id" | "updatedAt">>, now: Date): Promise<void> {
  await db
    .insert(aiSettings)
    .values({ id: 1, ...change, updatedAt: now })
    .onConflictDoUpdate({ target: aiSettings.id, set: { ...change, updatedAt: now } });
}
