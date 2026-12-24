import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { AiSchedule } from "@/db/schema";
import { DUTIES, LEDGER_FEATURE } from "./config";
import { addDuty, dutiesOf, nextRun, removeDuty, scheduleProblem, scheduleWords, setDutyActive, startDueDuties, type DutyInput } from "./duties";
import { dutyTrigger, markRead } from "./requests";
import { saveSettings } from "./settings";
import { settle } from "./settle";
import { aiWorld } from "./testing/setup";
import { notStartedLine, requestTitle } from "./words";

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
let founder: string;
beforeEach(async () => {
  w = await aiWorld();
  founder = (await w.staff("Ama")).userId;
});

const at = (iso: string) => new Date(iso);
const MONDAY_7: AiSchedule = { every: "week", weekday: 1, time: "07:00" };
const REQUEST = "Check the public pages against the advertising rules and list what you find.";
/** The Monday after the day every test starts on, a minute after seven. */
const DUE = at("2026-12-28T07:01:00Z");

const deps = () => ({ db: w.db, now: w.ctx.now, runtimeName: w.runtime.name });
/** An AI employee whose tasks are a request in words. */
const reporter = (o: Parameters<W["hire"]>[0] = {}) => w.hire({ name: "Report writer", tools: { submit_result: "auto" }, ...o });
const add = (employeeId: string, o: Partial<DutyInput> = {}, by = founder) => addDuty(deps(), by, { employeeId, request: REQUEST, schedule: MONDAY_7, budgetCents: 300, ...o });
/** Set a duty that must be accepted, and return its id. */
async function duty(employeeId: string, o: Partial<DutyInput> = {}): Promise<string> {
  const saved = await add(employeeId, o);
  assert.ok(saved.ok, saved.ok ? "" : saved.message);
  return saved.dutyId;
}
const stored = async (id: string) => (await w.db.select().from(w.schema.aiDuties).where(eq(w.schema.aiDuties.id, id)))[0];
const tasksOf = (dutyId: string) => w.db.select().from(w.schema.aiTasks).where(eq(w.schema.aiTasks.dutyId, dutyId));
const told = (dutyId: string) => w.db.select().from(w.schema.aiRequests).where(eq(w.schema.aiRequests.trigger, dutyTrigger(dutyId)));
const start = () => startDueDuties(deps());

describe("when a schedule next comes round", () => {
  const weekly = (weekday: number, time = "07:00"): AiSchedule => ({ every: "week", weekday, time });
  const monthly = (day: number, time = "07:00"): AiSchedule => ({ every: "month", day, time });
  const next = (s: AiSchedule, after: string) => nextRun(s, at(after)).toISOString();

  it("is the next such weekday, at that time on a UK clock", () => {
    // Wednesday 23 December 2026, ten in the morning.
    assert.equal(next(weekly(1), "2026-12-23T10:00:00Z"), "2026-12-28T07:00:00.000Z");
    assert.equal(next(weekly(7), "2026-12-23T10:00:00Z"), "2026-12-27T07:00:00.000Z");
    assert.equal(next(weekly(4), "2026-12-23T10:00:00Z"), "2026-12-24T07:00:00.000Z");
  });

  it("is later the same day when the time has not come, and a week on once it has", () => {
    assert.equal(next(weekly(3, "10:00"), "2026-12-23T09:59:00Z"), "2026-12-23T10:00:00.000Z");
    assert.equal(next(weekly(3, "10:00"), "2026-12-23T10:00:00Z"), "2026-12-30T10:00:00.000Z");
    assert.equal(next(weekly(3, "10:00"), "2026-12-23T10:00:01Z"), "2026-12-30T10:00:00.000Z");
  });

  it("goes by the day in the UK, not the day in UTC", () => {
    // Half past midnight on a Monday in summer is still Sunday in UTC.
    assert.equal(next(weekly(1, "00:30"), "2027-06-20T12:00:00Z"), "2027-06-20T23:30:00.000Z");
    assert.equal(next(weekly(1, "00:30"), "2027-06-20T23:30:00Z"), "2027-06-27T23:30:00.000Z");
  });

  it("keeps the time on the clock when the clocks go forward", () => {
    // The clocks go forward on Sunday 28 March 2027.
    assert.equal(next(weekly(1), "2027-03-22T07:00:00Z"), "2027-03-29T06:00:00.000Z");
    assert.equal(next(weekly(1), "2027-03-29T06:00:00Z"), "2027-04-05T06:00:00.000Z");
    assert.equal(next(monthly(28), "2027-02-28T08:00:00Z"), "2027-03-28T06:00:00.000Z");
  });

  it("keeps the time on the clock when the clocks go back", () => {
    // The clocks go back on Sunday 31 October 2027.
    assert.equal(next(weekly(1), "2027-10-25T06:00:00Z"), "2027-11-01T07:00:00.000Z");
    assert.equal(next(monthly(1), "2027-10-01T06:00:00Z"), "2027-11-01T07:00:00.000Z");
  });

  it("runs once at a time the clocks skip, and once at a time they repeat", () => {
    // 01:30 does not happen on 28 March 2027: it runs an hour later that once, then at 01:30 again.
    assert.equal(next(weekly(7, "01:30"), "2027-03-21T01:30:00Z"), "2027-03-28T01:30:00.000Z");
    assert.equal(next(weekly(7, "01:30"), "2027-03-28T01:30:00Z"), "2027-04-04T00:30:00.000Z");
    // 01:30 happens twice on 31 October 2027: it runs at the second, and is not due again an hour later.
    assert.equal(next(weekly(7, "01:30"), "2027-10-24T00:30:00Z"), "2027-10-31T01:30:00.000Z");
    assert.equal(next(weekly(7, "01:30"), "2027-10-31T01:30:00Z"), "2027-11-07T01:30:00.000Z");
  });

  it("is that day of this month, or of the next once it has passed", () => {
    assert.equal(next(monthly(28), "2026-12-23T10:00:00Z"), "2026-12-28T07:00:00.000Z");
    assert.equal(next(monthly(23, "10:00"), "2026-12-23T10:00:00Z"), "2027-01-23T10:00:00.000Z");
    assert.equal(next(monthly(1), "2026-12-23T10:00:00Z"), "2027-01-01T07:00:00.000Z");
  });

  it("comes in every month, the shortest too", () => {
    assert.equal(next(monthly(28), "2027-01-31T23:00:00Z"), "2027-02-28T07:00:00.000Z");
    assert.equal(next(monthly(28), "2028-02-28T07:00:00Z"), "2028-03-28T06:00:00.000Z");
    // The last evening of a month in summer is already the next month in UTC an hour before midnight.
    assert.equal(next(monthly(1, "00:15"), "2027-06-30T22:00:00Z"), "2027-06-30T23:15:00.000Z");
  });

  it("lands on the same weekday and time, week after week, for two years", () => {
    const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", hour: "2-digit", minute: "2-digit" });
    let moment = at("2026-12-23T10:00:00Z");
    for (let week = 0; week < 104; week++) {
      const then = nextRun(weekly(5, "16:45"), moment);
      const gap = then.getTime() - moment.getTime();
      assert.ok(gap > 0 && gap <= 7 * 86_400_000 + 3_600_000, `week ${week}`);
      assert.equal(clock.format(then), "Friday 16:45");
      moment = then;
    }
  });

  it("is said in words", () => {
    assert.equal(scheduleWords(MONDAY_7), "Every week on Monday at 07:00");
    assert.equal(scheduleWords(weekly(7, "18:30")), "Every week on Sunday at 18:30");
    assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map((day) => scheduleWords(monthly(day)).slice(19)), ["1st at 07:00", "2nd at 07:00", "3rd at 07:00", "4th at 07:00", "11th at 07:00", "12th at 07:00", "13th at 07:00", "21st at 07:00", "22nd at 07:00", "23rd at 07:00", "28th at 07:00"]);
  });

  it("is refused when it is not a day and a time", () => {
    assert.equal(scheduleProblem(MONDAY_7), null);
    assert.equal(scheduleProblem(monthly(28, "23:59")), null);
    for (const bad of [weekly(0), weekly(8), weekly(1.5), weekly(Number.NaN)]) assert.equal(scheduleProblem(bad), "Choose a day of the week.");
    for (const bad of [monthly(0), monthly(29), monthly(31)]) assert.equal(scheduleProblem(bad), "Choose a day of the month from 1 to 28, so that it comes in every month.");
    for (const time of ["7:00", "24:00", "07:60", "7am", "", "07:00:00"]) assert.equal(scheduleProblem(weekly(1, time)), "Give the time in hours and minutes, like 07:00.");
    assert.equal(scheduleProblem({ every: "day", time: "07:00" } as unknown as AiSchedule), "Choose every week or every month.");
  });
});

describe("setting a regular duty", () => {
  it("keeps what to do, when, the limit and who set it, and runs nothing yet", async () => {
    const { employee } = await reporter();
    const id = await duty(employee.id, { request: `  ${REQUEST}\r\nKeep it to one page.  ` });
    const saved = await stored(id);
    assert.equal(saved.title, REQUEST);
    assert.deepEqual(saved.brief, { request: `${REQUEST}\nKeep it to one page.` });
    assert.deepEqual(saved.schedule, MONDAY_7);
    assert.deepEqual([saved.budgetCents, saved.active, saved.createdBy, saved.lastNote, saved.lastRunAt], [300, true, founder, null, null]);
    assert.equal(saved.nextRunAt.toISOString(), "2026-12-28T07:00:00.000Z");
    assert.deepEqual(await tasksOf(id), []);
    assert.deepEqual(await start(), []);
  });

  it("can be set for one that is paused or not switched on yet, and not for one switched off", async () => {
    assert.ok((await add((await reporter({ name: "Paused one", status: "paused" })).employee.id)).ok);
    assert.ok((await add((await reporter({ name: "New one", status: "draft" })).employee.id)).ok);
    assert.deepEqual(await add((await reporter({ name: "Old one", status: "off" })).employee.id), { ok: false, message: "Old one is switched off, so it cannot be given a regular duty." });
  });

  it("refuses an AI employee that takes the blog's own brief", async () => {
    const { employee } = await w.hire({ tools: { file_blog_draft: "auto", submit_result: "auto" } });
    assert.deepEqual(await add(employee.id), { ok: false, message: "A blog draft needs its own brief each time, so it cannot repeat." });
  });

  it("refuses a request that holds personal details, and saves nothing", async () => {
    const { employee } = await reporter();
    const refused = await add(employee.id, { request: "Send the weekly figures to kofi.mensah@elsewhere.test every Monday." });
    assert.ok(!refused.ok);
    assert.match(refused.message, /^Nothing was saved: the text includes .+\. AI employees never receive details about clients or anyone else\./);
    assert.equal((await dutiesOf(w.db, employee.id)).length, 0);
  });

  it("refuses a request too short or too long to be a task", async () => {
    const { employee } = await reporter();
    assert.deepEqual(await add(employee.id, { request: "  Report " }), { ok: false, message: "Say what you want done each time." });
    assert.deepEqual(await add(employee.id, { request: "word ".repeat(401) }), { ok: false, message: "Keep the request under 2,000 characters." });
  });

  it("refuses a spending limit a task could not be given", async () => {
    const { employee } = await reporter();
    for (const budgetCents of [99, 1001, 250.5, Number.NaN]) assert.deepEqual(await add(employee.id, { budgetCents }), { ok: false, message: "Set a spending limit between $1 and $10." });
    assert.ok((await add(employee.id, { budgetCents: 100 })).ok);
    assert.ok((await add(employee.id, { budgetCents: 1000 })).ok);
  });

  it("refuses a schedule that is not one", async () => {
    const { employee } = await reporter();
    assert.deepEqual(await add(employee.id, { schedule: { every: "week", weekday: 9, time: "07:00" } }), { ok: false, message: "Choose a day of the week." });
    assert.deepEqual(await add(employee.id, { schedule: { every: "month", day: 31, time: "07:00" } }), { ok: false, message: "Choose a day of the month from 1 to 28, so that it comes in every month." });
  });

  it("refuses more than one AI employee may have", async () => {
    const { employee } = await reporter();
    for (let n = 0; n < DUTIES.perEmployee; n++) await duty(employee.id);
    assert.deepEqual(await add(employee.id), { ok: false, message: `Report writer already has ${DUTIES.perEmployee} regular duties, which is the most one AI employee may have. Remove one first.` });
  });

  it("refuses an AI employee that is not there", async () => {
    assert.deepEqual(await add("00000000-0000-4000-8000-000000000000"), { ok: false, message: "That AI employee could not be found." });
  });
});

describe("starting the duties that are due", () => {
  it("gives one task, in the name of the person who set it, and moves on a week", async () => {
    const { employee, version } = await reporter();
    const id = await duty(employee.id);
    w.clock.now = at("2026-12-28T06:59:00Z");
    assert.deepEqual(await start(), [], "not before its time");

    w.clock.now = DUE;
    const started = await start();
    const [task] = await tasksOf(id);
    assert.deepEqual(started, [task.id]);
    assert.deepEqual(
      { employeeId: task.employeeId, versionId: task.versionId, setBy: task.setBy, title: task.title, brief: task.brief, budgetCents: task.budgetCents, state: task.state, dryRun: task.dryRun, runtime: task.runtime },
      { employeeId: employee.id, versionId: version.id, setBy: founder, title: REQUEST, brief: { request: REQUEST }, budgetCents: 300, state: "queued", dryRun: false, runtime: "scripted" }
    );
    const after = await stored(id);
    assert.equal(after.nextRunAt.toISOString(), "2027-01-04T07:00:00.000Z");
    assert.deepEqual([after.lastRunAt?.toISOString(), after.lastNote], [DUE.toISOString(), null]);
    assert.deepEqual(await told(id), [], "nobody is told about a run that started");

    w.pass(5);
    assert.deepEqual(await start(), [], "and not again five minutes later");
    assert.equal((await tasksOf(id)).length, 1);
  });

  it("runs once when it is weeks late, then waits for the next date", async () => {
    const id = await duty((await reporter()).employee.id);
    w.clock.now = at("2027-01-20T12:00:00Z");
    assert.equal((await start()).length, 1);
    assert.equal((await stored(id)).nextRunAt.toISOString(), "2027-01-25T07:00:00.000Z");
    assert.deepEqual(await start(), []);
    assert.equal((await tasksOf(id)).length, 1);
  });

  it("starts once when the scheduled job runs twice at the same moment", async () => {
    const id = await duty((await reporter()).employee.id);
    w.clock.now = DUE;
    const runs = await Promise.all([start(), start(), start()]);
    assert.equal(runs.flat().length, 1);
    assert.equal((await tasksOf(id)).length, 1);
    assert.equal((await stored(id)).lastNote, null);
  });

  it("leaves a paused duty alone, and a resumed one waits for its next date", async () => {
    const id = await duty((await reporter()).employee.id);
    assert.ok((await setDutyActive(deps(), id, false)).ok);
    w.clock.now = at("2027-01-06T09:00:00Z");
    assert.deepEqual(await start(), []);
    assert.equal((await stored(id)).nextRunAt.toISOString(), "2026-12-28T07:00:00.000Z");

    assert.ok((await setDutyActive(deps(), id, true)).ok);
    assert.equal((await stored(id)).nextRunAt.toISOString(), "2027-01-11T07:00:00.000Z");
    assert.deepEqual(await start(), [], "what it missed while paused is not run");
    assert.deepEqual(await setDutyActive(deps(), "00000000-0000-4000-8000-000000000000", true), { ok: false, message: "That regular duty could not be found." });
  });

  it("starts a few in one run, and the rest in the next", async () => {
    const one = await reporter({ name: "First" });
    const two = await reporter({ name: "Second" });
    for (let n = 0; n < DUTIES.perRun + 1; n++) await duty((n % 2 ? one : two).employee.id, { budgetCents: 100 });
    w.clock.now = DUE;
    assert.equal((await start()).length, DUTIES.perRun);
    assert.equal((await start()).length, 1);
    assert.equal((await start()).length, 0);
  });

  it("keeps the tasks it gave when it is removed", async () => {
    const id = await duty((await reporter()).employee.id);
    w.clock.now = DUE;
    const [taskId] = await start();
    assert.ok((await removeDuty(deps(), id)).ok);
    assert.equal(await stored(id), undefined);
    assert.equal((await w.task(taskId)).dutyId, null);
    assert.deepEqual(await removeDuty(deps(), id), { ok: false, message: "That regular duty could not be found." });
  });
});

describe("a duty that cannot start", () => {
  /** Run what is due on the Monday, and check the duty did not start, says why, and has moved on. */
  async function refused(id: string, why: string) {
    w.clock.now = DUE;
    assert.deepEqual(await start(), []);
    assert.deepEqual(await tasksOf(id), []);
    const after = await stored(id);
    assert.deepEqual([after.lastNote, after.lastRunAt?.toISOString(), after.nextRunAt.toISOString()], [why, DUE.toISOString(), "2027-01-04T07:00:00.000Z"]);
    w.pass(5);
    assert.deepEqual(await start(), [], "it is not tried again until its next date");
    const items = await told(id);
    assert.equal(items.length, 1);
    return items[0];
  }

  it("says so when every AI employee is stopped", async () => {
    const id = await duty((await reporter()).employee.id);
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    const item = await refused(id, "stopped");
    assert.equal(item.ask, `The regular duty “${REQUEST}” did not start on 28 Dec: all AI employees were stopped. It is due again on Mon 4 Jan, 07:00.`);
  });

  it("says so when its AI employee is paused", async () => {
    const { employee } = await reporter();
    const id = await duty(employee.id);
    await w.db.update(w.schema.aiEmployees).set({ status: "paused" }).where(eq(w.schema.aiEmployees.id, employee.id));
    const item = await refused(id, "not_on");
    assert.match(item.ask, /did not start on 28 Dec: Report writer was not switched on\. It is due again/);
  });

  it("says so when its AI employee has had its tasks for the week", async () => {
    const hired = await reporter();
    const id = await duty(hired.employee.id);
    await w.db.update(w.schema.aiEmployees).set({ weeklyItemLimit: 1 }).where(eq(w.schema.aiEmployees.id, hired.employee.id));
    w.clock.now = at("2026-12-27T09:00:00Z");
    await w.give(hired, { title: "Given by hand" });
    const item = await refused(id, "weekly_limit");
    assert.match(item.ask, /Report writer had already been given as many tasks as it may have in seven days\./);
  });

  it("says so when its AI employee has too little left of the month's spending limit", async () => {
    const id = await duty((await reporter({ monthlyBudgetCents: 200 })).employee.id);
    const item = await refused(id, "employee_limit");
    assert.match(item.ask, /Report writer had not enough left of this month's spending limit\./);
  });

  it("says so when the team has too little left of the month's spending limit", async () => {
    const id = await duty((await reporter()).employee.id);
    await w.db.insert(w.schema.aiUsage).values({ feature: LEDGER_FEATURE, provider: "anthropic", model: "m", costMicroUsd: 3_900 * 10_000, outcome: "ok", createdAt: at("2026-12-28T06:00:00Z") });
    const item = await refused(id, "team_limit");
    assert.match(item.ask, /the AI team had not enough left of this month's spending limit\./);
  });

  it("says so when the person who set it has been suspended", async () => {
    const id = await duty((await reporter()).employee.id);
    await w.db.update(w.schema.users).set({ status: "suspended" }).where(eq(w.schema.users.id, founder));
    const item = await refused(id, "no_person");
    assert.match(item.ask, /the person who set it has left, or may no longer give tasks to AI employees\./);
  });

  it("says so when the person who set it may no longer give tasks, or is gone", async () => {
    const hired = await reporter();
    const moved = await duty(hired.employee.id);
    const gone = await duty(hired.employee.id);
    await w.db.update(w.schema.users).set({ role: "practitioner" }).where(eq(w.schema.users.id, founder));
    await w.db.update(w.schema.aiDuties).set({ createdBy: null }).where(eq(w.schema.aiDuties.id, gone));
    w.clock.now = DUE;
    assert.deepEqual(await start(), []);
    assert.deepEqual([(await stored(moved)).lastNote, (await stored(gone)).lastNote], ["no_person", "no_person"]);
    assert.equal((await w.db.select().from(w.schema.aiTasks)).length, 0);
  });

  it("says it was cut off when something fails once it is claimed, and still starts the others", async (t) => {
    const hired = await reporter();
    const first = await duty(hired.employee.id);
    const second = await duty(hired.employee.id, { schedule: { every: "week", weekday: 1, time: "07:01" } });
    t.mock.method(console, "error", () => undefined);
    // Giving a task begins by reading the clock: the first reading fails, as a lost connection would.
    let readings = 0;
    const now = () => {
      if (readings++ === 0) throw new Error("the connection was lost");
      return DUE;
    };
    const started = await startDueDuties({ db: w.db, now, runtimeName: "scripted" }, DUE);
    assert.equal(started.length, 1);
    assert.equal((await tasksOf(second)).length, 1);
    const after = await stored(first);
    assert.deepEqual([after.lastNote, after.nextRunAt.toISOString(), (await tasksOf(first)).length], ["interrupted", "2027-01-04T07:00:00.000Z", 0]);
    assert.match((await told(first))[0].ask, /did not start on 28 Dec: the system was cut off before it could start it\./);
  });

  it("puts one item in the inbox, and no second while that one is unread", async () => {
    const hired = await reporter();
    const id = await duty(hired.employee.id);
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);

    w.clock.now = DUE;
    await start();
    const [item] = await told(id);
    assert.deepEqual(
      { taskId: item.taskId, employeeId: item.employeeId, kind: item.kind, raisedBy: item.raisedBy, state: item.state, options: item.options, ifNoAnswer: item.ifNoAnswer, forDeveloper: item.forDeveloper },
      { taskId: null, employeeId: hired.employee.id, kind: "blocked", raisedBy: "system", state: "open", options: [], ifNoAnswer: "nothing", forDeveloper: false }
    );
    assert.equal(requestTitle(item, "Report writer"), "A regular duty did not start");

    w.clock.now = at("2027-01-04T07:01:00Z");
    await start();
    assert.equal((await told(id)).length, 1, "a second miss adds nothing while the first is unread");
    assert.equal((await stored(id)).lastRunAt?.toISOString(), "2027-01-04T07:01:00.000Z");

    assert.ok(await markRead(w.db, w.clock.now, item.id, founder));
    w.clock.now = at("2027-01-11T07:01:00Z");
    await start();
    const items = await told(id);
    assert.equal(items.length, 2, "once it has been read, the next miss is told");
    assert.match(items.find((i) => i.state === "open")!.ask, /did not start on 11 Jan: all AI employees were stopped\. It is due again on Mon 18 Jan, 07:00\.$/);
  });

  it("tells each duty's own miss apart", async () => {
    const hired = await reporter();
    const first = await duty(hired.employee.id);
    const second = await duty(hired.employee.id, { request: "List the pages that changed this week." });
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    w.clock.now = DUE;
    await start();
    assert.equal((await told(first)).length, 1);
    assert.match((await told(second))[0].ask, /^The regular duty “List the pages that changed this week\.” did not start/);
  });

  it("starts again at its next date once what stopped it is put right", async () => {
    const id = await duty((await reporter()).employee.id);
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    await refused(id, "stopped");
    await saveSettings(w.db, { stoppedAt: null }, w.clock.now);
    w.clock.now = at("2027-01-04T07:00:00Z");
    assert.equal((await start()).length, 1);
    assert.equal((await stored(id)).lastNote, null);
  });
});

describe("an AI employee's regular duties, as its page reads them", () => {
  it("lists each with who set it, when it is next due and the last task it gave", async () => {
    const hired = await reporter();
    const first = await duty(hired.employee.id);
    w.pass(1);
    const second = await duty(hired.employee.id, { request: "Summarise the month.", schedule: { every: "month", day: 1, time: "08:30" }, budgetCents: 500 });
    await reporter({ name: "Someone else" }).then((other) => duty(other.employee.id));
    w.clock.now = DUE;
    const [taskId] = await start();

    const rows = await dutiesOf(w.db, hired.employee.id);
    assert.deepEqual(
      rows.map((r) => [r.id, r.title, r.employee, r.setBy, r.setById, r.budgetCents, r.active, r.lastNote]),
      [
        [first, REQUEST, "Report writer", "Ama", founder, 300, true, null],
        [second, "Summarise the month.", "Report writer", "Ama", founder, 500, true, null],
      ]
    );
    assert.deepEqual(rows[0].lastTask, { id: taskId, state: "queued", createdAt: DUE });
    assert.equal(rows[1].lastTask, null);
    assert.equal(rows[1].nextRunAt.toISOString(), "2027-01-01T08:30:00.000Z");
    assert.equal(notStartedLine(rows[0], rows[0].employee), null);
  });

  it("says in words why the last run did not start", async () => {
    const hired = await reporter({ monthlyBudgetCents: 200 });
    await duty(hired.employee.id);
    w.clock.now = DUE;
    await start();
    const [row] = await dutiesOf(w.db, hired.employee.id);
    assert.equal(notStartedLine(row, row.employee), "It did not start on 28 Dec: Report writer had not enough left of this month's spending limit.");
    assert.equal(notStartedLine({ lastNote: "no_person", lastRunAt: DUE }, "Report writer"), "It did not start on 28 Dec: the person who set it has left, or may no longer give tasks to AI employees. It will not start until someone who may give tasks removes it and adds it again in their own name.");
    assert.equal(notStartedLine({ lastNote: "a code from the future", lastRunAt: null }, "Report writer"), "It did not start: the system could not start it.");
  });

  it("takes a task given at the last run as proof that it started", async () => {
    const hired = await reporter();
    const id = await duty(hired.employee.id);
    w.clock.now = DUE;
    await start();
    // The run was cut off after the task was stored and before that was recorded.
    await w.db.update(w.schema.aiDuties).set({ lastNote: "interrupted" }).where(eq(w.schema.aiDuties.id, id));
    assert.equal((await dutiesOf(w.db, hired.employee.id))[0].lastNote, null);
  });
});

describe("the scheduled job and regular duties", () => {
  it("starts a due duty and sets its task going in the same run", async () => {
    const id = await duty((await reporter()).employee.id);
    w.clock.now = DUE;
    w.runtime.script({ pause: true });
    const result = await settle(w.ctx);
    assert.ok(!("skipped" in result));
    assert.deepEqual([result.duties, result.advanced], [1, 1]);
    const [task] = await tasksOf(id);
    assert.equal(task.state, "working");

    w.pass(5);
    const again = await settle(w.ctx);
    assert.ok(!("skipped" in again));
    assert.equal(again.duties, 0);
    assert.equal((await tasksOf(id)).length, 1);
  });

  it("starts nothing while the feature is switched off, and the duty stays due", async () => {
    const id = await duty((await reporter()).employee.id);
    w.clock.now = DUE;
    w.switches.enabled = false;
    assert.deepEqual(await settle(w.ctx), { skipped: "off" });
    assert.deepEqual([(await stored(id)).nextRunAt.toISOString(), (await tasksOf(id)).length], ["2026-12-28T07:00:00.000Z", 0]);
  });

  it("starts nothing while every AI employee is stopped, and says so", async () => {
    const id = await duty((await reporter()).employee.id);
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    w.clock.now = DUE;
    const result = await settle(w.ctx);
    assert.ok(!("skipped" in result));
    assert.equal(result.duties, 0);
    assert.deepEqual([(await stored(id)).lastNote, (await tasksOf(id)).length, (await told(id)).length], ["stopped", 0, 1]);
  });
});
