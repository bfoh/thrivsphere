import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { WITHHELD, handedFigures, mayReadRequest, mayReadWords, requestAccess, setterOf } from "./figures-access";
import { raiseQuestion, raiseSystemRequest } from "./requests";
import { aiWorld } from "./testing/setup";

/**
 * Who may read what an AI employee wrote about a task that was handed figures about the business:
 * its question in the inbox, and a rule it proposed. The people here are made up.
 */
type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
beforeEach(async () => {
  w = await aiWorld();
});

const QUESTION = { kind: "question" as const, ask: "Takings were 4,120 pounds. Should the summary say so?", tried: null, options: ["Yes, say 4,120", "No"], recommended: 0 };

/** A task given by one person, which was or was not handed the business's totals, with a question from the AI employee and a notice from the system. */
async function asked(setBy: string, o: { figures: boolean }) {
  const task = await w.give(await w.hire({ name: `Report writer ${o.figures ? "with" : "without"} figures` }), { title: "The monthly summary", setBy });
  await w.db.insert(w.schema.aiTaskSteps).values({ taskId: task.id, kind: "tool", tool: o.figures ? "get_business_totals" : "list_post_titles", outcome: "ok", detail: "ok" });
  const questionId = (await raiseQuestion(w.db, w.clock.now, task, QUESTION))!;
  await raiseSystemRequest(w.db, w.clock.now, task, { trigger: "stalled" });
  const notice = (await w.requests(task.id)).find((r) => r.raisedBy === "system")!;
  return { task, questionId, noticeId: notice.id };
}

describe("who may read an AI employee's words about a task that was handed business figures", () => {
  it("the person who gave the task and whoever may manage the AI team, and nobody else", () => {
    const of = { handedFigures: true, setBy: "dana" };
    assert.equal(mayReadWords(of, { userId: "dana", mayManage: false }), true, "the person who gave it");
    assert.equal(mayReadWords(of, { userId: "ama", mayManage: true }), true, "the founder");
    assert.equal(mayReadWords(of, { userId: "eli", mayManage: false }), false, "another admin");
    // Given by nobody still on the staff: nobody but the founder.
    assert.equal(mayReadWords({ handedFigures: true, setBy: null }, { userId: "eli", mayManage: false }), false);
  });

  it("anyone, for a task that was handed none", () => {
    assert.equal(mayReadWords({ handedFigures: false, setBy: "dana" }, { userId: "eli", mayManage: false }), true);
    assert.equal(mayReadWords({ handedFigures: false, setBy: null }, { userId: "eli", mayManage: false }), true);
  });

  it("tells a person what they are not shown without any of the AI employee's words", () => {
    for (const words of Object.values(WITHHELD)) assert.doesNotMatch(words, /4,120|Takings/);
    assert.match(WITHHELD.ask, /Only the person who gave the task, or the founder/);
  });
});

describe("an inbox item", () => {
  it("is known for what decides who may read it: who wrote it, who gave the task, and whether the task was handed figures", async () => {
    const dana = await w.staff("dana", "admin");
    const withFigures = await asked(dana.userId, { figures: true });
    const without = await asked(dana.userId, { figures: false });

    assert.deepEqual(await requestAccess(w.db, withFigures.questionId), { byAi: true, handedFigures: true, setBy: dana.userId });
    assert.deepEqual(await requestAccess(w.db, withFigures.noticeId), { byAi: false, handedFigures: true, setBy: dana.userId });
    assert.deepEqual(await requestAccess(w.db, without.questionId), { byAi: true, handedFigures: false, setBy: dana.userId });
    assert.equal(await requestAccess(w.db, "00000000-0000-4000-8000-000000000000"), null);
  });

  it("is read by the person who gave the task and the founder when it is the AI employee's question about a task with figures", async () => {
    const dana = await w.staff("dana", "admin");
    const eli = await w.staff("eli", "admin");
    const ama = await w.staff("ama", "founder");
    const { questionId, noticeId } = await asked(dana.userId, { figures: true });
    const as = (who: { userId: string }, mayManage = false) => ({ userId: who.userId, mayManage });

    assert.equal(await mayReadRequest(w.db, questionId, as(dana)), true);
    assert.equal(await mayReadRequest(w.db, questionId, as(ama, true)), true);
    assert.equal(await mayReadRequest(w.db, questionId, as(eli)), false);
    // What the system wrote about the same task holds no figure: anyone may read it.
    assert.equal(await mayReadRequest(w.db, noticeId, as(eli)), true);
  });

  it("is read by anyone when the task was handed no figures", async () => {
    const dana = await w.staff("dana", "admin");
    const eli = await w.staff("eli", "admin");
    const { questionId } = await asked(dana.userId, { figures: false });
    assert.equal(await mayReadRequest(w.db, questionId, { userId: eli.userId, mayManage: false }), true);
  });

  it("counts a step that was refused or failed as well: the figures may have been handed over before", async () => {
    const dana = await w.staff("dana", "admin");
    const eli = await w.staff("eli", "admin");
    const task = await w.give(await w.hire(), { setBy: dana.userId });
    await w.db.insert(w.schema.aiTaskSteps).values({ taskId: task.id, kind: "tool", tool: "file_summary", outcome: "refused", detail: "summary_refused" });
    const questionId = (await raiseQuestion(w.db, w.clock.now, task, QUESTION))!;
    assert.equal(await mayReadRequest(w.db, questionId, { userId: eli.userId, mayManage: false }), false);
  });
});

describe("the columns that say it", () => {
  it("read the right task in a query on one table, where columns are written bare", async () => {
    const dana = await w.staff("dana", "admin");
    const withFigures = await asked(dana.userId, { figures: true });
    const without = await asked(dana.userId, { figures: false });
    const { aiLessons, aiTasks } = w.schema;
    for (const { task } of [withFigures, without]) {
      await w.db.insert(aiLessons).values({ employeeId: task.employeeId, kind: "rule", title: "A rule", body: "Say only more or fewer.", proposedBy: "ai_employee", sourceTaskId: task.id });
    }
    await w.db.insert(aiLessons).values({ kind: "rule", title: "No task", body: "Added by a person.", proposedBy: "person" });

    // The lessons alone, as Training reads them.
    const lessons = await w.db.select({ sourceTaskId: aiLessons.sourceTaskId, setBy: setterOf(aiLessons.sourceTaskId), figures: handedFigures(aiLessons.sourceTaskId) }).from(aiLessons);
    const of = (taskId: string | null) => lessons.find((l) => l.sourceTaskId === taskId);
    assert.deepEqual([of(withFigures.task.id)?.setBy, of(withFigures.task.id)?.figures], [dana.userId, true]);
    assert.deepEqual([of(without.task.id)?.setBy, of(without.task.id)?.figures], [dana.userId, false]);
    assert.deepEqual([of(null)?.setBy, of(null)?.figures], [null, false]);

    // The tasks alone.
    const tasks = await w.db.select({ id: aiTasks.id, figures: handedFigures(aiTasks.id) }).from(aiTasks);
    assert.equal(tasks.find((t) => t.id === withFigures.task.id)?.figures, true);
    assert.equal(tasks.find((t) => t.id === without.task.id)?.figures, false);

    // And joined, as the inbox reads them.
    const { aiRequests } = w.schema;
    const joined = await w.db.select({ id: aiRequests.id, figures: handedFigures(aiTasks.id) }).from(aiRequests).leftJoin(aiTasks, eq(aiTasks.id, aiRequests.taskId));
    assert.equal(joined.find((r) => r.id === withFigures.questionId)?.figures, true);
    assert.equal(joined.find((r) => r.id === without.questionId)?.figures, false);
  });
});
