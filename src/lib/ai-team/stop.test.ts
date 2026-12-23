import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ForbiddenError, can } from "@/lib/authz";
import { advanceTask } from "./advance";
import { recordAiAudit } from "./audit";
import type { Db } from "./context";
import { saveStopReason, startAgain, stopAll } from "./stop";
import { aiWorld } from "./testing/setup";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
beforeEach(async () => {
  w = await aiWorld();
});
const deps = () => ({ db: w.db, now: w.ctx.now, advance: (id: string) => advanceTask(w.ctx, id) });

describe("who may do what with the AI team", () => {
  it("an admin may see it, give tasks, answer and stop it; only the founder hires, trains and starts it again", async () => {
    const founder = await w.staff("ama", "founder");
    const admin = await w.staff("dana", "admin");
    for (const cap of ["aiteam:view", "aiteam:assign", "aiteam:answer", "aiteam:stop"] as const) {
      assert.equal(can(founder, cap), true, cap);
      assert.equal(can(admin, cap), true, cap);
    }
    for (const cap of ["aiteam:manage", "aiteam:train"] as const) {
      assert.equal(can(founder, cap), true, cap);
      assert.equal(can(admin, cap), false, cap);
    }
  });

  it("nobody else has any part of it", async () => {
    for (const role of ["client", "practitioner", "supervisor"] as const) {
      const actor = await w.staff(role, role);
      for (const cap of ["aiteam:view", "aiteam:assign", "aiteam:answer", "aiteam:stop", "aiteam:manage", "aiteam:train"] as const) assert.equal(can(actor, cap), false, `${role} ${cap}`);
    }
    const suspended = { ...(await w.staff("gone", "founder")), status: "suspended" as const };
    assert.equal(can(suspended, "aiteam:stop"), false);
  });
});

describe("stop all", () => {
  it("is refused to anyone who may not stop, and changes nothing", async () => {
    const practitioner = await w.staff("cara", "practitioner");
    await assert.rejects(stopAll(deps(), practitioner), ForbiddenError);
    assert.equal(await w.settings(), null);
  });

  it("sets the switch, ends every unfinished task and interrupts running sessions", async () => {
    const dana = await w.staff("dana", "admin");
    const hired = await w.hire();
    const working = await w.give(hired, { title: "working" });
    w.runtime.script({ pause: true });
    await w.advance(working.id);
    const queued = await w.give(hired, { title: "queued" });
    const done = await w.give(hired, { title: "done" });
    w.runtime.script({ call: "submit_result", input: { summary: "Done." } });
    await w.advance(done.id);

    assert.deepEqual(await stopAll(deps(), dana), { interrupted: 2 });
    await saveStopReason(deps(), dana, "  Something looked wrong.  ");

    const settings = await w.settings();
    assert.equal(settings?.stoppedAt?.toISOString(), w.clock.now.toISOString());
    assert.equal(settings?.stoppedBy, dana.userId);
    assert.equal(settings?.stopReason, "Something looked wrong.");
    assert.deepEqual([(await w.task(working.id)).state, (await w.task(queued.id)).state, (await w.task(done.id)).state], ["stopped", "stopped", "not_confirmed"]);
    assert.deepEqual(w.runtime.stopped, [(await w.task(working.id)).sessionId]);
    // Nothing is deleted.
    assert.ok((await w.steps(working.id)).length > 0);
    assert.equal(w.runtime.deleted.length, 0);
  });

  it("keeps who stopped it first when it is pressed again", async () => {
    const dana = await w.staff("dana", "admin");
    const ama = await w.staff("ama", "founder");
    await stopAll(deps(), dana);
    const first = await w.settings();
    w.pass(5);
    await stopAll(deps(), ama);
    const second = await w.settings();
    assert.equal(second?.stoppedBy, dana.userId);
    assert.equal(second?.stoppedAt?.toISOString(), first?.stoppedAt?.toISOString());
  });

  it("stops a new task from starting, until the founder starts the team again", async () => {
    const dana = await w.staff("dana", "admin");
    const ama = await w.staff("ama", "founder");
    const hired = await w.hire();
    await stopAll(deps(), dana);

    const during = await w.give(hired, { title: "during" });
    assert.equal((await w.advance(during.id)).state, "stopped");

    await assert.rejects(startAgain(deps(), dana), ForbiddenError);
    assert.ok((await w.settings())?.stoppedAt, "still stopped");

    await startAgain(deps(), ama);
    const settings = await w.settings();
    assert.deepEqual([settings?.stoppedAt, settings?.stoppedBy, settings?.stopReason], [null, null, null]);
    assert.equal((await w.task(during.id)).state, "stopped", "a stopped task stays stopped");

    const after = await w.give(hired, { title: "after" });
    w.runtime.script({ pause: true });
    assert.equal((await w.advance(after.id)).state, "working");
  });

  it("takes a reason afterwards, only while stopped and only from someone who may stop", async () => {
    const dana = await w.staff("dana", "admin");
    const cara = await w.staff("cara", "practitioner");
    await saveStopReason(deps(), dana, "not stopped yet");
    assert.equal(await w.settings(), null);

    await stopAll(deps(), dana);
    await saveStopReason(deps(), dana, "x".repeat(900));
    assert.equal((await w.settings())?.stopReason?.length, 500);
    await assert.rejects(saveStopReason(deps(), cara, "no"), ForbiddenError);
  });
});

describe("the audit row for an AI employee", () => {
  it("names the AI employee and no person, and records no address or browser", async () => {
    const ama = await w.staff("ama", "founder");
    const { employee } = await w.hire();
    await recordAiAudit(w.db, { aiEmployeeId: employee.id, action: "create", entity: "blog_posts", entityId: "post-1", detail: "tool file_blog_draft: ok", approvedBy: ama.userId });
    await recordAiAudit(w.db, { aiEmployeeId: employee.id, action: "view", entity: "ai_tasks", detail: "tool read: ok" });

    const rows = await w.db.select().from(w.schema.auditLog);
    assert.equal(rows.length, 2);
    const filed = rows.find((r) => r.action === "create")!;
    assert.deepEqual(
      [filed.actorId, filed.aiEmployeeId, filed.approvedBy, filed.entity, filed.entityId, filed.detail, filed.ipAddress, filed.userAgent, filed.subjectClientId],
      [null, employee.id, ama.userId, "blog_posts", "post-1", "tool file_blog_draft: ok", null, null, null]
    );
    const viewed = rows.find((r) => r.action === "view")!;
    assert.deepEqual([viewed.actorId, viewed.approvedBy, viewed.entityId], [null, null, null]);
  });

  it("never throws, even when the row cannot be written", async () => {
    const broken = {
      insert() {
        throw new Error("the database is away");
      },
    } as unknown as Db;
    const original = console.error;
    console.error = () => {};
    try {
      await recordAiAudit(broken, { aiEmployeeId: "x", action: "view", entity: "ai_tasks", detail: "tool read: ok" });
    } finally {
      console.error = original;
    }
  });
});
