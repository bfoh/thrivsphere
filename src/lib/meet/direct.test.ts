import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { MeetError } from "./service";
import { readHealth, readUsage } from "./usage-store";
import { meetWorld, onDirect, onLiveKit } from "./testing/setup";

type W = Awaited<ReturnType<typeof meetWorld>>;
let w: W;
beforeEach(async () => {
  w = await meetWorld({ directEnabled: true, engineMode: "direct", failover: true });
});
const refused = (status: number) => (err: unknown) => {
  assert.ok(err instanceof MeetError, String(err));
  assert.equal(err.status, status, err.message);
  return true;
};
const later = (hhmmss: string) => (w.clock.now = new Date(`2026-12-14T${hhmmss}Z`));
const meeting = async () => (await w.db.select().from(w.schema.meetings).where(eq(w.schema.meetings.id, w.meetingId)))[0];
const pass = async (who: W["patience"] | null, guest: string | null = null) => w.service.credentials(w.id, w.as(who, guest));
const ask = (who: W["patience"], connection: string, o: { after?: number; send?: Parameters<W["service"]["sync"]>[2]["send"] } = {}) => w.service.sync(w.id, w.as(who), { connection, after: o.after ?? 0, send: o.send ?? [] });

async function bothAdmitted() {
  await w.service.enter(w.id, w.as(w.patience));
  await w.service.enter(w.id, w.as(w.cara));
  const id = (await w.me(w.as(w.cara)))!;
  await w.service.admit(w.id, w.as(w.patience), id);
  return id;
}
async function bothIn() {
  const cara = await bothAdmitted();
  return { cara, host: onDirect(await pass(w.patience)), client: onDirect(await pass(w.cara)) };
}
const ok = (s: Awaited<ReturnType<typeof ask>>) => {
  if (s.state !== "ok") throw new Error(`state ${s.state}`);
  return s;
};

describe("a direct call", () => {
  it("gives two admitted people a place each, and never touches LiveKit", async () => {
    const { host, client, cara } = await bothIn();
    assert.equal(host.lead, true);
    assert.equal(client.lead, false);
    assert.notEqual(host.connection, client.connection);
    assert.equal(client.identity, cara);
    assert.deepEqual(w.rooms.log, [], "LiveKit could be switched off at the wall");
    assert.equal((await meeting()).engine, "direct");
    assert.ok(!JSON.stringify([host, client]).match(/Cara|Patience|key/i));
  });

  it("gives nothing to someone who is waiting: no pass, no relay, no messages", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    const host = onDirect(await pass(w.patience));
    await w.service.enter(w.id, w.as(w.cara));
    const before = w.relay.made.length;
    await assert.rejects(pass(w.cara), refused(403));
    await assert.rejects(ask(w.cara, host.connection), refused(403));
    await assert.rejects(w.service.renewIce(w.id, w.as(w.cara), host.connection), refused(403));
    await assert.rejects(ask(w.dan, host.connection), refused(404));
    assert.equal(w.relay.made.length, before);
    assert.equal(ok(await ask(w.patience, host.connection)).peer, null, "nor is the host told they are connected");
  });

  it("passes messages on once each, in order, and keeps none", async () => {
    const { host, client, cara } = await bothIn();
    const send = (n: number) => ({ to: client.connection, kind: "ice" as const, body: `{"candidate":"candidate:${n} 1 udp 1 203.0.113.9 ${n} typ relay raddr 10.1.2.3 rport 44"}` });
    assert.equal(ok(await ask(w.patience, host.connection, { send: [send(1), send(2)] })).peer?.id, cara);
    await ask(w.patience, host.connection, { send: [send(3)] });
    const raw = await w.db.select().from(w.schema.meetingSignals);
    assert.ok(raw.length === 3 && raw.every((r) => !r.bodyEncrypted.includes("203.0.113.9")), "encrypted while they wait");

    const got = ok(await ask(w.cara, client.connection));
    assert.deepEqual(got.signals.map((s) => /candidate:(\d)/.exec(s.body)![1]), ["1", "2", "3"]);
    assert.ok(got.signals.every((s) => s.from === host.connection && !s.body.includes("10.1.2.3")));
    assert.equal(ok(await ask(w.cara, client.connection)).signals.length, 3, "asked again because the answer was lost");
    assert.equal(ok(await ask(w.cara, client.connection, { after: got.signals[2].id })).signals.length, 0);
    assert.equal((await w.db.select().from(w.schema.meetingSignals)).length, 0);
  });

  it("drops a message meant for a connection that has been replaced", async () => {
    const { host, client } = await bothIn();
    const again = onDirect(await pass(w.cara));
    assert.notEqual(again.connection, client.connection);
    await ask(w.patience, host.connection, { send: [{ to: client.connection, kind: "offer", body: "{}" }] });
    assert.equal(ok(await ask(w.cara, again.connection)).signals.length, 0);
    assert.equal((await ask(w.cara, client.connection)).state, "elsewhere", "the old tab is told");
    assert.equal(ok(await ask(w.patience, host.connection)).peer?.connection, again.connection);
    assert.ok(w.relay.cancelled.includes("relay-2"), "and its relay pass is cancelled");
  });

  it("won't let one person speak as the other", async () => {
    const { host, client } = await bothIn();
    assert.equal((await ask(w.cara, host.connection)).state, "elsewhere");
    await assert.rejects(w.service.renewIce(w.id, w.as(w.cara), host.connection), refused(403));
    await w.service.report(w.id, w.as(w.cara), { sid: host.connection, joinMs: 1, left: true });
    assert.equal(ok(await ask(w.patience, host.connection)).peer?.connection, client.connection, "nor put them out by reporting for them");
    assert.equal((await w.db.select().from(w.schema.meetingAttendance)).length, 0);
  });

  it("hides both people's addresses unless the organisation allows otherwise", async () => {
    const { host } = await bothIn();
    assert.equal(host.relayOnly, true);
    assert.ok(host.ice.every((s) => s.urls.every((u) => u.startsWith("turn"))));
    await w.set({ relayOnly: false });
    const open = onDirect(await pass(w.patience));
    assert.equal(open.relayOnly, false);
    assert.ok(open.ice.some((s) => s.urls[0].startsWith("stun")));
  });

  it("removing someone cuts everything at once", async () => {
    const { host, client, cara } = await bothIn();
    await w.service.remove(w.id, w.as(w.patience), cara);
    await assert.rejects(ask(w.cara, client.connection), refused(403));
    await assert.rejects(pass(w.cara), refused(403));
    assert.equal(ok(await ask(w.patience, host.connection)).peer, null);
    assert.ok(w.relay.cancelled.includes("relay-2"));
  });

  it("mute and ask reach their page as requests; hands and settings as a change to look at", async () => {
    const { host, client, cara } = await bothIn();
    const before = ok(await ask(w.cara, client.connection)).changes;
    await w.service.mute(w.id, w.as(w.patience), cara, "mic");
    await w.service.askUnmute(w.id, w.as(w.patience), cara, "camera");
    const got = ok(await ask(w.cara, client.connection)).signals;
    assert.deepEqual(got.map((s) => [s.kind, s.from, s.body.split(":")[0]]), [["mute", null, "mic"], ["ask", null, "camera"]]);
    await w.service.permit(w.id, w.as(w.patience), { share: false });
    assert.ok(ok(await ask(w.cara, client.connection)).changes > before);
    await assert.rejects(w.service.mute(w.id, w.as(w.cara), host.identity, "mic"), refused(403));
  });

  it("ending it, cancelling it or losing the account all close it", async () => {
    const { host, client } = await bothIn();
    await w.service.end(w.id, w.as(w.patience));
    await assert.rejects(ask(w.cara, client.connection), refused(409));
    await assert.rejects(ask(w.patience, host.connection), refused(409));
    assert.equal((await w.db.select().from(w.schema.meetingPeers)).length, 0);
    assert.equal(w.relay.cancelled.length, 2);
  });

  it("lets a call already going on run over, but nobody new in", async () => {
    const { host } = await bothIn();
    later("15:10:00");
    assert.equal((await ask(w.patience, host.connection)).state, "ok");
    await assert.rejects(pass(w.patience), refused(409));
    await w.service.sweep();
    await assert.rejects(ask(w.patience, host.connection), refused(409));
  });

  it("records the whole of a call that runs over", async () => {
    const { client } = await bothIn();
    await w.service.report(w.id, w.as(w.cara), { sid: client.connection, joinMs: 900 });
    later("15:10:00");
    await w.service.report(w.id, w.as(w.cara), { sid: client.connection, receivedMb: 300 });
    later("15:40:00");
    await w.service.report(w.id, w.as(w.cara), { sid: client.connection, receivedMb: 400, left: true });
    const [a] = await w.db.select().from(w.schema.meetingAttendance);
    assert.equal(a.leftAt!.toISOString().slice(11, 16), "15:40");
  });

  it("cancels every relay pass someone holds, not just the last", async () => {
    const { client, cara } = await bothIn();
    for (let i = 0; i < 4; i++) await w.service.renewIce(w.id, w.as(w.cara), client.connection);
    assert.deepEqual(w.relay.cancelled, ["relay-2", "relay-3"], "no more than three at once");
    await w.service.remove(w.id, w.as(w.patience), cara);
    assert.deepEqual(w.relay.cancelled, ["relay-2", "relay-3", "relay-4", "relay-5", "relay-6"]);
  });

  it("frees a place when someone leaves, and records how long they stayed", async () => {
    const { host, client } = await bothIn();
    await w.service.report(w.id, w.as(w.cara), { sid: client.connection, joinMs: 900, route: "relay", browser: "safari phone" });
    later("13:58:00");
    await w.service.report(w.id, w.as(w.cara), { sid: client.connection, receivedMb: 80, left: true });
    assert.equal(ok(await ask(w.patience, host.connection)).peer, null);
    const [a] = await w.db.select().from(w.schema.meetingAttendance);
    assert.deepEqual([a.engine, a.route, a.browser, a.leftAt!.toISOString().slice(11, 16)], ["direct", "relay", "safari phone", "13:58"]);
    const { usage, direct } = await readUsage(w.db, w.clock.now);
    assert.equal(usage.minutes, 0, "none of it counts against LiveKit");
    assert.equal(direct.relayGb, 0.08);
  });

  it("notes when a silent browser was last heard from", async () => {
    const { client } = await bothIn();
    await w.service.report(w.id, w.as(w.cara), { sid: client.connection, joinMs: 900 });
    later("13:51:00");
    await ask(w.cara, client.connection);
    later("14:30:00");
    await w.service.sweep();
    const [a] = await w.db.select().from(w.schema.meetingAttendance);
    assert.equal(a.leftAt!.toISOString().slice(11, 16), "13:51");
  });
});

describe("two people only", () => {
  it("moves everyone to LiveKit when the host lets in a third", async () => {
    const { host, client } = await bothIn();
    const { token } = await w.service.invite(w.id, w.as(w.patience), "Sam");
    const { guestSecret } = await w.service.claim(w.id, w.as(null), token);
    await w.service.enter(w.id, w.as(null, guestSecret));
    await w.service.admit(w.id, w.as(w.patience), (await w.host()).host.waiting[0].id);
    const third = onLiveKit(await pass(null, guestSecret));
    assert.equal(third.version, 1);
    assert.equal((await ask(w.patience, host.connection)).state, "moved");
    assert.equal((await ask(w.cara, client.connection)).state, "moved");
    assert.equal(onLiveKit(await pass(w.cara)).version, 1);
  });
  it("won't let in a third when there is nowhere to put them", async () => {
    await bothIn();
    await w.set({ livekitEnabled: false });
    const { token } = await w.service.invite(w.id, w.as(w.patience), "Sam");
    const { guestSecret } = await w.service.claim(w.id, w.as(null), token);
    await w.service.enter(w.id, w.as(null, guestSecret));
    const id = (await w.host()).host.waiting[0].id;
    await assert.rejects(w.service.admit(w.id, w.as(w.patience), id), refused(409));
  });
  it("starts on LiveKit when more than two are expected", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    await w.service.invite(w.id, w.as(w.patience), "Sam");
    onLiveKit(await pass(w.patience));
  });
});

describe("one engine for everyone", () => {
  it("is chosen once, however many arrive together, and lasts when the setting changes", async () => {
    await bothAdmitted();
    await w.set({ engineMode: "automatic" });
    const passes = await Promise.all([pass(w.patience), pass(w.cara), pass(w.patience), pass(w.cara)]);
    assert.equal(new Set(passes.map((p) => p.engine)).size, 1);
    await w.set({ engineMode: "livekit" });
    assert.equal((await pass(w.cara)).engine, passes[0].engine);
  });
  it("ignores what is off, and keeps LiveKit unless told otherwise", async () => {
    await w.set({ directEnabled: false });
    await bothAdmitted();
    onLiveKit(await pass(w.patience));
  });
  it("is told to admitted people only", async () => {
    await bothAdmitted();
    await pass(w.patience);
    const s = await w.service.snapshot(w.id, w.as(w.cara));
    assert.ok(s.access === "ok" && s.engine?.name === "direct" && s.engine.canMove);
    await w.service.remove(w.id, w.as(w.patience), (await w.me(w.as(w.cara)))!);
    const out = await w.service.snapshot(w.id, w.as(w.cara));
    assert.ok(out.access === "ok" && out.engine === null);
  });
});

describe("moving to the other engine", () => {
  it("moves once when both press it, keeps everyone admitted, and can come back", async () => {
    await w.set({ engineMode: "livekit" });
    await bothAdmitted();
    onLiveKit(await pass(w.patience));
    w.rooms.down = true;
    await assert.rejects(pass(w.cara), refused(503));
    w.rooms.down = false;
    await Promise.all([w.service.switchEngine(w.id, w.as(w.patience), 0), w.service.switchEngine(w.id, w.as(w.cara), 0)]);
    assert.deepEqual([(await meeting()).engine, (await meeting()).engineVersion], ["direct", 1]);
    onDirect(await pass(w.cara));
    onDirect(await pass(w.patience));
    await assert.rejects(w.service.switchEngine(w.id, w.as(w.patience), 1), refused(409), "not straight back");
    later("13:52:00");
    await w.service.switchEngine(w.id, w.as(w.patience), 1);
    onLiveKit(await pass(w.patience));
  });
  it("works while LiveKit is away altogether", async () => {
    await w.set({ engineMode: "livekit" });
    await bothAdmitted();
    w.rooms.down = true;
    await assert.rejects(pass(w.patience), refused(503));
    await w.service.switchEngine(w.id, w.as(w.patience), 0);
    onDirect(await pass(w.patience));
    onDirect(await pass(w.cara));
  });
  it("is refused when it's off, to people outside, and to guests", async () => {
    await bothIn();
    await assert.rejects(w.service.switchEngine(w.id, w.as(w.dan), 0), refused(404));
    await w.set({ failover: false });
    await assert.rejects(w.service.switchEngine(w.id, w.as(w.cara), 0), refused(409));
    assert.equal((await meeting()).engine, "direct");
  });
  it("sends on anyone who turns up in the LiveKit room afterwards, and puts out only those removed", async () => {
    const { cara } = await bothIn();
    const turnsUp = async (id: string) => w.service.webhook({ id, event: "participant_joined", createdAt: w.clock.now, room: (await meeting()).roomName, participant: { identity: cara, sid: `PA_${id}`, joinedAt: w.clock.now } });
    await turnsUp("e1");
    assert.deepEqual(w.rooms.log, ["close"], "their page asks where to go, and isn't told a host took them out");
    assert.ok(!w.audits.some((a) => a.action === "permission_denied"));
    await w.service.remove(w.id, w.as(w.patience), cara);
    await turnsUp("e2");
    assert.ok(w.rooms.log.includes(`remove ${cara}`));
  });
  it("LiveKit closing its room doesn't end the record of the direct call", async () => {
    await w.set({ engineMode: "livekit" });
    const cara = await bothAdmitted();
    onLiveKit(await pass(w.cara));
    const room = (await meeting()).roomName;
    await w.service.webhook({ id: "j", event: "participant_joined", createdAt: w.clock.now, room, participant: { identity: cara, sid: "PA_1", joinedAt: w.clock.now } });
    await w.service.switchEngine(w.id, w.as(w.patience), 0);
    const client = onDirect(await pass(w.cara));
    await w.service.report(w.id, w.as(w.cara), { sid: client.connection, joinMs: 900 });
    later("13:50:03");
    await w.service.webhook({ id: "f", event: "room_finished", createdAt: w.clock.now, room });
    const rows = await w.db.select().from(w.schema.meetingAttendance);
    assert.deepEqual(rows.map((r) => [r.engine, !!r.leftAt]).sort(), [["direct", false], ["livekit", true]]);
  });
  it("offers a move only when it could be made", async () => {
    await w.set({ engineMode: "livekit" });
    await bothAdmitted();
    onLiveKit(await pass(w.patience));
    const canMove = async () => {
      const s = await w.service.snapshot(w.id, w.as(w.patience));
      return s.access === "ok" && s.engine!.canMove;
    };
    assert.equal(await canMove(), true);
    await w.service.invite(w.id, w.as(w.patience), "Sam");
    assert.equal(await canMove(), false, "a direct call can't take three");
    await assert.rejects(w.service.switchEngine(w.id, w.as(w.patience), 0), refused(409));
  });
  it("still opens the door after one is switched off, if the other can carry it", async () => {
    await w.set({ failover: false });
    await bothIn();
    await w.set({ directEnabled: false, engineMode: "livekit" });
    const open = async () => {
      const s = await w.service.snapshot(w.id, w.as(w.cara));
      return s.access === "ok" && s.available;
    };
    assert.equal(await open(), true);
    onLiveKit(await pass(w.cara));
    await w.set({ directEnabled: true, livekitEnabled: false });
    assert.equal(await open(), true);
    await w.service.invite(w.id, w.as(w.patience), "Sam");
    assert.equal(await open(), false, "three, and only direct calls left");
    await assert.rejects(pass(w.cara), refused(503));
  });
  it("carries on with the other when an administrator switches one off", async () => {
    await bothIn();
    await w.set({ directEnabled: false, engineMode: "livekit" });
    onLiveKit(await pass(w.patience));
    onLiveKit(await pass(w.cara));
  });
});

describe("how the engines are doing", () => {
  it("counts failures without saying whose", async () => {
    await bothIn();
    for (let i = 0; i < 15; i++) await w.service.trouble(w.id, w.as(w.cara), { stage: "join", browser: "chrome phone" });
    const h = await readHealth(w.db, w.clock.now);
    assert.deepEqual(h.failed, { livekit: 0, direct: 10 }, "one meeting can't drown out the rest");
    const [f] = await w.db.select().from(w.schema.meetingFailures);
    assert.deepEqual(Object.keys(f).sort(), ["browser", "createdAt", "engine", "id", "meetingId", "stage"]);
  });
});
