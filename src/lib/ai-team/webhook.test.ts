import { createHmac } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { aiWorld } from "./testing/setup";
import { anthropicVerifier, receiveWebhook, type Verify } from "./webhook";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
beforeEach(async () => {
  w = await aiWorld();
});

/** A signing secret and a signature made the way the provider makes them (Standard Webhooks). */
const SECRET = `whsec_${Buffer.from("a-test-signing-secret-of-32-bytes").toString("base64")}`;
function signed(payload: object, o: { secret?: string; at?: number; id?: string } = {}) {
  const body = JSON.stringify(payload);
  const id = o.id ?? "msg_1";
  const timestamp = String(Math.floor((o.at ?? Date.now()) / 1000));
  const key = Buffer.from((o.secret ?? SECRET).replace("whsec_", ""), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return { body, headers: { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` } };
}
const idled = (sessionId: string, eventId = "evt_1") => ({ type: "event", id: eventId, created_at: "2026-12-23T10:00:00Z", data: { type: "session.status_idled", id: sessionId, session_id: sessionId, organization_id: "org_1", workspace_id: "wrkspc_1" } });
const verify: Verify = anthropicVerifier(new Anthropic({ apiKey: "not-used" }), SECRET);

async function workingTask() {
  const task = await w.give(await w.hire());
  w.runtime.script({ pause: true });
  await w.advance(task.id);
  return w.task(task.id);
}

describe("the webhook", () => {
  it("names the task to move forward when the signature is right", async () => {
    const task = await workingTask();
    const { body, headers } = signed(idled(task.sessionId!));
    assert.deepEqual(await receiveWebhook(w.ctx, verify, body, headers), { status: 204, note: "advance", taskId: task.id });
  });

  it("finds the session whichever of the two fields names it", async () => {
    const task = await workingTask();
    const { id, session_id, ...rest } = idled(task.sessionId!).data;
    // As the provider's guide shows it: the session under `id` alone.
    const guide = signed({ ...idled(task.sessionId!, "evt_guide"), data: { ...rest, id } });
    assert.deepEqual(await receiveWebhook(w.ctx, verify, guide.body, guide.headers), { status: 204, note: "advance", taskId: task.id });
    // As the SDK's types name it, with something else under `id`.
    const typed = signed({ ...idled(task.sessionId!, "evt_typed"), data: { ...rest, id: "something_else", session_id } });
    assert.deepEqual(await receiveWebhook(w.ctx, verify, typed.body, typed.headers), { status: 204, note: "advance", taskId: task.id });
  });

  it("refuses a body signed with another secret, a changed body, a missing signature and a stale one", async () => {
    const task = await workingTask();
    const good = signed(idled(task.sessionId!));
    const other = signed(idled(task.sessionId!), { secret: `whsec_${Buffer.from("some-other-secret-of-thirty-two-b").toString("base64")}` });
    const old = signed(idled(task.sessionId!), { at: Date.now() - 6 * 60_000 });

    const attempts: [string, string, Record<string, string>][] = [
      ["another secret", other.body, other.headers],
      ["changed body", good.body.replace(task.sessionId!, "sess_other"), good.headers],
      ["no signature", good.body, { "webhook-id": "msg_1", "webhook-timestamp": good.headers["webhook-timestamp"] }],
      ["no headers", good.body, {}],
      ["more than five minutes old", old.body, old.headers],
    ];
    for (const [what, body, headers] of attempts) {
      assert.deepEqual(await receiveWebhook(w.ctx, verify, body, headers), { status: 400, note: "bad_signature" }, what);
    }
    assert.equal((await w.db.select().from(w.schema.aiWebhookEvents)).length, 0, "a refused webhook leaves no trace to replay against");
  });

  it("acts on each event once", async () => {
    const task = await workingTask();
    const { body, headers } = signed(idled(task.sessionId!));
    assert.equal((await receiveWebhook(w.ctx, verify, body, headers)).note, "advance");
    assert.deepEqual(await receiveWebhook(w.ctx, verify, body, headers), { status: 204, note: "repeat" });
    // A second delivery of the same event under a new message id is still the same event.
    const redelivered = signed(idled(task.sessionId!), { id: "msg_2" });
    assert.equal((await receiveWebhook(w.ctx, verify, redelivered.body, redelivered.headers)).note, "repeat");
  });

  it("accepts and ignores a session it does not know, and events that need nothing done", async () => {
    const unknown = signed(idled("sess_nobody", "evt_2"));
    assert.deepEqual(await receiveWebhook(w.ctx, verify, unknown.body, unknown.headers), { status: 204, note: "unknown_session" });

    const task = await workingTask();
    const started = signed({ ...idled(task.sessionId!, "evt_3"), data: { ...idled(task.sessionId!).data, type: "session.status_run_started" } });
    assert.deepEqual(await receiveWebhook(w.ctx, verify, started.body, started.headers), { status: 204, note: "ignored" });
    const other = signed({ type: "event", id: "evt_4", created_at: "2026-12-23T10:00:00Z", data: { type: "agent.updated", id: "agent_1", organization_id: "org_1", workspace_id: "wrkspc_1" } });
    assert.deepEqual(await receiveWebhook(w.ctx, verify, other.body, other.headers), { status: 204, note: "ignored" });
  });

  it("has nothing to do for a task that has already ended", async () => {
    const task = await workingTask();
    await w.db.update(w.schema.aiTasks).set({ state: "stopped" }).where(eq(w.schema.aiTasks.id, task.id));
    const { body, headers } = signed(idled(task.sessionId!));
    assert.deepEqual(await receiveWebhook(w.ctx, verify, body, headers), { status: 204, note: "ignored" });
  });

  it("does not exist while the feature is switched off", async () => {
    const task = await workingTask();
    w.switches.enabled = false;
    const { body, headers } = signed(idled(task.sessionId!));
    assert.deepEqual(await receiveWebhook(w.ctx, verify, body, headers), { status: 404, note: "off" });
    assert.equal((await w.db.select().from(w.schema.aiWebhookEvents)).length, 0);
  });
});
