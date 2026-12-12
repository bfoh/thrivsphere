import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { meetingAttendance } from "@/db/schema";
import { listRecords, openTeamCalls, qualityWords } from "./records";
import { DEFAULT_SETTINGS } from "./rules";
import { meetWorld } from "./testing/setup";
import { openConnections, readUsage, saveSettings, sendUsageWarnings } from "./usage-store";

async function held() {
  const w = await meetWorld();
  const { service, id, as, patience, cara, clock, db } = w;
  await service.enter(id, as(patience));
  const { host } = await w.host();
  void host;
  await service.enter(id, as(cara));
  const caraRow = (await w.me(as(cara)))!;
  await service.admit(id, as(patience), caraRow);
  await service.report(id, as(patience), { sid: "PA_host01", joinMs: 600, packetLoss: 0.5, rttMs: 40, receivedMb: 300 });
  await service.report(id, as(cara), { sid: "PA_cara01", joinMs: 400, packetLoss: 0.1, rttMs: 50, receivedMb: 300 });
  clock.now = new Date(clock.now.getTime() + 50 * 60_000);
  await service.report(id, as(cara), { sid: "PA_cara01", left: true });
  return { ...w, db };
}

describe("meeting records", () => {
  it("shows who came and for how long, to the host and to managers only", async () => {
    const w = await held();
    const now = new Date(w.clock.now.getTime() + 60_000);
    const [r] = await listRecords(w.db, { userId: w.patience.userId, everyone: false, now });
    assert.equal(r.client?.name, "Cara");
    assert.deepEqual(r.people.map((p) => p.name).sort(), ["Cara", "Patience"]);
    assert.equal(r.people.find((p) => p.name === "Cara")!.minutes, 50);
    assert.equal(r.quality!.joinMs, 500);
    assert.equal(qualityWords(r.quality).label, "Good");
    assert.deepEqual(await listRecords(w.db, { userId: w.lucy.userId, everyone: false, now }), []);
    assert.equal((await listRecords(w.db, { userId: w.lucy.userId, everyone: true, now })).length, 1);
  });

  it("lists only your own team calls, until they are over", async () => {
    const w = await meetWorld();
    const { publicId } = await w.service.createTeamCall(w.lucy, { startsAt: w.clock.now, minutes: 30 });
    assert.deepEqual((await openTeamCalls(w.db, w.lucy.userId, w.clock.now)).map((c) => c.publicId), [publicId]);
    assert.deepEqual(await openTeamCalls(w.db, w.patience.userId, w.clock.now), []);
    assert.deepEqual(await openTeamCalls(w.db, w.lucy.userId, new Date(w.clock.now.getTime() + 31 * 60_000)), []);
  });

  it("describes a call's connection", () => {
    const q = { joinMs: 1, loss: 0, rttMs: 20, reconnects: 0 };
    assert.equal(qualityWords(null).label, "Not measured");
    assert.equal(qualityWords({ ...q, loss: 4 }).label, "Some problems");
    assert.equal(qualityWords({ ...q, rttMs: 900 }).label, "Poor");
  });
});

describe("the allowance", () => {
  it("counts the month from what was recorded", async () => {
    const w = await held();
    const { usage } = await readUsage(w.db, w.clock.now);
    assert.equal(Math.round(usage.minutes), 100);
    assert.equal(usage.gb, 0.6);
    assert.equal(usage.measuredShare, 1);
    assert.equal(await openConnections(w.db, w.clock.now), 1);
  });

  it("emails each warning once, and again if the email failed", async () => {
    const w = await held();
    await saveSettings(w.db, { ...DEFAULT_SETTINGS, includedMinutes: 125 }, w.patience.userId, w.clock.now);
    const sent: number[] = [];
    assert.equal(await sendUsageWarnings(w.db, w.clock.now, async () => false), null);
    const send = async ({ percent, of }: { percent: number; of: string }) => {
      assert.equal(of, "livekit");
      return sent.push(percent) > 0;
    };
    assert.equal(await sendUsageWarnings(w.db, w.clock.now, send), 75);
    assert.equal(await sendUsageWarnings(w.db, w.clock.now, send), null);
    assert.deepEqual(sent, [75]);
  });

  it("warns about the relay by itself", async () => {
    const w = await held();
    await w.db.update(meetingAttendance).set({ engine: "direct", route: "relay", receivedMb: 600 });
    await saveSettings(w.db, { ...DEFAULT_SETTINGS, relayIncludedGb: 1 }, w.patience.userId, w.clock.now);
    const sent: [string, number][] = [];
    const send = async ({ percent, of }: { percent: number; of: string }) => sent.push([of, percent]) > 0;
    await sendUsageWarnings(w.db, w.clock.now, send);
    await sendUsageWarnings(w.db, w.clock.now, send);
    assert.deepEqual(sent, [["relay", 95]]);
  });
});
