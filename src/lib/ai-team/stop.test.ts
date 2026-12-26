import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { ForbiddenError, can } from "@/lib/authz";
import { advanceTask } from "./advance";
import { recordAiAudit } from "./audit";
import type { Db } from "./context";
import { STOP_ASKED } from "./requests";
import { saveSettings } from "./settings";
import { saveStopReason, startAgain, stopAll, stopTask } from "./stop";
import { aiWorld } from "./testing/setup";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
beforeEach(async () => {
  w = await aiWorld();
});
const deps = () => ({ db: w.db, now: w.ctx.now, advance: (id: string) => advanceTask(w.ctx, id) });

describe("who may do what with the AI team", () => {
  it("an admin may see it, give tasks, answer, stop it and approve a post; only the founder hires, trains and starts it again", async () => {
    const founder = await w.staff("ama", "founder");
    const admin = await w.staff("dana", "admin");
    for (const cap of ["aiteam:view", "aiteam:assign", "aiteam:answer", "aiteam:stop", "aiteam:publish"] as const) {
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
      for (const cap of ["aiteam:view", "aiteam:assign", "aiteam:answer", "aiteam:stop", "aiteam:manage", "aiteam:train", "aiteam:publish"] as const) assert.equal(can(actor, cap), false, `${role} ${cap}`);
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

describe("stop one task", () => {
  const QUESTION = { call: "ask_person", input: { kind: "question", question: "Which of these should I use for the last line?", tried: "Read the brief twice.", options: ["The first", "The second"], recommended: 1 } };
  const words = async (taskId: string) => (await w.db.select().from(w.schema.aiRequests)).filter((r) => r.taskId === taskId && r.trigger === STOP_ASKED);

  it("is refused to anyone who may not stop, and changes nothing", async () => {
    const cara = await w.staff("cara", "practitioner");
    const task = await w.give(await w.hire(), { title: "working" });
    await assert.rejects(stopTask(deps(), cara, task.id), ForbiddenError);
    assert.equal((await w.task(task.id)).state, "queued");
    assert.deepEqual(await words(task.id), []);
  });

  it("ends that task and interrupts its session, and leaves every other task, the AI employee and the switch as they were", async () => {
    const dana = await w.staff("dana", "admin");
    const hired = await w.hire();
    const one = await w.give(hired, { title: "one" });
    w.runtime.script({ pause: true });
    await w.advance(one.id);
    const other = await w.give(hired, { title: "other" });
    w.runtime.script({ pause: true });
    await w.advance(other.id);

    assert.deepEqual(await stopTask(deps(), dana, one.id), { ok: true, ended: true });

    const stopped = await w.task(one.id);
    assert.deepEqual([stopped.state, stopped.stateReason], ["stopped", "stopped_by_person"]);
    assert.deepEqual(w.runtime.stopped, [stopped.sessionId]);
    assert.equal((await w.task(other.id)).state, "working");
    assert.equal(await w.settings(), null, "the stop switch is not touched");
    const [employee] = await w.db.select().from(w.schema.aiEmployees);
    assert.equal(employee.status, "on");
    // Nothing is deleted.
    assert.ok((await w.steps(one.id)).length > 0);
    assert.equal(w.runtime.deleted.length, 0);
  });

  it("keeps who stopped it and when, as an answered item that has reached the task", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "one" });
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    await stopTask(deps(), dana, task.id);

    const [word, ...more] = await words(task.id);
    assert.deepEqual(more, []);
    assert.deepEqual([word.state, word.raisedBy, word.ask, word.answeredBy], ["answered", "system", "A person stopped this task.", dana.userId]);
    assert.equal(word.answeredAt?.toISOString(), w.clock.now.toISOString());
    assert.ok(word.deliveredAt, "it reached the task");
  });

  it("ends a task that has not started, without opening a session", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "queued" });
    assert.deepEqual(await stopTask(deps(), dana, task.id), { ok: true, ended: true });
    const after = await w.task(task.id);
    assert.deepEqual([after.state, after.stateReason, after.sessionId], ["stopped", "stopped_by_person", null]);
    assert.deepEqual(w.runtime.stopped, []);
  });

  it("ends a task that is waiting for an answer, and takes its question out of the inbox", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "asking" });
    w.runtime.script(QUESTION, { pause: true });
    await w.advance(task.id);
    assert.equal((await w.task(task.id)).state, "waiting");

    assert.deepEqual(await stopTask(deps(), dana, task.id), { ok: true, ended: true });
    assert.equal((await w.task(task.id)).state, "stopped");
    const question = (await w.requests(task.id)).find((r) => r.raisedBy === "ai_employee");
    assert.equal(question?.state, "cancelled");
  });

  it("comes before an answer that was on its way, so the task does not carry on first", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "asking" });
    w.runtime.script(QUESTION, { pause: true });
    await w.advance(task.id);
    const question = (await w.requests(task.id)).find((r) => r.raisedBy === "ai_employee")!;
    // Answered, and nothing has looked at the task since.
    await w.answer(question.id, 0, dana.userId);
    w.pass(1);
    const sentBefore = (await w.content(task.id)).length;

    assert.deepEqual(await stopTask(deps(), dana, task.id), { ok: true, ended: true });
    const after = await w.task(task.id);
    assert.deepEqual([after.state, after.stateReason], ["stopped", "stopped_by_person"]);
    assert.equal((await w.content(task.id)).length, sentBefore, "the answer was not passed on");
    // Nothing is left on its way to a task that has ended.
    assert.deepEqual(
      (await w.requests(task.id)).filter((r) => r.state === "answered" && !r.deliveredAt),
      []
    );
  });

  it("stores the word when another call is working on the task, which then ends it at its next step", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "busy" });
    w.runtime.script({ pause: true });
    await w.advance(task.id);

    // The look at the task does nothing, as when another call holds it.
    const busy = { ...deps(), advance: async () => ({ did: "busy" }) };
    assert.deepEqual(await stopTask(busy, dana, task.id), { ok: true, ended: false });
    assert.equal((await w.task(task.id)).state, "working");

    // Pressed again while it is on its way: still one word.
    assert.deepEqual(await stopTask(busy, dana, task.id), { ok: true, ended: false });
    assert.equal((await words(task.id)).length, 1);

    // The call that was working on it looks again.
    assert.equal((await w.advance(task.id)).state, "stopped");
    assert.equal((await w.task(task.id)).stateReason, "stopped_by_person");
  });

  it("still stops the task if looking at it fails: the word is kept for the next look", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "fails" });
    const failing = {
      ...deps(),
      advance: async () => {
        throw new Error("the provider did not answer");
      },
    };
    const errors = console.error;
    console.error = () => {};
    try {
      assert.deepEqual(await stopTask(failing, dana, task.id), { ok: true, ended: false });
    } finally {
      console.error = errors;
    }
    assert.equal((await w.advance(task.id)).state, "stopped");
  });

  it("withdraws the word when the task ends another way first, so nothing says a person stopped it", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "everything stops" });
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    // Everything was stopped a moment ago, and this task has not been looked at since.
    await saveSettings(w.db, { stoppedAt: w.clock.now, stoppedBy: dana.userId, stopReason: null }, w.clock.now);

    assert.deepEqual(await stopTask(deps(), dana, task.id), { ok: true, ended: true });
    const after = await w.task(task.id);
    assert.deepEqual([after.state, after.stateReason], ["stopped", "stop_all"]);
    const [word, ...more] = await words(task.id);
    assert.deepEqual(more, []);
    assert.equal(word.state, "cancelled");
    assert.ok(word.deliveredAt);
  });

  it("withdraws the word when the task had ended in the moment before it was stored", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "finishing" });
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    // Another call finishes the task between the check and the word being stored: the look that follows finds it ended.
    const justEnded = {
      ...deps(),
      advance: async () => {
        await w.db.update(w.schema.aiTasks).set({ state: "done", stateReason: "verified", finishedAt: w.clock.now }).where(eq(w.schema.aiTasks.id, task.id));
        return { did: "ended" };
      },
    };
    assert.deepEqual(await stopTask(justEnded, dana, task.id), { ok: true, ended: true });
    assert.equal((await w.task(task.id)).state, "done");
    const [word] = await words(task.id);
    assert.equal(word.state, "cancelled");
    // A word that did reach its task is left as the record of who stopped it.
    const other = await w.give(await w.hire({ name: "Second" }), { title: "stopped by a person" });
    await stopTask(deps(), dana, other.id);
    const [kept] = await words(other.id);
    assert.equal(kept.state, "answered");
  });

  it("says so for a task that has ended or does not exist, and stores nothing", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "done" });
    w.runtime.script({ call: "submit_result", input: { summary: "Done." } });
    await w.advance(task.id);
    const before = (await w.task(task.id)).state;

    assert.deepEqual(await stopTask(deps(), dana, task.id), { ok: false, message: "That task has already ended." });
    assert.deepEqual(await stopTask(deps(), dana, "00000000-0000-4000-8000-000000000000"), { ok: false, message: "That task could not be found." });
    assert.equal((await w.task(task.id)).state, before);
    assert.deepEqual(await words(task.id), []);
  });

  it("stops a trial like any other task", async () => {
    const dana = await w.staff("dana", "admin");
    const task = await w.give(await w.hire(), { title: "trial" });
    await w.db.update(w.schema.aiTasks).set({ dryRun: true }).where(eq(w.schema.aiTasks.id, task.id));
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    assert.deepEqual(await stopTask(deps(), dana, task.id), { ok: true, ended: true });
    assert.equal((await w.task(task.id)).state, "stopped");
    // A trial tells the inbox nothing: the only item about it is the record of who stopped it.
    assert.deepEqual((await w.requests(task.id)).map((r) => r.trigger), [STOP_ASKED]);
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
