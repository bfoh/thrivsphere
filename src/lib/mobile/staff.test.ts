import "./testing/swap";
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { ask } from "./testing/call";
import { appWorld, stock, type World } from "./testing/world";

const V1 = "/api/mobile/v1/staff";
const NOBODY = "00000000-0000-4000-8000-000000000000";
let w: World;
let enquiry: string;
beforeEach(async () => {
  w = await appWorld();
  await stock(w);
  const [e] = await w.db.insert(w.schema.enquiries).values({ reference: "TS-AAAAAA", category: "callback", name: "Made up", email: "made.up@elsewhere.test", phone: "07700 900123", confirmedAdult: true }).returning();
  enquiry = e.id;
});

const post = async (path: string, body: object, who = "hazel") => (await ask(V1 + path, who, { body })).body;
const get = async (path: string, who = "hazel") => (await ask(V1 + path, who)).body;
const appt = async (id: string) => (await w.db.select().from(w.schema.appointments).where(eq(w.schema.appointments.id, id)))[0];
const boss = async (name = "rowan") => void (await w.db.update(w.schema.users).set({ role: "admin" }).where(eq(w.schema.users.authId, `auth-${name}`)));

describe("the staff routes", () => {
  it("are closed to clients, to closed accounts and to anyone without a pass", async () => {
    const a = await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60);
    const own = `/messages/${w.cara.id}`;
    const GETS = ["/today", "/appointments", `/appointments/${a.id}`, "/availability", "/enquiries", `/enquiries/${enquiry}`, "/messages", own, "/clients"];
    for (const path of [...GETS, `/clients/${w.dan.id}`]) {
      assert.equal((await ask(V1 + path, null)).status, 401, path);
      assert.equal((await ask(V1 + path, "hazel", { headers: { origin: "https://elsewhere.test" } })).status, 401, path);
      assert.equal((await ask(V1 + path, "sol")).body.code, "no_access", path);
      assert.equal((await ask(V1 + path, "cara")).status, 403, path);
      assert.equal((await ask(V1 + path, "hazel")).status, 200, path);
    }
    for (const [path, body] of [
      [`/appointments/${a.id}`, { what: "status", status: "completed" }],
      [`/appointments/${a.id}`, { what: "reassign", practitionerId: w.rowan.id }],
      ["/availability", { what: "add", dayOfWeek: 1, startTime: "18:00", endTime: "20:00" }],
      [`/enquiries/${enquiry}`, { what: "status", status: "closed" }],
    ] as const) {
      assert.equal((await post(path, body, "cara")).status, "error", path);
      assert.equal((await ask(V1 + path, "sol", { body })).body.code, "no_access", path);
    }
    for (const [path, body] of [[own, { body: "Hello" }], ["/clients", { search: "dan" }]] as const) assert.equal((await ask(V1 + path, "cara", { body })).status, 403, path);
    assert.equal((await appt(a.id)).status, "scheduled");
  });
  it("say so plainly when something isn't there, or isn't one of the choices", async () => {
    for (const path of ["/appointments", "/enquiries", "/messages", "/clients"]) for (const id of [NOBODY, "nonsense"]) assert.equal((await ask(`${V1}${path}/${id}`, "hazel")).status, 404, path);
    assert.equal((await ask(`${V1}/messages/${NOBODY}`, "hazel", { body: { body: "Hello" } })).status, 404);
    for (const what of ["toString", "", 3, undefined]) assert.equal((await ask(`${V1}/enquiries/${enquiry}`, "hazel", { body: { what } })).status, 400);
  });
});

describe("appointments, for staff", () => {
  it("shows the team's or only one person's, and never the ones still being paid for", async () => {
    await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60);
    await w.book(w.rowan.id, w.dan.id, 8 * 24 * 60);
    const unpaid = await w.book(w.rowan.id, w.cara.id, 9 * 24 * 60, { status: "pending_payment" });
    const count = (d: { days: { items: unknown[] }[] }) => d.days.flatMap((x) => x.items).length;
    assert.equal(count(await get("/appointments")), 2);
    assert.equal(count(await get("/appointments?mine=1")), 1);
    assert.equal((await ask(`${V1}/appointments/${unpaid.id}`, "hazel")).status, 404);
  });
  it("marks a finished session once, and gives a cancelled one back", async () => {
    const past = await w.book(w.hazel.id, w.cara.id, -120);
    assert.equal((await get("/appointments")).toMark.length, 1);
    assert.equal((await post(`/appointments/${past.id}`, { what: "status", status: "no_show" })).status, "ok");
    assert.equal((await post(`/appointments/${past.id}`, { what: "status", status: "completed" })).status, "error");
    assert.equal((await get(`/appointments/${past.id}`)).counted, true);
    assert.equal((await post(`/appointments/${past.id}`, { what: "uncount" })).status, "ok");
    assert.equal((await appt(past.id)).chargedToPackage, false);

    const [pack] = await w.db.select().from(w.schema.packages).where(eq(w.schema.packages.clientId, w.cara.id));
    const next = await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60, { packageId: pack.id });
    assert.equal((await post(`/appointments/${next.id}`, { what: "status", status: "cancelled_by_service" })).status, "ok");
    const [after] = await w.db.select().from(w.schema.packages).where(eq(w.schema.packages.id, pack.id));
    assert.equal(after.sessionsUsed, pack.sessionsUsed - 1);
  });
  it("moves a session to a colleague, unless they are busy then", async () => {
    const a = await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60);
    const b = await w.book(w.hazel.id, w.cara.id, 8 * 24 * 60);
    await w.book(w.rowan.id, w.dan.id, 8 * 24 * 60);
    assert.equal((await post(`/appointments/${a.id}`, { what: "reassign", practitionerId: w.rowan.id })).status, "ok");
    assert.equal((await appt(a.id)).practitionerId, w.rowan.id);
    assert.match((await post(`/appointments/${b.id}`, { what: "reassign", practitionerId: w.rowan.id })).message, /already has a session/);
  });
  it("sets where it is held, and never sends the link back", async () => {
    const a = await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60, { provider: "external_link" });
    assert.equal((await get(`/appointments/${a.id}`)).room.words, null);
    assert.equal((await post(`/appointments/${a.id}`, { what: "room", provider: "zoom", meetingLink: "https://zoom.us/j/98765" })).status, "ok");
    const one = await get(`/appointments/${a.id}`);
    assert.equal(one.room.words, "Zoom");
    assert.equal(one.room.saved, true);
    assert.ok(!JSON.stringify(one).includes("98765"));
  });
});

describe("availability, for staff", () => {
  it("adds and removes hours, extra hours and time off", async () => {
    const day = async () => (await get("/availability")).week.find((d: { day: number }) => d.day === 1).hours as { id: string; words: string }[];
    assert.equal((await post("/availability", { what: "add", dayOfWeek: 1, startTime: "18:00", endTime: "20:00" })).status, "ok");
    assert.deepEqual((await day()).map((h) => h.words), ["09:00 to 17:00", "18:00 to 20:00"]);
    assert.equal((await post("/availability", { what: "remove", ruleId: (await day())[1].id })).status, "ok");
    assert.equal((await day()).length, 1);

    const date = `${w.now.getFullYear() + 1}-02-03`;
    assert.equal((await post("/availability", { what: "open", date, startTime: "19:00", endTime: "20:00" })).status, "ok");
    assert.equal((await post("/availability", { what: "block", date, reason: "Training" })).status, "ok");
    const a = await get("/availability");
    assert.equal(a.extra.length, 1);
    assert.match(a.blocked[0].when, /all day$/);
    assert.equal((await post("/availability", { what: "clear", exceptionId: a.blocked[0].id })).status, "ok");
    assert.equal((await get("/availability")).blocked.length, 0);
  });
  it("refuses days and times that don't exist", async () => {
    for (const date of ["2027-02-30", "2027-13-01", "soon", ""]) assert.equal((await post("/availability", { what: "block", date })).status, "error", date);
    for (const [startTime, endTime] of [["9", "10"], ["18:00", "25:00"], ["18:00", "17:00"]]) {
      assert.equal((await post("/availability", { what: "add", dayOfWeek: 1, startTime, endTime })).status, "error");
      assert.equal((await post("/availability", { what: "open", date: "2027-02-03", startTime, endTime })).status, "error");
    }
  });
  it("keeps a practitioner to their own, and lets an admin see and change a colleague's", async () => {
    const add = { what: "add", dayOfWeek: 1, startTime: "18:00", endTime: "20:00", practitionerId: w.rowan.id };
    assert.equal((await post("/availability", add)).status, "error");
    const own = await get(`/availability?who=${w.rowan.id}`);
    assert.equal(own.who, w.hazel.id);
    assert.deepEqual(own.staff, []);
    await boss("hazel");
    assert.equal((await post("/availability", add)).status, "ok");
    assert.equal((await get(`/availability?who=${w.rowan.id}`)).whose, "Rowan Example's");
  });
});

describe("enquiries, for staff", () => {
  it("are worked through as on the website, with everything in the history", async () => {
    const path = `/enquiries/${enquiry}`;
    assert.equal((await get("/enquiries")).enquiries.length, 1);
    assert.equal((await post(path, { what: "assign", assignedTo: w.hazel.id })).status, "ok");
    assert.equal((await post(path, { what: "contact", channel: "phone", outcome: "Spoke" })).status, "ok");
    assert.equal((await post(path, { what: "note", note: "Ring after six" })).status, "ok");
    const one = await get(path);
    assert.equal(one.status, "in_progress");
    assert.deepEqual(one.history.map((h: { kind: string }) => h.kind), ["Assignment", "Contact", "Note"]);
    assert.equal(one.practitioners.length, 2);
    assert.equal((await post(path, { what: "status", status: "closed" })).status, "ok");
    assert.equal((await get("/enquiries")).enquiries.length, 0);
    assert.equal((await get("/enquiries?show=all")).enquiries.length, 1);
  });
});

describe("messages, for staff", () => {
  const list = async (who = "hazel") => Object.fromEntries((await get("/messages", who)).conversations.map((c: { name: string; waiting: boolean }) => [c.name, c.waiting]));
  it("shows who is waiting for an answer, and nothing of what they said", async () => {
    assert.deepEqual(await list(), { Dan: true, Cara: false });
    assert.equal((await get("/today")).waiting.messages, 1);
    assert.ok(!JSON.stringify(await get("/messages")).includes("private words"));
  });
  it("is no longer waiting once it is opened in the app, or answered anywhere", async () => {
    await w.db.insert(w.schema.secureMessages).values({ clientId: w.cara.id, senderId: w.cara.user.id, body: "It went well", sentAt: new Date(Date.now() + 1000) });
    assert.deepEqual(await list(), { Dan: true, Cara: true });
    // Fetched behind the lock is not read. Nor is one that came after what was on screen.
    const seen = (await get(`/messages/${w.dan.id}`)).messages.at(-1).id;
    assert.deepEqual(await list(), { Dan: true, Cara: true });
    await w.db.insert(w.schema.secureMessages).values({ clientId: w.dan.id, senderId: w.dan.user.id, body: "And another", sentAt: new Date(Date.now() + 1000) });
    await post(`/messages/${w.dan.id}/read`, { upTo: seen });
    assert.deepEqual(await list(), { Dan: true, Cara: true });
    // A message from someone else's conversation settles nothing here.
    await post(`/messages/${w.cara.id}/read`, { upTo: seen });
    assert.deepEqual(await list(), { Dan: true, Cara: true });
    await post(`/messages/${w.dan.id}/read`, { upTo: (await get(`/messages/${w.dan.id}`)).messages.at(-1).id });
    assert.deepEqual(await list(), { Cara: true, Dan: false });
    await w.db.insert(w.schema.secureMessages).values({ clientId: w.cara.id, senderId: w.rowan.id, body: "Good", sentAt: new Date(Date.now() + 2000) });
    assert.deepEqual(await list(), { Cara: false, Dan: false });
  });
  it("says which colleague wrote what, and leaves their words unread for the client", async () => {
    assert.equal((await post(`/messages/${w.cara.id}`, { body: "From Rowan" }, "rowan")).status, "ok");
    const { messages } = await get(`/messages/${w.cara.id}`, "rowan");
    assert.deepEqual(messages.map((m: { fromMe: boolean; colleague: string | null }) => [m.fromMe, m.colleague]), [[false, "Hazel Example"], [true, null]]);
    const unread = await w.db.select().from(w.schema.secureMessages).where(eq(w.schema.secureMessages.clientId, w.cara.id));
    assert.ok(unread.every((m) => !m.readAt));
    // The client is not told who else is on the team.
    assert.ok(!JSON.stringify(await ask("/api/mobile/v1/messages", "cara")).includes("Example"));
  });
  it("logs each conversation opened against that client", async () => {
    await get(`/messages/${w.dan.id}`);
    const rows = await w.db.select().from(w.schema.auditLog).where(and(eq(w.schema.auditLog.subjectClientId, w.dan.id), eq(w.schema.auditLog.actorId, w.hazel.id)));
    assert.ok(rows.some((r) => r.entity === "secure_messages"));
  });
});

describe("client summaries, for staff", () => {
  const flag = async () => {
    await w.db.insert(w.schema.riskFlags).values({ clientId: w.cara.id, summary: "Words from the safeguarding record", raisedBy: w.hazel.id } as typeof w.schema.riskFlags.$inferInsert);
    await w.db.insert(w.schema.sessionNotes).values({ clientId: w.cara.id, authorId: w.hazel.id, body: "Words from a note" } as typeof w.schema.sessionNotes.$inferInsert);
  };
  it("lead with a safeguarding flag, without a word of the record or the notes", async () => {
    await flag();
    const one = await get(`/clients/${w.cara.id}`);
    assert.ok(one.flagged);
    assert.equal(one.sessionsLeft, 3);
    assert.equal(one.outcome, "Suitable");
    assert.ok(!JSON.stringify(one).includes("Words from"));
    assert.equal((await get("/clients")).clients.find((c: { name: string }) => c.name === "Cara").flagged, true);
  });
  it("find a client by name without putting the name in an address", async () => {
    assert.deepEqual((await post("/clients", { search: "DAN" })).clients.map((c: { name: string }) => c.name), ["Dan"]);
  });
  it("show an emergency contact only to those the website shows it to, and log it", async () => {
    await w.db.update(w.schema.clients).set({ emergencyContactStatus: "provided", emergencyContactName: "Made Up Friend", emergencyContactPhone: "+44 7700 900456" }).where(eq(w.schema.clients.id, w.cara.id));
    const shown = async () => (await w.db.select().from(w.schema.auditLog).where(eq(w.schema.auditLog.detail, "emergency contact shown"))).length;
    // Hazel has seen Cara; Rowan never has.
    assert.deepEqual((await get(`/clients/${w.cara.id}`, "rowan")).emergency, { hidden: true });
    assert.equal(await shown(), 0);
    assert.equal((await get(`/clients/${w.cara.id}`)).emergency.phone, "+44 7700 900456");
    assert.equal(await shown(), 1);
  });
});
