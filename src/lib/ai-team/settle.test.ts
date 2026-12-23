import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { LEDGER_FEATURE } from "./config";
import { RuntimeError } from "./runtime/types";
import { saveSettings } from "./settings";
import { settle } from "./settle";
import { aiWorld } from "./testing/setup";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
beforeEach(async () => {
  w = await aiWorld();
});

const DAY = 24 * 60;
const spend = (cents: number, at = w.clock.now) => w.db.insert(w.schema.aiUsage).values({ feature: LEDGER_FEATURE, provider: "anthropic", model: "m", costMicroUsd: cents * 10_000, outcome: "ok", createdAt: at });
const run = async () => {
  const result = await settle(w.ctx);
  assert.ok(!("skipped" in result));
  return result;
};

/** A task that has run to its end. */
async function finished(title = "done") {
  const task = await w.give(await w.hire({ name: title }), { title });
  w.runtime.script({ say: "Here it is." }, { call: "submit_result", input: { summary: "Done." } });
  await w.advance(task.id);
  return w.task(task.id);
}

describe("the scheduled job", () => {
  it("does nothing while the feature is switched off", async () => {
    const task = await w.give(await w.hire());
    w.pass(10);
    w.switches.enabled = false;
    assert.deepEqual(await settle(w.ctx), { skipped: "off" });
    assert.equal((await w.task(task.id)).state, "queued");
  });

  it("picks up any unfinished task nobody has touched for two minutes, and leaves fresh ones", async () => {
    const hired = await w.hire();
    const stale = await w.give(hired, { title: "stale" });
    w.pass(3);
    const fresh = await w.give(hired, { title: "fresh" });
    w.runtime.script({ pause: true });

    assert.equal((await run()).advanced, 1);
    assert.equal((await w.task(stale.id)).state, "working");
    assert.equal((await w.task(fresh.id)).state, "queued");
  });

  it("ends unfinished tasks once the stop switch is on", async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    w.pass(3);
    await run();
    assert.equal((await w.task(task.id)).state, "stopped");
  });

  it("applies the default when a request's deadline passes", async () => {
    const task = await w.give(await w.hire({ taskBudgetCents: 500 }));
    w.runtime.script({ say: "Half.", costCents: 500 }, { say: "Rest." });
    await w.advance(task.id);
    assert.equal((await w.task(task.id)).state, "waiting");
    w.pass(3 * DAY + 1);
    await run();
    const after = await w.task(task.id);
    assert.deepEqual([after.state, after.stateReason], ["stopped", "no_answer"]);
  });
});

describe("a task that has gone quiet", () => {
  const quiet = async () => {
    const task = await w.give(await w.hire());
    w.runtime.script({ pause: true });
    await w.advance(task.id);
    return task;
  };

  it("asks a person to look after half an hour, once", async () => {
    const task = await quiet();
    w.pass(29);
    assert.equal((await run()).stalled, 0);
    // Looking at a session that reports nothing new does not count as activity.
    w.pass(2);
    assert.equal((await run()).stalled, 1);
    w.pass(5);
    assert.equal((await run()).stalled, 0);

    const [request] = await w.requests(task.id);
    assert.equal((await w.requests(task.id)).length, 1);
    assert.equal(request.trigger, "stalled");
    assert.equal(request.ask, "This task has shown no activity for 30 minutes.");
    assert.deepEqual(request.options, [
      { label: "Keep waiting", means: "continue" },
      { label: "Stop the task", means: "stop" },
    ]);
    assert.equal((await w.task(task.id)).state, "working");
  });

  it("keeps waiting, or stops, as the person chooses", async () => {
    const waiting = await quiet();
    w.pass(31);
    await run();
    await w.answer((await w.requests(waiting.id))[0].id, 0);
    await w.advance(waiting.id);
    assert.equal((await w.task(waiting.id)).state, "working");
    w.pass(29);
    assert.equal((await run()).stalled, 0, "the half hour started again");
    w.pass(2);
    assert.equal((await run()).stalled, 1);

    await w.answer((await w.requests(waiting.id))[1].id, 1);
    await w.advance(waiting.id);
    const after = await w.task(waiting.id);
    assert.deepEqual([after.state, after.stateReason], ["stopped", "stopped_by_person"]);
  });

  it("is stopped when nobody answers in three days", async () => {
    const task = await quiet();
    w.pass(31);
    await run();
    w.pass(3 * DAY + 1);
    await run();
    const after = await w.task(task.id);
    assert.deepEqual([after.state, after.stateReason], ["stopped", "no_answer"]);
  });
});

describe("keeping and deleting", () => {
  it("deletes the provider's copy of a session seven days after the task finished, not before", async () => {
    const task = await finished();
    w.pass(7 * DAY - 1);
    assert.equal((await run()).sessionsDeleted, 0);
    assert.deepEqual(w.runtime.deleted, []);

    w.pass(1);
    assert.equal((await run()).sessionsDeleted, 1);
    assert.deepEqual(w.runtime.deleted, [task.sessionId]);
    assert.equal((await w.task(task.id)).remoteDeletedAt?.toISOString(), w.clock.now.toISOString());

    w.pass(DAY);
    assert.equal((await run()).sessionsDeleted, 0, "it is not asked for twice");
  });

  it("tries again next time when a deletion fails", async () => {
    const task = await finished();
    w.pass(7 * DAY);
    w.runtime.failNext = { on: "deleteSession", error: new RuntimeError("still running", false) };
    assert.equal((await run()).sessionsDeleted, 0);
    assert.equal((await w.task(task.id)).remoteDeletedAt, null);
    assert.equal((await run()).sessionsDeleted, 1);
  });

  it("deletes what was sent and received thirty days after the task finished, and keeps the log of actions", async () => {
    const task = await finished();
    const steps = (await w.steps(task.id)).length;
    assert.ok((await w.content(task.id)).length >= 3);

    w.pass(30 * DAY - 1);
    assert.equal((await run()).contentDeleted, 0);
    w.pass(1);
    assert.ok((await run()).contentDeleted >= 3);
    assert.deepEqual(await w.content(task.id), []);
    assert.equal((await w.steps(task.id)).length, steps);
    assert.equal((await w.task(task.id)).state, "not_confirmed");
  });

  it("forgets handled webhook ids after a week", async () => {
    await w.db.insert(w.schema.aiWebhookEvents).values([
      { id: "evt_old", type: "session.status_idled", receivedAt: new Date(w.clock.now.getTime() - 8 * DAY * 60_000) },
      { id: "evt_new", type: "session.status_idled", receivedAt: new Date(w.clock.now.getTime() - 6 * DAY * 60_000) },
    ]);
    await run();
    assert.deepEqual((await w.db.select().from(w.schema.aiWebhookEvents)).map((e) => e.id), ["evt_new"]);
  });

  it("deletes a session at the provider that belongs to no task and is more than a day old", async () => {
    const task = await finished();
    const lost = w.runtime.orphan(new Date(w.clock.now.getTime() - 2 * DAY * 60_000));
    const recent = w.runtime.orphan(new Date(w.clock.now.getTime() - 60 * 60_000));
    w.pass(DAY + 1);
    // By now the task's own session is over a day old too, and must be left alone.
    const kept = w.runtime.orphan(w.clock.now);

    assert.equal((await run()).orphansDeleted, 2);
    assert.deepEqual(w.runtime.deleted.sort(), [lost, recent].sort());
    assert.ok(w.runtime.sessions.has(task.sessionId!));
    assert.ok(w.runtime.sessions.has(kept));
  });

  it("carries on with the rest when one part fails", async () => {
    const task = await finished();
    w.pass(30 * DAY);
    w.runtime.failNext = { on: "listSessions", error: new RuntimeError("away", false) };
    const result = await run();
    assert.equal(result.orphansDeleted, 0);
    assert.equal(result.sessionsDeleted, 1);
    assert.deepEqual(await w.content(task.id), []);
    assert.equal((await w.settings())?.housekeptAt ?? null, null, "a clear-out that failed is not counted as done");
  });

  it("does its clear-out once a day, and tries again the next time when it failed", async () => {
    const first = w.runtime.orphan(new Date(w.clock.now.getTime() - 2 * DAY * 60_000));
    w.runtime.failNext = { on: "listSessions", error: new RuntimeError("away", false) };
    assert.equal((await run()).orphansDeleted, 0);
    w.pass(5);
    assert.equal((await run()).orphansDeleted, 1, "five minutes later it tries again");
    assert.deepEqual(w.runtime.deleted, [first]);

    const second = w.runtime.orphan(new Date(w.clock.now.getTime() - 2 * DAY * 60_000));
    w.pass(DAY - 1);
    assert.equal((await run()).orphansDeleted, 0, "not again within the day");
    w.pass(1);
    assert.equal((await run()).orphansDeleted, 1);
    assert.deepEqual(w.runtime.deleted, [first, second]);
  });
});

describe("the team's spending this month", () => {
  it("is told once at 80% of the limit and once at all of it, then again the next month", async () => {
    await saveSettings(w.db, { teamMonthlyCapCents: 4000 }, w.clock.now);
    await spend(3100);
    assert.equal((await run()).warned, null);

    await spend(200);
    assert.equal((await run()).warned, "warn");
    assert.equal((await run()).warned, null);
    assert.deepEqual(w.notices, [{ kind: "spend", level: "warn", spentMicroUsd: 33_000_000, capCents: 4000 }]);

    await spend(800);
    assert.equal((await run()).warned, "stop");
    assert.equal((await run()).warned, null);
    assert.deepEqual(w.notices.map((n) => n.level), ["warn", "stop"]);

    // January: December's spending no longer counts, and the warnings start again.
    w.clock.now = new Date("2027-01-02T10:00:00Z");
    assert.equal((await run()).warned, null);
    await spend(3300);
    assert.equal((await run()).warned, "warn");
  });

  it("goes straight to the limit when it is passed in one go", async () => {
    await spend(4100);
    assert.equal((await run()).warned, "stop");
    assert.deepEqual(w.notices.map((n) => n.level), ["stop"]);
    const hired = await w.hire();
    const task = await w.give(hired);
    assert.equal((await w.advance(task.id)).state, "failed");
    assert.equal((await w.db.select().from(w.schema.aiTasks).where(eq(w.schema.aiTasks.id, task.id)))[0].stateReason, "team_limit");
  });
});
