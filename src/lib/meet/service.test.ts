import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { TokenVerifier, TrackSource } from "livekit-server-sdk";
import { decryptSecret, encryptSecret } from "@/lib/crypto-core";
import { liveKitConfig, readWebhook } from "./livekit";
import { MeetError, MeetService, ensureMeeting } from "./service";
import { readUsage } from "./usage-store";
import { config, meetWorld, onLiveKit, signedWebhook } from "./testing/setup";

type W = Awaited<ReturnType<typeof meetWorld>>;
let w: W;
beforeEach(async () => {
  w = await meetWorld();
});

const refused = (status: number) => (err: unknown) => {
  assert.ok(err instanceof MeetError, String(err));
  assert.equal(err.status, status, err.message);
  return true;
};
const later = (hhmm: string) => (w.clock.now = new Date(`2026-12-14T${hhmm}:00Z`));

/** The client asks and the practitioner lets them in. */
async function bothIn() {
  await w.service.enter(w.id, w.as(w.patience));
  await w.service.enter(w.id, w.as(w.cara));
  const id = (await w.me(w.as(w.cara)))!;
  await w.service.admit(w.id, w.as(w.patience), id);
  return id;
}

describe("making the meeting", () => {
  it("makes one, however many times it is asked at once", async () => {
    const a = await w.book(w.lucy, w.dan);
    const made = await Promise.all(Array.from({ length: 8 }, () => ensureMeeting(w.db, a.id)));
    assert.equal(new Set(made.map((m) => m.publicId)).size, 1);
    assert.match(made[0].publicId, /^[A-Za-z0-9_-]{24}$/);
  });
  it("keeps names, times and secrets out of the address and the room name, and the key encrypted", async () => {
    const [m] = await w.db.select().from(w.schema.meetings).where(eq(w.schema.meetings.id, w.meetingId));
    assert.ok(!m.roomName.includes(m.publicId));
    assert.equal(Buffer.from(decryptSecret(m.e2eeKeyEncrypted)!, "base64").length, 32);
    assert.ok(!m.e2eeKeyEncrypted.includes(decryptSecret(m.e2eeKeyEncrypted)!));
  });
});

describe("getting in", () => {
  it("tells a stranger, another client and another practitioner the same as if it didn't exist", async () => {
    for (const actor of [null, w.dan, w.lucy]) {
      assert.equal((await w.service.snapshot(w.id, w.as(actor))).access, "none");
      await assert.rejects(w.service.enter(w.id, w.as(actor)), refused(404));
      await assert.rejects(w.service.credentials(w.id, w.as(actor)), refused(404));
      await assert.rejects(w.service.privatePanel(w.id, w.as(actor)), refused(404));
      await assert.rejects(w.service.end(w.id, w.as(actor)), refused(404));
    }
    await assert.rejects(w.service.enter("x".repeat(24), w.as(w.patience)), refused(404));
    await assert.rejects(w.service.enter("' or 1=1 --", w.as(w.patience)), refused(404));
  });

  it("gives nothing to someone waiting, even asking the server directly", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    const s = await w.service.enter(w.id, w.as(w.cara));
    assert.ok(s.access === "ok" && s.admission === "waiting");
    assert.equal(s.people, undefined);
    assert.equal(s.host, undefined);
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(403));
    await assert.rejects(w.service.backupRoom(w.id, w.as(w.cara)), refused(403));
    await assert.rejects(w.service.hand(w.id, w.as(w.cara), true), refused(403));
    const id = (await w.me(w.as(w.cara)))!;
    await assert.rejects(w.service.admit(w.id, w.as(w.cara), id), refused(403), "can't let themselves in");
  });

  it("gives a pass once admitted: one room, one minute, no power over it", async () => {
    const id = await bothIn();
    const c = onLiveKit(await w.service.credentials(w.id, w.as(w.cara)));
    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(c.token);
    const [m] = await w.db.select().from(w.schema.meetings).where(eq(w.schema.meetings.id, w.meetingId));
    assert.equal(claims.sub, id);
    assert.equal(claims.video?.room, m.roomName);
    assert.ok(claims.exp! - claims.nbf! <= 60);
    assert.deepEqual(
      [claims.video?.roomAdmin, claims.video?.roomCreate, claims.video?.roomList, claims.video?.roomRecord, claims.video?.canUpdateOwnMetadata].map(Boolean),
      [false, false, false, false, false]
    );
    assert.ok(!JSON.stringify(claims).includes("Cara"), "LiveKit is never told a name");
    assert.equal(c.e2eeKey, decryptSecret(m.e2eeKeyEncrypted));
  });

  it("survives refreshes, second tabs and double clicks as one request", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    await Promise.all(Array.from({ length: 5 }, () => w.service.enter(w.id, w.as(w.cara))));
    assert.equal((await w.host()).host.waiting.length, 1);
    const id = (await w.me(w.as(w.cara)))!;
    const asked = async () => (await w.db.select().from(w.schema.meetingParticipants).where(eq(w.schema.meetingParticipants.id, id)))[0].requests;
    assert.equal(await asked(), 1);
    await Promise.all([w.service.admit(w.id, w.as(w.patience), id), w.service.enter(w.id, w.as(w.cara))]);
    const back = await w.service.enter(w.id, w.as(w.cara));
    assert.ok(back.access === "ok" && back.admission === "admitted", "back in without asking again");
    await w.service.credentials(w.id, w.as(w.cara));
    assert.equal(await asked(), 0, "being let in clears the count");
  });

  it("won't let in someone who has already gone", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    await w.service.enter(w.id, w.as(w.cara));
    const id = (await w.me(w.as(w.cara)))!;
    later("13:52");
    assert.equal((await w.host()).host.waiting.length, 0);
    await assert.rejects(w.service.admit(w.id, w.as(w.patience), id), refused(409));
  });

  it("keeps to its hours", async () => {
    later("13:44");
    await assert.rejects(w.service.enter(w.id, w.as(w.cara)), refused(409));
    later("13:45");
    await bothIn();
    later("15:05");
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(409));
    await assert.rejects(w.service.credentials(w.id, w.as(w.patience)), refused(409));
  });

  it("shows the client their practitioner's name, and names to nobody else who is waiting", async () => {
    const s = await w.service.snapshot(w.id, w.as(w.cara));
    assert.ok(s.access === "ok" && s.withName === "Patience");
    const h = await w.service.snapshot(w.id, w.as(w.patience));
    assert.ok(h.access === "ok" && h.withName === "Cara");
  });

  it("keeps two meetings at the same time apart", async () => {
    const other = await w.book(w.lucy, w.dan);
    const { publicId } = await ensureMeeting(w.db, other.id);
    await bothIn();
    await w.service.enter(publicId, w.as(w.lucy));
    await w.service.enter(publicId, w.as(w.dan));
    const s = await w.service.snapshot(publicId, w.as(w.lucy));
    assert.ok(s.access === "ok" && s.host);
    const danRow = s.host.waiting[0].id;
    await assert.rejects(w.service.admit(w.id, w.as(w.patience), danRow), refused(404), "another meeting's person");
    await assert.rejects(w.service.admit(publicId, w.as(w.patience), danRow), refused(404), "even the founder, uninvited");
    await w.service.admit(publicId, w.as(w.lucy), danRow);
    const [a, b] = (await Promise.all([w.service.credentials(w.id, w.as(w.cara)), w.service.credentials(publicId, w.as(w.dan))])).map(onLiveKit);
    const v = new TokenVerifier(config.apiKey, config.apiSecret);
    assert.notEqual((await v.verify(a.token)).video?.room, (await v.verify(b.token)).video?.room);
    assert.notEqual(a.e2eeKey, b.e2eeKey);
  });
});

describe("when the appointment changes", () => {
  const set = (values: object) => w.db.update(w.schema.appointments).set(values).where(eq(w.schema.appointments.id, w.appointment.id));

  it("shuts at once when cancelled, and puts out anyone inside", async () => {
    await bothIn();
    await set({ status: "cancelled_by_client" });
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(409));
    await assert.rejects(w.service.credentials(w.id, w.as(w.patience)), refused(409));
    await w.service.appointmentChanged(w.appointment.id);
    assert.ok(w.rooms.log.includes("close"));
    const [m] = await w.db.select().from(w.schema.meetings).where(eq(w.schema.meetings.id, w.meetingId));
    assert.equal(m.status, "cancelled");
  });

  it("follows the appointment to another practitioner", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    const old = (await w.me(w.as(w.patience)))!;
    await set({ practitionerId: w.lucy.userId });
    await w.service.appointmentChanged(w.appointment.id);
    assert.ok(w.rooms.log.includes(`remove ${old}`));
    await assert.rejects(w.service.credentials(w.id, w.as(w.patience)), refused(403));
    await w.service.enter(w.id, w.as(w.lucy));
    await w.service.credentials(w.id, w.as(w.lucy));
  });

  it("shuts when the session moves to Zoom, and opens again if it moves back", async () => {
    await set({ provider: "zoom" });
    await w.service.appointmentChanged(w.appointment.id);
    await assert.rejects(w.service.enter(w.id, w.as(w.patience)), refused(409));
    await set({ provider: "thrivmeet" });
    await w.service.enter(w.id, w.as(w.patience));
  });
});

describe("guests", () => {
  const invite = async () => {
    await w.service.enter(w.id, w.as(w.patience));
    return w.service.invite(w.id, w.as(w.patience), "  Sign language\ninterpreter ");
  };

  it("lets one browser in with the link, through the waiting room", async () => {
    const { token } = await invite();
    const { guestSecret } = await w.service.claim(w.id, w.as(null), token);
    const guest = w.as(null, guestSecret);
    const s = await w.service.enter(w.id, guest);
    assert.ok(s.access === "ok" && s.role === "guest" && s.admission === "waiting" && s.withName === null);
    await assert.rejects(w.service.credentials(w.id, guest), refused(403));
    const h = await w.host();
    assert.equal(h.host.waiting[0].name, "Sign language interpreter");
    await w.service.admit(w.id, w.as(w.patience), h.host.waiting[0].id);
    await w.service.credentials(w.id, guest);
    await assert.rejects(w.service.claim(w.id, w.as(null), token), refused(410), "a second browser");
  });

  it("refuses expired, withdrawn, wrong and borrowed links", async () => {
    const { token } = await invite();
    const { id, token: withdrawn } = await w.service.invite(w.id, w.as(w.patience), "Someone");
    await w.service.uninvite(w.id, w.as(w.patience), id);
    await assert.rejects(w.service.claim(w.id, w.as(null), withdrawn), refused(404));
    await assert.rejects(w.service.claim(w.id, w.as(null), "nonsense"), refused(404));
    const other = await ensureMeeting(w.db, (await w.book(w.lucy, w.dan)).id);
    await assert.rejects(w.service.claim(other.publicId, w.as(null), token), refused(404), "another meeting");
    later("15:06");
    await assert.rejects(w.service.claim(w.id, w.as(null), token), refused(410));
    const rows = await w.db.select().from(w.schema.meetingInvitations);
    assert.ok(!JSON.stringify(rows).includes(token), "the secret itself is never stored");
  });

  it("puts a guest out when their invitation is withdrawn", async () => {
    const { id, token } = await invite();
    const { guestSecret } = await w.service.claim(w.id, w.as(null), token);
    const guest = w.as(null, guestSecret);
    await w.service.enter(w.id, guest);
    const row = (await w.host()).host.waiting[0].id;
    await w.service.admit(w.id, w.as(w.patience), row);
    await w.service.uninvite(w.id, w.as(w.patience), id);
    assert.ok(w.rooms.log.includes(`remove ${row}`));
    await assert.rejects(w.service.credentials(w.id, guest), refused(404));
  });

  it("lets only a signed-in colleague become co-host, and only so far", async () => {
    const client = await bothIn();
    await assert.rejects(w.service.cohost(w.id, w.as(w.patience), client, true), refused(403));
    const { token } = await w.service.invite(w.id, w.as(w.patience), "Lucy");
    await w.service.claim(w.id, w.as(w.lucy), token);
    await w.service.enter(w.id, w.as(w.lucy));
    const lucy = (await w.me(w.as(w.lucy)))!;
    await w.service.admit(w.id, w.as(w.patience), lucy);
    await assert.rejects(w.service.mute(w.id, w.as(w.lucy), client, "mic"), refused(403), "not yet a co-host");
    await w.service.cohost(w.id, w.as(w.patience), lucy, true);
    await w.service.mute(w.id, w.as(w.lucy), client, "mic");
    await assert.rejects(w.service.end(w.id, w.as(w.lucy)), refused(403));
    await assert.rejects(w.service.remove(w.id, w.as(w.lucy), (await w.me(w.as(w.patience)))!), refused(403));
    await assert.rejects(w.service.privatePanel(w.id, w.as(w.lucy)), refused(403), "notes stay the practitioner's");
    await w.service.remove(w.id, w.as(w.patience), lucy);
    await assert.rejects(w.service.mute(w.id, w.as(w.lucy), client, "mic"), refused(403), "no powers once removed");
  });
});

describe("host controls", () => {
  it("keeps a removed person out until a host admits them again", async () => {
    const id = await bothIn();
    await w.service.remove(w.id, w.as(w.patience), id);
    assert.ok(w.rooms.log.includes(`remove ${id}`));
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(403));
    const s = await w.service.enter(w.id, w.as(w.cara));
    assert.ok(s.access === "ok" && s.admission === "waiting");
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(403));
    await w.service.admit(w.id, w.as(w.patience), id);
    await w.service.credentials(w.id, w.as(w.cara));
  });

  it("keeps someone out even when LiveKit can't be reached to remove them", async () => {
    const id = await bothIn();
    w.rooms.down = true;
    await assert.rejects(w.service.remove(w.id, w.as(w.patience), id), refused(502), "the host is told");
    w.rooms.down = false;
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(403));
    await w.service.remove(w.id, w.as(w.patience), id);
    assert.ok(w.rooms.log.includes(`remove ${id}`), "and can try again");
  });

  it("stops someone asking for ever", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    for (let i = 0; i < 5; i++) {
      await w.service.enter(w.id, w.as(w.cara));
      await w.service.reject(w.id, w.as(w.patience), (await w.me(w.as(w.cara)))!);
    }
    await assert.rejects(w.service.enter(w.id, w.as(w.cara)), refused(403));
  });

  it("locks out newcomers but not someone whose connection dropped", async () => {
    await bothIn();
    const { token } = await w.service.invite(w.id, w.as(w.patience), "Someone");
    await w.service.lock(w.id, w.as(w.patience), true);
    await w.service.enter(w.id, w.as(w.cara));
    await w.service.credentials(w.id, w.as(w.cara));
    const { guestSecret } = await w.service.claim(w.id, w.as(null), token);
    await assert.rejects(w.service.enter(w.id, w.as(null, guestSecret)), refused(403));
  });

  it("turns sharing and chat off in the live room and in every pass after", async () => {
    const id = await bothIn();
    await w.service.permit(w.id, w.as(w.patience), { share: false, chat: false });
    assert.deepEqual(w.rooms.permissions.get(id), { share: false, chat: false });
    const v = new TokenVerifier(config.apiKey, config.apiSecret);
    const c = await v.verify(onLiveKit(await w.service.credentials(w.id, w.as(w.cara))).token);
    assert.equal(c.video?.canPublishData, false);
    assert.deepEqual(c.video?.canPublishSources, ["camera", "microphone"] as unknown as TrackSource[]);
    await w.service.permit(w.id, w.as(w.patience), { id, share: true });
    assert.deepEqual(w.rooms.permissions.get(id), { share: true, chat: false });
    const host = await v.verify(onLiveKit(await w.service.credentials(w.id, w.as(w.patience))).token);
    assert.equal(host.video?.canPublishData, true);
  });

  it("can mute, and can only ask someone to unmute", async () => {
    const id = await bothIn();
    await w.service.mute(w.id, w.as(w.patience), id, "mic");
    assert.ok(w.rooms.log.includes(`mute mic ${id}`));
    await w.service.askUnmute(w.id, w.as(w.patience), id, "mic");
    assert.match(w.rooms.attributes.get(id)!.ask, /^mic:\d+$/);
    assert.ok(!w.rooms.log.some((l) => /unmute/.test(l)), "nothing on the server can switch a microphone on");
  });

  it("ends for everyone, and reopens only by letting each person in again", async () => {
    await bothIn();
    await assert.rejects(w.service.end(w.id, w.as(w.cara)), refused(403));
    await w.service.end(w.id, w.as(w.patience));
    assert.ok(w.rooms.log.includes("close"));
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(409));
    await assert.rejects(w.service.enter(w.id, w.as(w.patience)), refused(409));
    await w.service.reopen(w.id, w.as(w.patience));
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(403));
    const s = await w.service.enter(w.id, w.as(w.cara));
    assert.ok(s.access === "ok" && s.admission === "waiting");
  });

  it("adds time, up to an hour", async () => {
    await bothIn();
    for (let i = 0; i < 4; i++) await w.service.extend(w.id, w.as(w.patience), 15);
    await assert.rejects(w.service.extend(w.id, w.as(w.patience), 5), refused(409));
    later("16:00");
    await w.service.credentials(w.id, w.as(w.cara));
  });

  it("tells an absent practitioner someone is waiting, once", async () => {
    await w.service.enter(w.id, w.as(w.cara));
    await w.service.enter(w.id, w.as(w.cara));
    assert.deepEqual(w.notices, [w.patience.userId]);
    assert.equal((await w.service.waitingFor(w.patience))[0].count, 1);
    assert.deepEqual(await w.service.waitingFor(w.lucy), []);
  });
});

describe("notes and check-in", () => {
  it("keeps notes to the practitioner, encrypted, never in the page's own data", async () => {
    await bothIn();
    const secret = "Talked about sleep";
    const { version } = await w.service.saveNotes(w.id, w.as(w.patience), { text: secret, version: 0 });
    for (const actor of [w.cara, w.lucy, w.dan]) await assert.rejects(w.service.privatePanel(w.id, w.as(actor)), MeetError);
    await assert.rejects(w.service.saveNotes(w.id, w.as(w.cara), { text: "x", version }), refused(403));
    const pages = await Promise.all([w.service.snapshot(w.id, w.as(w.cara)), w.service.snapshot(w.id, w.as(w.patience))]);
    assert.ok(!JSON.stringify(pages).includes(secret));
    assert.ok(!JSON.stringify(await w.db.select().from(w.schema.meetingNotes)).includes(secret));
    assert.ok(!JSON.stringify(w.audits).includes(secret));
    assert.equal((await w.service.privatePanel(w.id, w.as(w.patience))).notes, secret);
  });

  it("never lets an old window overwrite newer notes", async () => {
    const one = await w.service.saveNotes(w.id, w.as(w.patience), { text: "one", version: 0 });
    const two = await w.service.saveNotes(w.id, w.as(w.patience), { text: "two", version: one.version });
    await assert.rejects(w.service.saveNotes(w.id, w.as(w.patience), { text: "old", version: one.version }), refused(409));
    await assert.rejects(w.service.saveNotes(w.id, w.as(w.patience), { text: "old", version: 0 }), refused(409));
    assert.equal(two.version, 2);
  });

  it("files them on the client's record once, against the appointment, then empties the draft", async () => {
    const { version } = await w.service.saveNotes(w.id, w.as(w.patience), { text: "Agreed to try the workbook", version: 0 });
    const both = await Promise.allSettled([1, 2].map(() => w.service.fileNotes(w.id, w.as(w.patience), { version, agreedActions: "Workbook" })));
    assert.ok(both.some((r) => r.status === "fulfilled"));
    const notes = await w.db.select().from(w.schema.sessionNotes);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].appointmentId, w.appointment.id);
    assert.equal(notes[0].clientId, w.cara.clientId);
    const p = await w.service.privatePanel(w.id, w.as(w.patience));
    assert.deepEqual([p.notes, p.filed], ["", true]);
  });

  it("takes a check-in from the client alone, for the practitioner alone", async () => {
    await assert.rejects(w.service.checkin(w.id, w.as(w.patience), { privateSpace: "yes", text: "x" }), refused(403));
    await w.service.checkin(w.id, w.as(w.cara), { privateSpace: "partly", text: "My sister is home" });
    assert.ok(!JSON.stringify(await w.db.select().from(w.schema.meetingCheckins)).includes("sister"));
    assert.deepEqual((await w.service.privatePanel(w.id, w.as(w.patience))).checkin, { privateSpace: "partly", text: "My sister is home" });
  });
});

describe("LiveKit's messages", () => {
  const joined = (id: string, identity: string, sid = "PA_1", event = "participant_joined") => ({
    id, event, createdAt: w.clock.now, room: "", participant: { identity, sid, joinedAt: w.clock.now },
  });
  const room = async () => (await w.db.select().from(w.schema.meetings).where(eq(w.schema.meetings.id, w.meetingId)))[0];

  it("accepts only LiveKit's own signature over exactly that message", async () => {
    const good = await signedWebhook({ id: "EV_1", event: "room_started", room: { name: "r" } });
    assert.equal((await readWebhook(config, good.body, good.authorization)).event, "room_started");
    await assert.rejects(readWebhook(config, good.body.replace("room_started", "room_finished"), good.authorization));
    await assert.rejects(readWebhook(config, good.body, null));
    const forged = await signedWebhook({ id: "EV_1", event: "room_started" }, "another-secret-of-at-least-32-characters!");
    await assert.rejects(readWebhook(config, forged.body, forged.authorization));
  });

  it("records attendance once when a message is repeated or arrives out of order", async () => {
    const id = await bothIn();
    const { roomName } = await room();
    const join = { ...joined("EV_1", id), room: roomName };
    assert.equal(await w.service.webhook(join), "done");
    assert.equal(await w.service.webhook(join), "repeat");
    later("14:50");
    const start = new Date("2026-12-14T14:00:00Z");
    await w.service.webhook({ ...joined("EV_3", id, "PA_2", "participant_left"), room: roomName, participant: { identity: id, sid: "PA_2", joinedAt: start } });
    await w.service.webhook({ ...joined("EV_2", id, "PA_2"), room: roomName, createdAt: start, participant: { identity: id, sid: "PA_2", joinedAt: start } });
    const rows = await w.db.select().from(w.schema.meetingAttendance);
    assert.equal(rows.length, 2);
    const second = rows.find((r) => r.sid === "PA_2")!;
    assert.equal(second.leftAt!.getTime() - second.joinedAt.getTime(), 50 * 60_000);
    assert.equal((await room()).status, "in_progress");
  });

  it("puts out anyone who got in with a pass that no longer counts", async () => {
    const id = await bothIn();
    await w.service.remove(w.id, w.as(w.patience), id);
    w.rooms.log = [];
    await w.service.webhook({ ...joined("EV_9", id, "PA_9"), room: (await room()).roomName });
    assert.ok(w.rooms.log.includes(`remove ${id}`));
    const stranger = "11111111-1111-4111-8111-111111111111";
    await w.service.webhook({ ...joined("EV_10", stranger, "PA_10"), room: (await room()).roomName });
    assert.ok(w.rooms.log.includes(`remove ${stranger}`));
  });

  it("ignores rooms that aren't ours", async () => {
    assert.equal(await w.service.webhook({ ...joined("EV_1", "x"), room: "someone-elses" }), "ignored");
  });
});

describe("tidying up", () => {
  it("finishes meetings whose time has gone", async () => {
    await bothIn();
    await w.service.report(w.id, w.as(w.cara), { sid: "PA_1", joinMs: 900 });
    const quiet = await ensureMeeting(w.db, (await w.book(w.lucy, w.dan)).id);
    assert.equal((await w.service.sweep()).closed, 0);
    later("15:06");
    assert.equal((await w.service.sweep()).closed, 2);
    const rows = await w.db.select().from(w.schema.meetings);
    assert.deepEqual([rows.find((r) => r.id === w.meetingId)!.status, rows.find((r) => r.publicId === quiet.publicId)!.status], ["completed", "expired"]);
    assert.ok((await w.db.select().from(w.schema.meetingAttendance))[0].leftAt);
    assert.equal((await w.service.sweep()).closed, 0);
  });

  it("takes a connection report only from someone let in, and only about their own", async () => {
    await w.service.enter(w.id, w.as(w.cara));
    await w.service.report(w.id, w.as(w.cara), { sid: "PA_1", joinMs: 1 });
    assert.equal((await w.db.select().from(w.schema.meetingAttendance)).length, 0);
    await bothIn();
    await w.service.report(w.id, w.as(w.cara), { sid: "PA_1", joinMs: 900 });
    await w.service.report(w.id, w.as(w.patience), { sid: "PA_1", joinMs: 5 });
    const rows = await w.db.select().from(w.schema.meetingAttendance);
    assert.deepEqual(rows.map((r) => r.joinMs), [900]);
  });
});

describe("without LiveKit", () => {
  it("offers the practitioner's own room instead, to the right people at the right time", async () => {
    await w.db.update(w.schema.appointments).set({ meetingLinkEncrypted: encryptSecret("https://meet.google.com/abc") }).where(eq(w.schema.appointments.id, w.appointment.id));
    const off = new MeetService({ db: w.db, config: null, rooms: null, now: () => w.clock.now });
    const s = await off.snapshot(w.id, w.as(w.cara));
    assert.ok(s.access === "ok" && !s.available && s.backup === "https://meet.google.com/abc");
    await off.enter(w.id, w.as(w.patience));
    await assert.rejects(off.credentials(w.id, w.as(w.patience)), refused(503));
    later("13:00");
    const early = await off.snapshot(w.id, w.as(w.cara));
    assert.ok(early.access === "ok" && early.backup === null);
    const on = await w.service.snapshot(w.id, w.as(w.cara));
    assert.ok(on.access === "ok" && on.backup === null);
  });
  it("needs an encrypted address", () => {
    const env = { LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" };
    assert.equal(liveKitConfig({ ...env, LIVEKIT_URL: "ws://example.org" }), null);
    assert.equal(liveKitConfig({ ...env }), null);
    assert.ok(liveKitConfig({ ...env, LIVEKIT_URL: "wss://x.livekit.cloud/" }));
    assert.ok(liveKitConfig({ ...env, LIVEKIT_URL: "ws://localhost:7880" }));
  });
});

describe("a team call", () => {
  it("is open to the team through the waiting room, and to no client", async () => {
    const { publicId } = await w.service.createTeamCall(w.lucy, { startsAt: w.clock.now, minutes: 60 });
    await w.service.enter(publicId, w.as(w.lucy));
    await w.service.credentials(publicId, w.as(w.lucy));
    const s = await w.service.enter(publicId, w.as(w.patience));
    assert.ok(s.access === "ok" && s.role === "participant" && s.admission === "waiting" && s.kind === "team");
    assert.equal((await w.service.snapshot(publicId, w.as(w.cara))).access, "none");
    await assert.rejects(w.service.privatePanel(publicId, w.as(w.lucy)), refused(403));
    await assert.rejects(w.service.createTeamCall(w.cara, { startsAt: w.clock.now, minutes: 60 }), refused(403));
  });
});

describe("losing access part-way", () => {
  const removals = () => w.rooms.log.filter((l) => l.startsWith("remove"));
  const roomName = async () => (await w.db.select().from(w.schema.meetings).where(eq(w.schema.meetings.id, w.meetingId)))[0].roomName;
  const joined = async (identity: string, sid: string) =>
    w.service.webhook({ id: `joined-${sid}`, event: "participant_joined", createdAt: w.clock.now, room: await roomName(), participant: { identity, sid, joinedAt: w.clock.now } });
  async function lucyIn() {
    const host = w.as(w.patience);
    await w.service.enter(w.id, host);
    const { id: invitation, token } = await w.service.invite(w.id, host, "A colleague");
    const { guestSecret } = await w.service.claim(w.id, w.as(w.lucy), token);
    const caller = w.as(w.lucy, guestSecret);
    await w.service.enter(w.id, caller);
    const id = (await w.me(caller))!;
    await w.service.admit(w.id, host, id);
    await w.service.credentials(w.id, caller);
    return { invitation, guestSecret, caller, id };
  }

  it("puts a colleague out of a live call when their account is blocked, and keeps them out", async () => {
    const lucy = await lucyIn();
    await w.service.cohost(w.id, w.as(w.patience), lucy.id, true);
    await w.db.update(w.schema.users).set({ status: "suspended" }).where(eq(w.schema.users.id, w.lucy.userId));
    await joined(lucy.id, "PA_again");
    assert.deepEqual(removals(), [`remove ${lucy.id}`], "a pass LiveKit renewed itself doesn't get them back in");
    assert.ok(!(await w.host()).people!.some((p) => p.id === lucy.id));
    await w.service.accessEnded(w.lucy.userId);
    assert.equal(removals().length, 2);
    const blocked = w.as({ ...w.lucy, status: "suspended" }, lucy.guestSecret);
    await assert.rejects(w.service.credentials(w.id, blocked), refused(404));
    await assert.rejects(w.service.enter(w.id, blocked), refused(404), "nor as a guest with the link they used");
  });

  it("puts a colleague out when the invitation they used is withdrawn", async () => {
    const lucy = await lucyIn();
    w.rooms.down = true;
    await assert.rejects(w.service.uninvite(w.id, w.as(w.patience), lucy.invitation), refused(502), "the host hears that LiveKit didn't confirm");
    await assert.rejects(w.service.credentials(w.id, lucy.caller), refused(403));
    w.rooms.down = false;
    await w.service.uninvite(w.id, w.as(w.patience), lucy.invitation);
    assert.deepEqual(removals(), [`remove ${lucy.id}`], "trying again does reach LiveKit");
  });

  it("gives no pass to someone removed while it was being made", async () => {
    const id = await bothIn();
    const open = w.rooms.open.bind(w.rooms);
    w.rooms.open = async (room) => {
      await open(room);
      await w.service.remove(w.id, w.as(w.patience), id);
    };
    await assert.rejects(w.service.credentials(w.id, w.as(w.cara)), refused(403));
  });

  it("ends a former practitioner's access with the appointment itself, whatever else fails", async () => {
    await w.service.enter(w.id, w.as(w.patience));
    const id = (await w.me(w.as(w.patience)))!;
    await w.db.update(w.schema.appointments).set({ practitionerId: w.lucy.userId }).where(eq(w.schema.appointments.id, w.appointment.id));
    await assert.rejects(w.service.credentials(w.id, w.as(w.patience)), refused(403));
    await joined(id, "PA_former");
    assert.deepEqual(removals(), [`remove ${id}`]);
    // They may still ask, like any colleague, and then they wait.
    const s = await w.service.enter(w.id, w.as(w.patience));
    assert.ok(s.access === "ok" && s.role === "guest" && s.admission === "waiting");
  });

  it("closes a cancelled meeting's room again if LiveKit was away at the time", async () => {
    await bothIn();
    await w.service.credentials(w.id, w.as(w.cara));
    await w.db.update(w.schema.appointments).set({ status: "cancelled_by_service" }).where(eq(w.schema.appointments.id, w.appointment.id));
    w.rooms.down = true;
    await w.service.appointmentChanged(w.appointment.id);
    assert.equal(w.rooms.rooms.size, 1);
    w.rooms.down = false;
    await w.service.sweep();
    assert.equal(w.rooms.rooms.size, 0);
  });

  it("settles on what was saved when two switches are pressed together", async () => {
    const id = await bothIn();
    const allow = w.rooms.allow.bind(w.rooms);
    let first = true;
    w.rooms.allow = async (room, who, a) => {
      if (first) {
        first = false;
        await w.service.permit(w.id, w.as(w.patience), { chat: false });
      }
      await allow(room, who, a);
    };
    await w.service.permit(w.id, w.as(w.patience), { share: false });
    assert.deepEqual(w.rooms.permissions.get(id), { share: false, chat: false });
  });

  it("believes LiveKit, not a browser, about whose connection is whose", async () => {
    const client = await bothIn();
    const host = (await w.me(w.as(w.patience)))!;
    await w.service.report(w.id, w.as(w.cara), { sid: "PA_host", receivedMb: 50_000 });
    await joined(host, "PA_host");
    const rows = await w.db.select().from(w.schema.meetingAttendance);
    assert.deepEqual(rows.map((r) => r.participantId), [host]);
    assert.notEqual(rows[0].participantId, client);
    const { usage } = await readUsage(w.db, w.clock.now);
    assert.ok(usage.percent < 1, "one false report can't use up the month");
  });

  it("doesn't count giving up waiting as asking too often", async () => {
    for (let i = 0; i < 8; i++) {
      await w.service.enter(w.id, w.as(w.cara));
      await w.service.leave(w.id, w.as(w.cara));
    }
    const s = await w.service.enter(w.id, w.as(w.cara));
    assert.ok(s.access === "ok" && s.admission === "waiting");
  });
});
