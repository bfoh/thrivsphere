import "./testing/swap";
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { ask } from "./testing/call";
import { appWorld } from "./testing/world";

process.env.LIVEKIT_URL = "ws://localhost:7880";
process.env.LIVEKIT_API_KEY = "devkey";
process.env.LIVEKIT_API_SECRET = "a-test-secret-of-at-least-32-characters";

let w: Awaited<ReturnType<typeof appWorld>>;
beforeEach(async () => {
  w = await appWorld();
});

const ROUTES = ["/api/mobile/v1/me", "/api/mobile/v1/home", "/api/mobile/v1/staff/today"];

describe("who may ask", () => {
  it("turns away anyone without a good pass, on every route", async () => {
    for (const path of ROUTES) {
      for (const who of [null, "stranger"]) {
        const r = await ask(path, who);
        assert.equal(r.status, 401, path);
        assert.equal(r.body.code, "signed_out");
      }
    }
  });
  it("never answers a web page, even with a good pass", async () => {
    for (const path of ROUTES) assert.equal((await ask(path, "cara", { headers: { origin: "https://elsewhere.test" } })).status, 401);
  });
  it("turns away a closed account", async () => {
    for (const path of ROUTES) {
      const r = await ask(path, "sol");
      assert.equal(r.status, 403, path);
      assert.equal(r.body.code, "no_access");
    }
  });
  it("asks the phone and everything between to keep no copy", async () => {
    for (const path of ROUTES) for (const who of ["cara", null]) assert.equal((await ask(path, who)).cache, "no-store");
  });
});

describe("me", () => {
  it("sends each person to their own side", async () => {
    assert.deepEqual((await ask("/api/mobile/v1/me", "cara")).body, { side: "client", name: "Cara", step: "complete", email: w.cara.user.email });
    assert.deepEqual((await ask("/api/mobile/v1/me", "nia")).body, { side: "client", name: "Nia", step: "intake", email: w.nia.user.email });
    assert.equal((await ask("/api/mobile/v1/me", "hazel")).body.side, "staff");
  });
});

describe("a client's home", () => {
  it("shows their own next sessions and nobody else's, with the way in", async () => {
    const mine = await w.book(w.hazel.id, w.cara.id, 5);
    await w.book(w.rowan.id, w.dan.id, 5);
    await w.book(w.hazel.id, w.cara.id, 600, { status: "cancelled_by_client" });
    await w.book(w.hazel.id, w.cara.id, 900, { status: "pending_payment" });
    const { status, body } = await ask("/api/mobile/v1/home", "cara");
    assert.equal(status, 200);
    assert.deepEqual(body.upcoming.map((a: { id: string }) => a.id), [mine.id]);
    assert.match(body.upcoming[0].place.meeting, /^[A-Za-z0-9_-]{24}$/);
    assert.equal(body.upcoming[0].withWhom, "Hazel Example");
  });
  it("is logged like the website's", async () => {
    await ask("/api/mobile/v1/home", "cara");
    const rows = await w.db.select().from(w.schema.auditLog).where(and(eq(w.schema.auditLog.subjectClientId, w.cara.id), eq(w.schema.auditLog.entity, "portal_dashboard")));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actorId, w.cara.user.id);
  });
  it("sends someone half registered back to finish, and staff to their own side", async () => {
    assert.equal((await ask("/api/mobile/v1/home", "nia")).body.code, "register");
    assert.equal((await ask("/api/mobile/v1/home", "hazel")).body.code, "no_access");
  });
});

describe("the staff day", () => {
  it("is refused to a client, and the refusal is logged", async () => {
    const r = await ask("/api/mobile/v1/staff/today", "cara");
    assert.equal(r.status, 403);
    const rows = await w.db.select().from(w.schema.auditLog).where(eq(w.schema.auditLog.action, "permission_denied"));
    assert.equal(rows.length, 1);
  });
  it("offers the way in only for the practitioner's own session", async () => {
    // Around now, on a day that holds it whatever the hour the tests run.
    await w.book(w.hazel.id, w.cara.id, 0);
    await w.book(w.rowan.id, w.dan.id, 0);
    const { body } = await ask("/api/mobile/v1/staff/today", "hazel");
    assert.equal(body.sessions.length, 2);
    for (const s of body.sessions) assert.equal(!!s.place, s.mine);
  });
});

describe("joining from the app", () => {
  const meeting = async () => {
    await w.book(w.hazel.id, w.cara.id, 5);
    return (await ask("/api/mobile/v1/home", "cara")).body.upcoming[0].place.meeting as string;
  };
  it("waits to be let in, as on the website", async () => {
    const id = await meeting();
    const r = await ask(`/api/meet/${id}/enter`, "cara", { body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.admission, "waiting");
    assert.equal((await ask(`/api/meet/${id}/pass`, "cara", { body: {} })).status, 403);
    assert.equal((await ask(`/api/meet/${id}/enter`, "dan", { body: {} })).status, 404);
  });
  it("still refuses another website, with or without a pass", async () => {
    const id = await meeting();
    for (const who of ["cara", null]) assert.equal((await ask(`/api/meet/${id}/enter`, who, { body: {}, headers: { origin: "https://elsewhere.test" } })).status, 403);
    assert.equal((await ask(`/api/meet/${id}/enter`, null, { body: {} })).status, 403);
  });
});
