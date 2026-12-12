import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { meetingSignals, meetings } from "@/db/schema";
import type { Check } from "./admin-state";
import { chooseEngine, enginesReady, struggling, type Choice } from "./engines";
import { liveKitConfig, liveKitRooms } from "./livekit";
import { encryptSecret } from "@/lib/crypto";
import { newPublicId, newRoomName } from "./ids";
import { readSettings } from "./service";
import { cloudflareRelay, turnConfig, type IceServer } from "./turn";
import { readHealth } from "./usage-store";

/**
 * The tests an administrator can run from the Meetings page.
 *
 * Each does the real thing, with nobody in it: a room is made and closed, a
 * message is passed through the database and cleared away, and the relay is
 * asked for a two-minute pass, which the page then uses to call itself.
 */

/** Long enough for the page to finish its part, and useless soon after. */
const TEST_PASS_SECONDS = 120;

const WHY: Record<Choice["reason"], string> = {
  set: "because you chose it",
  two_people: "because sessions are between two people",
  group: "because more than two people may come",
  allowance: "because the other is close to its allowance",
  trouble: "because the other has had trouble in the last day",
  only_one: "because it is the only one that can",
};
const NAME = { livekit: "LiveKit", direct: "a direct call" } as const;

/** Runs one test, and turns whatever goes wrong into words without details of the service behind it. */
async function attempt(name: string, work: () => Promise<string>, help: string): Promise<Check> {
  const started = Date.now();
  try {
    return { name, ok: true, detail: await work(), ms: Date.now() - started };
  } catch (err) {
    const e = err as { status?: number; name?: string };
    const refused = e.status === 401 || e.status === 403 || /relay (401|403|404)/.test(err instanceof Error ? err.message : "");
    console.error("[meet] check failed:", name, e.name ?? "error");
    return { name, ok: false, detail: refused ? `The key was refused. ${help}` : `No answer, or not the expected one. ${help}`, ms: Date.now() - started };
  }
}

export async function runChecks(hostId: string): Promise<{ checks: Check[]; servers: IceServer[] }> {
  const db = getDb();
  const now = new Date();
  const checks: Check[] = [];
  let servers: IceServer[] = [];

  const livekit = liveKitConfig();
  if (!livekit) checks.push({ name: "LiveKit", ok: null, detail: "Not set up. It needs the three LiveKit settings in Vercel." });
  else {
    const rooms = liveKitRooms(livekit);
    const keys = await attempt("LiveKit keys", async () => {
      const { people } = await rooms.live();
      return `Accepted. ${people === 0 ? "Nobody is" : people === 1 ? "1 person is" : `${people} people are`} in a call.`;
    }, "Check the three LiveKit settings in Vercel.");
    checks.push(keys);
    if (keys.ok) {
      checks.push(await attempt("LiveKit room", async () => {
        const room = `check-${newRoomName()}`;
        await rooms.open(room, 2);
        await rooms.close(room);
        return "Made an empty room and closed it again.";
      }, "The key may not be allowed to make rooms."));
    }
  }

  checks.push(await attempt("Introducing two browsers", () => passedOn(hostId), "Direct calls can't start until this works. Check that the latest database change has been applied."));

  const turn = turnConfig();
  if (!turn) checks.push({ name: "Cloudflare relay pass", ok: null, detail: "Not set up. Direct calls need the two Cloudflare settings in Vercel." });
  else {
    checks.push(await attempt("Cloudflare relay pass", async () => {
      ({ servers } = await cloudflareRelay(turn).pass(TEST_PASS_SECONDS));
      return "Given a pass that lasts two minutes.";
    }, "Check the two Cloudflare settings in Vercel."));
  }

  checks.push(await attempt("Choosing between them", async () => {
    const settings = await readSettings(db);
    const ready = enginesReady(settings, { livekit: livekit !== null, direct: turn !== null });
    const health = await readHealth(db, now);
    const say = (kind: "session" | "team", people: number) => {
      const c = chooseEngine({ mode: settings.engineMode, ready, people, kind, health, fallbackAt: settings.fallbackAt });
      return c ? `${NAME[c.engine]}, ${WHY[c.reason]}` : "nothing: neither is on and set up";
    };
    const bad = (["livekit", "direct"] as const).filter((e) => struggling(health, e)).map((e) => (e === "livekit" ? "LiveKit" : "Direct calls"));
    return `A session starting now would use ${say("session", 2)}. A session with a guest would use ${say("session", 3)}.${bad.length ? ` ${bad.join(" and ")} had several failures in the last day.` : ""}`;
  }, "Try again in a moment."));

  return { checks, servers };
}

/** A message from one pretend person to the other through our own database, as a direct call's introductions go. */
async function passedOn(hostId: string): Promise<string> {
  const db = getDb();
  const at = new Date(Date.now() - 86_400_000);
  const [m] = await db
    .insert(meetings)
    .values({ publicId: newPublicId(), roomName: newRoomName(), hostId, startsAt: at, endsAt: at, endedAt: at, status: "expired", e2eeKeyEncrypted: encryptSecret("check") })
    .returning({ id: meetings.id });
  try {
    const [from, to] = [crypto.randomUUID(), crypto.randomUUID()];
    await db.insert(meetingSignals).values({ meetingId: m.id, fromConnection: from, toConnection: to, kind: "ice", bodyEncrypted: encryptSecret("check") });
    const got = await db.select({ id: meetingSignals.id }).from(meetingSignals).where(and(eq(meetingSignals.toConnection, to), eq(meetingSignals.fromConnection, from)));
    if (got.length !== 1) throw new Error("not passed on");
    return "A message went through our own server and was cleared away.";
  } finally {
    await db.delete(meetings).where(eq(meetings.id, m.id));
  }
}
