import "./testing/swap";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { ask } from "./testing/call";
import { clerk, deleted } from "./testing/clerk-admin";
import { appWorld, stock, type World } from "./testing/world";

const PATH = "/api/mobile/v1/account";
const DAY = 24 * 60;
let w: World;
let mail: { to: string; subject: string; text: string }[];
const realFetch = globalThis.fetch;

beforeEach(async () => {
  w = await appWorld();
  await stock(w);
  deleted.length = 0;
  clerk.down = false;
  mail = [];
  process.env.BREVO_API_KEY = "made-up";
  process.env.EMAIL_FROM_ADDRESS = "from@elsewhere.test";
  process.env.ENQUIRY_TO_EMAIL = "team@elsewhere.test";
  // Nothing leaves the test: every request is kept here instead.
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const m = JSON.parse(String(init?.body));
    mail.push({ to: m.to[0].email, subject: m.subject, text: m.textContent });
    return new Response("{}", { status: 201 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.BREVO_API_KEY;
  delete process.env.EMAIL_FROM_ADDRESS;
  delete process.env.ENQUIRY_TO_EMAIL;
});

const close = (who = "cara", body: object = { agree: true }) => ask(PATH, who, { body });
const status = async (id: string) => (await w.db.select().from(w.schema.users).where(eq(w.schema.users.id, id)))[0].status;
const pkg = async () => (await w.db.select().from(w.schema.packages).where(eq(w.schema.packages.clientId, w.cara.id)))[0];

describe("deleting an account", () => {
  it("says first what would be lost", async () => {
    const p = await pkg();
    await w.db.update(w.schema.packages).set({ sessionsUsed: 3 }).where(eq(w.schema.packages.id, p.id));
    await w.book(w.hazel.id, w.cara.id, 7 * DAY, { packageId: p.id });
    await w.book(w.hazel.id, w.cara.id, DAY, { packageId: p.id });
    const { status: code, body } = await ask(PATH, "cara");
    assert.equal(code, 200);
    assert.match(body.warnings[0], /2 booked sessions\. They will be cancelled\. 1 of them is less than 72 hours away, so it counts as used/);
    // One left, and one that cancelling in time gives back.
    assert.match(body.warnings[1], /2 prepaid sessions left/);
    assert.match(JSON.stringify(body.facts), /Records Retention Policy/);
    assert.equal(await status(w.cara.user.id), "active");
    assert.deepEqual((await ask(PATH, "dan")).body.warnings, []);
  });

  it("does nothing without agreement, a good pass or a client", async () => {
    assert.equal((await close("cara", {})).body.status, "error");
    assert.equal((await close("cara", { agree: "yes" })).body.status, "error");
    assert.equal((await ask(PATH, null, { body: { agree: true } })).status, 401);
    assert.equal((await close("hazel")).status, 403);
    assert.equal((await close("sol")).status, 403);
    assert.deepEqual(deleted, []);
    for (const id of [w.cara.user.id, w.hazel.id]) assert.equal(await status(id), "active");
  });

  it("closes the sign-in, frees the diary by the usual rule and keeps the record", async () => {
    const p = await pkg();
    await w.db.update(w.schema.packages).set({ sessionsUsed: 3 }).where(eq(w.schema.packages.id, p.id));
    const early = await w.book(w.hazel.id, w.cara.id, 7 * DAY, { packageId: p.id });
    const late = await w.book(w.rowan.id, w.cara.id, DAY, { packageId: p.id });
    const dans = await w.book(w.rowan.id, w.dan.id, 8 * DAY);
    const before = await w.db.select().from(w.schema.secureMessages).where(eq(w.schema.secureMessages.clientId, w.cara.id));

    assert.equal((await close()).body.status, "ok");
    assert.deepEqual(deleted, ["auth-cara"]);
    assert.equal(await status(w.cara.user.id), "deleted");
    assert.equal(await status(w.dan.user.id), "active");

    const rows = new Map((await w.db.select().from(w.schema.appointments)).map((a) => [a.id, a]));
    assert.deepEqual([rows.get(early.id)!.status, rows.get(early.id)!.chargedToPackage], ["cancelled_by_client", false]);
    assert.deepEqual([rows.get(late.id)!.status, rows.get(late.id)!.chargedToPackage], ["cancelled_by_client", true]);
    assert.equal(rows.get(dans.id)!.status, "scheduled");
    assert.equal((await pkg()).sessionsUsed, 2);

    const [record] = await w.db.select().from(w.schema.clients).where(eq(w.schema.clients.id, w.cara.id));
    assert.equal(record.email, "cara@elsewhere.test");
    assert.equal((await w.db.select().from(w.schema.secureMessages).where(eq(w.schema.secureMessages.clientId, w.cara.id))).length, before.length);
    assert.equal((await w.db.select().from(w.schema.auditLog).where(and(eq(w.schema.auditLog.entity, "users"), eq(w.schema.auditLog.action, "delete")))).length, 1);

    assert.deepEqual(mail.map((m) => m.to).sort(), ["hazel@elsewhere.test", "rowan@elsewhere.test", "team@elsewhere.test"]);
    const team = mail.find((m) => m.to.startsWith("team"))!;
    assert.match(team.text, /2 prepaid sessions left/);
    assert.doesNotMatch(team.subject + team.text, /Cara/);
  });

  it("opens nothing afterwards, and can't be done twice", async () => {
    await close();
    for (const path of ["/me", "/home", "/messages", "/account"]) assert.equal((await ask(`/api/mobile/v1${path}`, "cara")).body.code, "no_access", path);
    assert.equal((await close()).body.code, "no_access");
    assert.deepEqual(deleted, ["auth-cara"]);
  });

  it("stops every email to them, and tells staff who write", async () => {
    await close();
    mail.length = 0;
    const { emailClient } = await import("../client-account");
    const words = { subject: "Made up", text: "Made up" };
    assert.deepEqual(await emailClient(w.cara.id, words), { ok: false, reason: "the account is closed" });
    assert.equal((await emailClient(w.dan.id, words)).ok, true);

    // Even if a session were left in the diary, the hourly job must not write to them.
    await w.book(w.hazel.id, w.cara.id, DAY);
    await w.book(w.rowan.id, w.dan.id, DAY);
    process.env.CRON_SECRET = "made-up";
    const { GET } = await import("../../app/api/cron/reminders/route");
    await GET(new Request("http://app.test/api/cron/reminders", { headers: { authorization: "Bearer made-up" } }));
    delete process.env.CRON_SECRET;
    assert.ok(mail.length > 0);
    assert.ok(mail.every((m) => m.to !== "cara@elsewhere.test"));

    const told = await ask(`/api/mobile/v1/staff/messages/${w.cara.id}`, "hazel", { body: { body: "Hello" } });
    assert.match(told.body.message, /closed their account/);
    assert.equal((await ask(`/api/mobile/v1/staff/clients/${w.cara.id}`, "hazel")).body.closed, true);
    assert.equal((await ask(`/api/mobile/v1/staff/clients/${w.dan.id}`, "hazel")).body.closed, false);
  });

  it("closes any payment page left open, and reports a payment that still comes through", async () => {
    const { expired, paid } = await import("./testing/stripe");
    const { fulfilCheckout } = await import("../payment-events");
    expired.length = 0;
    const order = async (checkoutSessionId: string) => (await w.db.insert(w.schema.orders).values({ clientId: w.cara.id, planNameAtPurchase: "Four sessions", amountPence: 12000, checkoutSessionId }).returning())[0];
    const [open, going] = [await order("cs_open"), await order("cs_going")];
    paid.add("cs_going");
    await close();
    paid.clear();
    assert.deepEqual(expired, ["cs_open"]);
    const status = async (id: string) => (await w.db.select().from(w.schema.orders).where(eq(w.schema.orders.id, id)))[0].status;
    assert.deepEqual([await status(open.id), await status(going.id)], ["cancelled", "pending"]);

    mail.length = 0;
    const pay = () =>
      fulfilCheckout("evt_1", "checkout.session.completed", {
        id: "cs_going",
        payment_status: "paid",
        amount_total: 12000,
        metadata: { orderId: going.id, clientId: w.cara.id, planSlug: "four-sessions", planName: "Four sessions", sessions: "4", validityDays: "180" },
      });
    for (let i = 0; i < 2; i++) assert.equal((await pay()).status, 200);
    assert.equal(await status(going.id), "paid");
    // Told once, and not to the client.
    assert.deepEqual(mail.map((m) => m.to), ["team@elsewhere.test"]);
    assert.match(mail[0].text, /£120[^]*has not refunded it/);
  });

  it("still closes when Clerk can't be reached, and asks the team to finish", async () => {
    clerk.down = true;
    assert.equal((await close("dan")).body.status, "ok");
    assert.equal(await status(w.dan.user.id), "deleted");
    assert.match(mail.find((m) => m.to.startsWith("team"))!.text, /delete it in Clerk/);
  });

  it("works for someone who never finished registering", async () => {
    assert.equal((await ask(PATH, "nia")).status, 200);
    assert.equal((await close("nia")).body.status, "ok");
    assert.deepEqual(deleted, ["auth-nia"]);
    assert.deepEqual(mail, []);
  });
});
