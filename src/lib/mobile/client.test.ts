import "./testing/swap";
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { ask } from "./testing/call";
import { asked } from "./testing/stripe";
import { appWorld, stock, type World } from "./testing/world";

const V1 = "/api/mobile/v1";
let w: World;
let s: Awaited<ReturnType<typeof stock>>;
beforeEach(async () => {
  w = await appWorld();
  s = await stock(w);
  asked.length = 0;
});

const booked = (clientId: string) => w.db.select().from(w.schema.appointments).where(eq(w.schema.appointments.clientId, clientId));
/** The first time free at least this many days away. */
const aTime = async (who: string, days = 5, path = "/book") => {
  const { body } = await ask(`${V1}${path}`, who);
  return body.groups.flatMap((g: { slots: { iso: string }[] }) => g.slots).find((x: { iso: string }) => Date.parse(x.iso) > w.now.getTime() + days * 86_400_000).iso as string;
};

describe("a client's routes", () => {
  const GETS = ["/appointments", "/book", "/plans", "/messages", "/worksheets", "/documents", "/details"];
  const POSTS = ["/book", "/book/code", "/plans", "/messages", "/details", "/reminders"];
  it("need a good pass, an open account and a finished registration", async () => {
    for (const [paths, body] of [[GETS, undefined], [POSTS, {}]] as const)
      for (const path of paths) {
        assert.equal((await ask(V1 + path, null, { body })).status, 401, path);
        assert.equal((await ask(V1 + path, "cara", { body, headers: { origin: "https://elsewhere.test" } })).status, 401, path);
        assert.equal((await ask(V1 + path, "sol", { body })).body.code, "no_access", path);
        assert.equal((await ask(V1 + path, "nia", { body })).body.code, "register", path);
        assert.equal((await ask(V1 + path, "hazel", { body })).body.code, "no_access", path);
      }
  });
  it("never show or change someone else's", async () => {
    const theirs = await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60);
    for (const path of [`/appointments/${theirs.id}/move`, `/appointments/${s.attended.id}/rating`, `/worksheets/${s.worksheet.id}`, "/worksheets/not-an-id"])
      assert.equal((await ask(V1 + path, "dan")).status, 404, path);
    for (const [path, body] of [
      [`/appointments/${theirs.id}/cancel`, {}],
      [`/appointments/${theirs.id}/move`, { startsAt: await aTime("dan") }],
      [`/appointments/${s.attended.id}/rating`, { stars: "1" }],
      [`/worksheets/${s.worksheet.id}`, { intent: "save", revision: 1, answers: { whatHappened: "Not mine" } }],
    ] as const) assert.equal((await ask(V1 + path, "dan", { body })).body.status, "error", path);
    assert.deepEqual((await booked(w.cara.id)).map((a) => a.status).sort(), ["completed", "scheduled"]);
    assert.equal((await w.db.select().from(w.schema.sessionRatings)).length, 0);
  });
  it("refuse a body that isn't what the app sends", async () => {
    for (const body of [[], "words", 3]) assert.equal((await ask(`${V1}/messages`, "cara", { body })).status, 400);
    assert.equal((await ask(`${V1}/messages`, "cara", { body: { body: "x".repeat(200_001) } })).status, 413);
    assert.equal((await ask(`${V1}/book`, "cara", { body: { what: "toString" } })).status, 400);
  });
});

describe("registering in the app", () => {
  const go = (body: object, who = "nia") => ask(`${V1}/register`, who, { body });
  it("goes step by step, in the website's words", async () => {
    const step = (await ask(`${V1}/register`, "nia")).body;
    assert.equal(step.step, "intake");
    assert.ok(step.supportAreas.length > 3);
    assert.equal((await go({ step: "intake", supportAreas: ["Low mood", "A life change"], safeToContactByPhone: true, phone: "07700 900123" })).body.status, "ok");
    const [intake] = await w.db.select().from(w.schema.intakeSubmissions).where(eq(w.schema.intakeSubmissions.clientId, w.nia.id));
    assert.deepEqual((intake.answers as { supportAreas: string[] }).supportAreas, ["Low mood", "A life change"]);

    const some = await go({ step: "consent", terms: true, privacy: true });
    assert.equal(some.body.status, "error");
    assert.deepEqual(Object.keys(some.body.fieldErrors).sort(), ["confidentiality_limits", "consent_to_support"]);
    // Only a real tick counts.
    assert.equal((await go({ step: "consent", terms: true, privacy: true, confidentiality_limits: false, consent_to_support: "yes" })).body.status, "error");
    assert.equal((await go({ step: "consent", terms: true, privacy: true, confidentiality_limits: true, consent_to_support: true })).body.status, "ok");
    assert.equal((await ask(`${V1}/me`, "nia")).body.step, "complete");
  });
  it("turns away someone under 18, keeps nothing about them, and says where to go", async () => {
    await w.db.insert(w.schema.users).values({ authId: "auth-young", email: "young@elsewhere.test", role: "client" });
    const year = w.now.getFullYear() - 16;
    const r = await go({ step: "age", preferredName: "Young", dateOfBirth: `${year}-01-01`, confirmAdult: true }, "young");
    assert.equal(r.body.status, "refused");
    assert.ok(r.body.options.some((o: { name: string }) => o.name === "Childline"));
    assert.equal((await w.db.select().from(w.schema.clients).where(eq(w.schema.clients.preferredName, "Young"))).length, 0);
  });
  it("can't skip ahead", async () => {
    await go({ step: "consent", terms: true, privacy: true, confidentiality_limits: true, consent_to_support: true });
    assert.equal((await ask(`${V1}/me`, "nia")).body.step, "intake");
  });
});

describe("booking in the app", () => {
  it("books from credit, once the emergency contact has been asked for", async () => {
    assert.deepEqual((await ask(`${V1}/book`, "cara")).body.first, { why: "contact" });
    assert.equal((await ask(`${V1}/details`, "cara", { body: { answer: "prefer_not" } })).body.status, "ok");
    const page = (await ask(`${V1}/book`, "cara")).body;
    assert.equal(page.first, null);
    assert.equal(page.checkout, null);
    const startsAt = await aTime("cara");
    assert.equal((await ask(`${V1}/book`, "cara", { body: { what: "session", startsAt, practitionerId: w.rowan.id } })).body.status, "ok");
    const mine = (await booked(w.cara.id)).find((a) => a.status === "scheduled")!;
    assert.equal(mine.startsAt.toISOString(), startsAt);
    assert.equal(mine.practitionerId, w.rowan.id);
    assert.match((await ask(`${V1}/appointments`, "cara")).body.remaining, /2 prepaid/);
  });
  it("takes a new client to Stripe at our price, and back to the app", async () => {
    const page = (await ask(`${V1}/book`, "dan")).body;
    assert.equal(page.checkout.pricePence, 3000);
    const startsAt = await aTime("dan");
    const no = await ask(`${V1}/book`, "dan", { body: { what: "consultation", startsAt, pricePence: 1 } });
    assert.match(no.body.message, /accept the booking terms/);
    const r = await ask(`${V1}/book`, "dan", { body: { what: "consultation", startsAt, bookingTerms: true, pricePence: 1, amountPence: 1 } });
    assert.equal(r.body.status, "pay");
    assert.match(r.body.url, /^https:\/\/checkout\.stripe\.test\//);
    assert.equal(asked[0].amountPence, 3000);
    assert.match(asked[0].successUrl, /\/app\/paid\?booking=1$/);
    assert.match(asked[0].cancelUrl, /\/app\/cancelled\?booking=1$/);
    // Held while they pay, and not shown as booked.
    assert.equal((await booked(w.dan.id))[0].status, "pending_payment");
    assert.equal((await ask(`${V1}/appointments`, "dan")).body.upcoming.length, 0);
  });
  it("offers the free chat once", async () => {
    assert.equal((await ask(`${V1}/book`, "dan")).body.offerChat.minutes, 20);
    assert.equal((await ask(`${V1}/book?chat=1`, "dan")).body.intro.minutes, 20);
    assert.equal((await ask(`${V1}/book`, "dan", { body: { what: "chat", startsAt: await aTime("dan") } })).body.status, "ok");
    assert.equal((await ask(`${V1}/book`, "dan", { body: { what: "chat", startsAt: await aTime("dan", 9) } })).body.status, "error");
    assert.equal((await ask(`${V1}/book`, "dan")).body.offerChat, null);
  });
  it("sells sessions only once they are open to this client, at our price", async () => {
    assert.ok((await ask(`${V1}/plans`, "dan")).body.closed);
    assert.equal((await ask(`${V1}/plans`, "dan", { body: { planSlug: "four-sessions" } })).body.status, "error");
    const { plans } = (await ask(`${V1}/plans`, "cara")).body;
    assert.deepEqual(plans.map((p: { slug: string }) => p.slug), ["individual-session", "four-sessions"]);
    const r = await ask(`${V1}/plans`, "cara", { body: { planSlug: "four-sessions", amountPence: 1 } });
    assert.equal(r.body.status, "pay");
    assert.equal(asked[0].amountPence, 12000);
    assert.match(asked[0].successUrl, /\/app\/paid$/);
  });
});

describe("changing an appointment in the app", () => {
  it("cancels in time and gives the session back", async () => {
    const [pkg] = await w.db.select().from(w.schema.packages);
    const a = await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60, { packageId: pkg.id });
    const shown = (await ask(`${V1}/appointments`, "cara")).body.upcoming[0];
    assert.equal(shown.movable, true);
    assert.match(shown.cancelling, /no charge/);
    assert.equal((await ask(`${V1}/appointments/${a.id}/cancel`, "cara", { body: {} })).body.status, "ok");
    assert.equal((await w.db.select().from(w.schema.packages))[0].sessionsUsed, 0);
  });
  it("says so, and charges, inside 72 hours, and won't move it", async () => {
    const [pkg] = await w.db.select().from(w.schema.packages);
    const a = await w.book(w.hazel.id, w.cara.id, 24 * 60, { packageId: pkg.id });
    const shown = (await ask(`${V1}/appointments`, "cara")).body.upcoming[0];
    assert.equal(shown.movable, false);
    assert.match(shown.cancelling, /counts as used/);
    assert.match((await ask(`${V1}/appointments/${a.id}/move`, "cara")).body.closed, /72 hours/);
    assert.equal((await ask(`${V1}/appointments/${a.id}/move`, "cara", { body: { startsAt: await aTime("cara") } })).body.status, "error");
    assert.match((await ask(`${V1}/appointments/${a.id}/cancel`, "cara", { body: {} })).body.message, /counts as used/);
    assert.equal((await w.db.select().from(w.schema.packages))[0].sessionsUsed, 1);
  });
  it("moves one", async () => {
    const a = await w.book(w.hazel.id, w.cara.id, 7 * 24 * 60);
    const path = `/appointments/${a.id}/move`;
    const startsAt = await aTime("cara", 9, path);
    assert.equal((await ask(V1 + path, "cara", { body: { startsAt } })).body.status, "ok");
    const now = (await booked(w.cara.id)).filter((x) => x.status === "scheduled");
    assert.deepEqual(now.map((x) => x.startsAt.toISOString()), [startsAt]);
  });
});

describe("everything else a client does", () => {
  it("messages only their own practitioner, and marks what they read", async () => {
    const { messages } = (await ask(`${V1}/messages`, "cara")).body;
    assert.equal(messages.length, 1);
    assert.equal(messages[0].fromMe, false);
    // Another client's id in the request changes nothing.
    assert.equal((await ask(`${V1}/messages`, "cara", { body: { body: "It helped", clientId: w.dan.id } })).body.status, "ok");
    const rows = await w.db.select().from(w.schema.secureMessages).where(eq(w.schema.secureMessages.body, "It helped"));
    assert.equal(rows[0].clientId, w.cara.id);
    const { hazel } = w;
    const theirs = async () => (await w.db.select().from(w.schema.secureMessages).where(eq(w.schema.secureMessages.senderId, hazel.id)))[0].readAt;
    assert.equal(await theirs(), null);
    assert.equal((await ask(`${V1}/messages/read`, "dan", { body: { upTo: messages[0].id } })).status, 200);
    assert.equal(await theirs(), null);
    assert.equal((await ask(`${V1}/messages/read`, "cara", { body: { upTo: "nonsense" } })).status, 404);
    await ask(`${V1}/messages/read`, "cara", { body: { upTo: messages[0].id } });
    assert.ok((await w.db.select().from(w.schema.secureMessages).where(eq(w.schema.secureMessages.senderId, w.hazel.id)))[0].readAt);
  });
  it("gives back a saved worksheet in a form the app knows as its own", async () => {
    const { holds } = await import("../../../mobile/src/lib/worksheet");
    const path = `${V1}/worksheets/${s.worksheet.id}`;
    const first = (await ask(path, "cara")).body;
    const texts: string[] = first.template.sections.flatMap((x: { items: { id: string; kind: string }[] }) => x.items).filter((i: { kind: string }) => i.kind === "textarea" || i.kind === "text").map((i: { id: string }) => i.id);
    assert.ok(texts.length > 0);
    // As typed: untidy ends, two kinds of new line, and a question that was cleared again.
    const typed = { [texts[0]]: ["  One\r\ntwo \n"], ...(texts[1] ? { [texts[1]]: [""] } : {}) };
    assert.equal((await ask(path, "cara", { body: { intent: "save", revision: String(first.revision), answers: typed } })).body.status, "ok");
    const now = (await ask(path, "cara")).body;
    assert.equal(now.revision, first.revision + 1);
    assert.ok(Object.keys(now.answers).length > 0);
    assert.ok(holds(now.answers, typed));
    assert.ok(!holds(now.answers, { [texts[0]]: ["Three"] }));
  });
  it("saves a worksheet, refuses an old copy, and closes it once sent", async () => {
    const path = `${V1}/worksheets/${s.worksheet.id}`;
    const open = (await ask(path, "cara")).body;
    assert.equal(open.open, true);
    const save = (body: object) => ask(path, "cara", { body });
    const first = await save({ intent: "save", revision: open.revision, answers: { whatHappened: "Something", emotionWords: ["sad", "hurt"], assignmentId: "x" } });
    assert.equal(first.body.status, "ok");
    assert.equal((await save({ intent: "save", revision: open.revision, answers: { whatHappened: "Older" } })).body.status, "error");
    const again = (await ask(path, "cara")).body;
    assert.deepEqual(again.answers.emotionWords, ["sad", "hurt"]);
    assert.equal((await save({ intent: "submit", revision: again.revision, answers: {} })).body.fieldErrors._form, "Answer at least one question before sending.");
    assert.equal((await save({ intent: "submit", revision: again.revision, answers: again.answers })).body.status, "ok");
    assert.equal((await ask(path, "cara")).body.open, false);
  });
  it("shows and opens only the documents shared with them", async () => {
    const { documents } = (await ask(`${V1}/documents`, "cara")).body;
    assert.deepEqual(documents.map((d: { id: string }) => d.id), [s.shared.id]);
    const { answer } = await import("./testing/call");
    const open = (id: string, who: string) => answer(new Request(`http://app.test/api/documents/${id}`, { headers: { authorization: `Bearer stand-in-${who}` } }));
    const mine = await open(s.shared.id, "cara");
    assert.equal(mine.status, 200);
    assert.equal(await mine.text(), "A made-up document.");
    assert.equal((await open(s.internal.id, "cara")).status, 404);
    assert.equal((await open(s.shared.id, "dan")).status, 404);
  });
  it("rates a session, and shares it only with consent", async () => {
    const path = `${V1}/appointments/${s.attended.id}/rating`;
    assert.equal((await ask(path, "cara")).body.editable, true);
    const r = await ask(path, "cara", { body: { stars: "4", comment: "Helpful", share: true, nameStyle: "initials" } });
    assert.ok(r.body.errors.consent);
    assert.equal((await ask(path, "cara", { body: { stars: "4", comment: "Helpful", share: true, nameStyle: "initials", consent: true } })).body.status, "ok");
    assert.equal((await ask(path, "cara")).body.rating.status, "pending");
    assert.equal((await ask(path, "cara", { body: { withdraw: true } })).body.status, "ok");
    assert.equal((await ask(path, "cara")).body.rating.status, "private");
  });
  it("turns emails off and on", async () => {
    assert.equal((await ask(`${V1}/details`, "cara")).body.reminders, true);
    assert.equal((await ask(`${V1}/reminders`, "cara", { body: { on: false } })).body.status, "ok");
    assert.equal((await ask(`${V1}/details`, "cara")).body.reminders, false);
    assert.equal((await ask(`${V1}/reminders`, "cara", { body: { on: "yes" } })).status, 400);
  });
  it("is on the access log like the website", async () => {
    for (const p of ["/appointments", "/documents", "/messages", "/worksheets"]) await ask(V1 + p, "cara");
    const rows = await w.db.select().from(w.schema.auditLog).where(and(eq(w.schema.auditLog.subjectClientId, w.cara.id), eq(w.schema.auditLog.action, "view")));
    assert.deepEqual([...new Set(rows.map((r) => r.entity))].sort(), ["appointments", "documents", "secure_messages", "worksheet_assignments"]);
  });
});
