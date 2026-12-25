import "./testing/swap";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { ask } from "./testing/call";
import { appWorld, stock, type World } from "./testing/world";
import { checkReceipts, notifyPhones, notifySessionsSoon, rememberPhone } from "../push";

const V1 = "/api/mobile/v1";
const phone = (name: string) => `ExponentPushToken[made-up-${name}]`;
type Sent = { to: string; title?: string; body: string; data: object };
let w: World;
let sent: Sent[];
let answers: { send?: (m: Sent) => object; receipts?: object; down?: boolean };
const realFetch = globalThis.fetch;

beforeEach(async () => {
  w = await appWorld();
  await stock(w);
  sent = [];
  answers = {};
  let n = 0;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    if (answers.down) throw new TypeError("made-up outage");
    const body = JSON.parse(String(init?.body));
    if (String(url).endsWith("/getReceipts")) return Response.json({ data: answers.receipts ?? {} });
    assert.equal(url, "https://exp.host/--/api/v2/push/send");
    assert.ok(body.length <= 100);
    sent.push(...body);
    return Response.json({ data: body.map((m: Sent) => answers.send?.(m) ?? { status: "ok", id: `ticket-${++n}` }) });
  }) as typeof fetch;
});
afterEach(() => void (globalThis.fetch = realFetch));

const on = (who: string, token = phone(who)) => ask(`${V1}/phone`, who, { body: { token, on: true } });
const phones = () => w.db.select().from(w.schema.appDevices);
const to = () => sent.map((s) => s.to).sort();

describe("notifications on phones", () => {
  it("are asked for with a good pass, an open account and a real address", async () => {
    assert.equal((await ask(`${V1}/phone`, null, { body: { token: phone("x"), on: true } })).status, 401);
    assert.equal((await on("sol")).status, 403);
    for (const token of ["https://elsewhere.test", "", null, `ExponentPushToken[${"x".repeat(200)}]`]) assert.equal((await ask(`${V1}/phone`, "cara", { body: { token, on: true } })).status, 400);
    assert.equal((await phones()).length, 0);
    for (let i = 0; i < 2; i++) assert.equal((await on("cara")).status, 200);
    assert.equal((await phones()).length, 1);
  });

  it("stop when that sign-in is ended from elsewhere, and only that one", async () => {
    const { POST } = await import("../../app/api/webhooks/clerk/route");
    const { createHmac } = await import("node:crypto");
    const key = Buffer.alloc(24, 5);
    process.env.CLERK_WEBHOOK_SECRET = `whsec_${key.toString("base64")}`;
    const clerk = (type: string, data: object) => {
      const [id, at, payload] = ["msg_1", String(Math.floor(Date.now() / 1000)), JSON.stringify({ type, data })];
      const signature = `v1,${createHmac("sha256", key).update(`${id}.${at}.${payload}`).digest("base64")}`;
      return POST(new Request("http://app.test/api/webhooks/clerk", { method: "POST", headers: { "svix-id": id, "svix-timestamp": at, "svix-signature": signature }, body: payload }));
    };
    await on("cara", phone("lost"));
    await rememberPhone(w.cara.user.id, phone("hers"), "sess-other");
    await on("dan");
    assert.equal((await clerk("session.revoked", { id: "sess-laptop", user_id: "auth-cara" })).status, 200);
    assert.equal((await phones()).length, 3);
    assert.equal((await clerk("session.revoked", { id: "sess-cara", user_id: "auth-cara" })).status, 200);
    assert.deepEqual((await phones()).map((p) => p.token).sort(), [phone("dan"), phone("hers")]);
    await clerk("user.deleted", { id: "auth-cara" });
    assert.deepEqual((await phones()).map((p) => p.token), [phone("dan")]);
    delete process.env.CLERK_WEBHOOK_SECRET;
  });

  it("belong to whoever signed in on that phone last", async () => {
    await on("cara", phone("shared"));
    await on("dan", phone("shared"));
    // Cara can no longer turn it off, and is no longer told on it.
    await ask(`${V1}/phone`, "cara", { body: { token: phone("shared"), on: false } });
    assert.deepEqual((await phones()).map((p) => p.userId), [w.dan.user.id]);
    await notifyPhones([w.cara.user.id], "message");
    assert.deepEqual(sent, []);
    await ask(`${V1}/phone`, "dan", { body: { token: phone("shared"), on: false } });
    assert.equal((await phones()).length, 0);
  });

  it("go to the client when staff write, and to their practitioner when they write", async () => {
    for (const who of ["cara", "dan", "hazel", "rowan"]) await on(who);
    await ask(`${V1}/staff/messages/${w.cara.id}`, "hazel", { body: { body: "Secret words for Cara" } });
    assert.deepEqual(to(), [phone("cara")]);
    // Nothing but the agreed phrase leaves, however it is written down.
    assert.deepEqual([sent[0].title, sent[0].body, sent[0].data], [undefined, "You have a new message", { kind: "message" }]);
    assert.doesNotMatch(JSON.stringify(sent), /Secret|Cara|Hazel|[0-9a-f]{8}-/);
    sent.length = 0;
    await ask(`${V1}/messages`, "cara", { body: { body: "Hello" } });
    assert.deepEqual(to(), [phone("hazel")]);
  });

  it("go to whoever runs the service when a client has seen nobody", async () => {
    await w.db.update(w.schema.users).set({ role: "admin" }).where(eq(w.schema.users.id, w.rowan.id));
    for (const who of ["hazel", "rowan"]) await on(who);
    await ask(`${V1}/messages`, "dan", { body: { body: "Hello" } });
    assert.deepEqual(to(), [phone("rowan")]);
  });

  it("say once that a session is soon, to the two people in it", async () => {
    for (const who of ["cara", "dan", "hazel"]) await on(who);
    await w.book(w.hazel.id, w.cara.id, 60);
    await w.book(w.hazel.id, w.dan.id, 200);
    await w.book(w.rowan.id, w.dan.id, 60, { status: "cancelled_by_client" });
    await notifySessionsSoon(w.now);
    assert.deepEqual(to(), [phone("cara"), phone("hazel")]);
    assert.equal(sent[0].body, "You have a session soon");
    await notifySessionsSoon(w.now);
    assert.equal(sent.length, 2);
  });

  it("never stop a message being sent", async () => {
    await on("cara");
    answers.down = true;
    assert.equal((await ask(`${V1}/staff/messages/${w.cara.id}`, "hazel", { body: { body: "Hello" } })).body.status, "ok");
  });

  it("forget a phone the app has left, at once or by its receipt", async () => {
    await on("cara");
    await on("dan");
    answers.send = (m) => (m.to === phone("cara") ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok", id: "late" });
    await notifyPhones([w.cara.user.id, w.dan.user.id], "message");
    assert.deepEqual((await phones()).map((p) => p.token), [phone("dan")]);
    answers.receipts = { late: { status: "error", details: { error: "DeviceNotRegistered" } } };
    await checkReceipts(new Date());
    assert.equal((await phones()).length, 1, "too soon to ask");
    await checkReceipts(new Date(Date.now() + 20 * 60_000));
    assert.equal((await phones()).length, 0);
    assert.equal((await w.db.select().from(w.schema.appPushTickets)).length, 0);
  });

  it("stop when an account is closed or blocked", async () => {
    await on("cara");
    await on("hazel");
    await ask(`${V1}/account`, "cara", { body: { agree: true } });
    assert.deepEqual((await phones()).map((p) => p.token), [phone("hazel")]);
    await w.db.update(w.schema.users).set({ status: "suspended" }).where(eq(w.schema.users.id, w.hazel.id));
    await notifyPhones([w.hazel.id], "message");
    assert.deepEqual(sent, []);
  });

  it("keep only someone's ten newest phones", async () => {
    for (let i = 0; i < 12; i++) await rememberPhone(w.dan.user.id, phone(`number-${i}`), null, new Date(w.now.getTime() + i * 1000));
    const left = (await phones()).map((p) => p.token);
    assert.equal(left.length, 10);
    assert.ok(!left.includes(phone("number-0")) && left.includes(phone("number-11")));
  });
});
