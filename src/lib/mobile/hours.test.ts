import "./testing/swap";
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { getBookableWithoutRoom } from "@/lib/queries/availability";
import { ask } from "./testing/call";
import { appWorld } from "./testing/world";

process.env.LIVEKIT_URL = "ws://localhost:7880";
process.env.LIVEKIT_API_KEY = "devkey";
process.env.LIVEKIT_API_SECRET = "a-test-secret-of-at-least-32-characters";

const PATH = "/api/mobile/v1/staff/availability";
let w: Awaited<ReturnType<typeof appWorld>>;
beforeEach(async () => {
  w = await appWorld();
});

const add = (dayOfWeek: number, startTime: string, endTime: string) =>
  ask(PATH, "hazel", { body: { what: "add", practitionerId: w.hazel.id, dayOfWeek, startTime, endTime } });
const saved = () => w.db.select().from(w.schema.availabilityRules).where(eq(w.schema.availabilityRules.practitionerId, w.hazel.id));

describe("adding weekly hours", () => {
  it("refuses hours that overlap ones already set, and says which", async () => {
    await add(1, "18:00", "21:00");
    const { body } = await add(1, "10:00", "23:00");
    assert.match(JSON.stringify(body), /Monday already has 18:00 to 21:00/);
    assert.equal((await saved()).length, 1);
  });
  it("takes hours that only touch, and the same hours on another day", async () => {
    await add(1, "18:00", "21:00");
    await add(1, "21:00", "22:00");
    await add(2, "18:00", "21:00");
    assert.equal((await saved()).length, 3);
  });
  it("says so while there is nowhere to meet, and stops once there is", async () => {
    assert.match(JSON.stringify((await add(1, "18:00", "21:00")).body), /no meeting room set yet/);
    assert.deepEqual((await getBookableWithoutRoom()).map((s) => s.id), [w.hazel.id]);
    await w.db.insert(w.schema.practitionerSettings).values({ userId: w.hazel.id, defaultProvider: "thrivmeet" });
    assert.doesNotMatch(JSON.stringify((await add(2, "18:00", "21:00")).body), /no meeting room/);
    assert.deepEqual(await getBookableWithoutRoom(), []);
  });
});
