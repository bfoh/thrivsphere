import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { aiEmployeeVersions, aiRequests, aiTaskSteps, aiTasks, aiTestCases, aiTestRuns, aiUsage, type AiTestCheck } from "@/db/schema";
import { taskTitle } from "../brief";
import type { Db, Task, Version } from "../context";
import { answerMeans, raiseSystemRequest } from "../requests";
import { resultOf, trialContent } from "../results";
import { centsToMicro, type TaskState } from "../rules";
import { draftText } from "../tools/file-blog-draft";
import { testFailureWords } from "../words";
import { discard, promote } from "./versions";

/**
 * Saved tests. A saved test is a task to give again and a short list of things the system can
 * check for itself about how it went. Before a new version of an AI employee comes into use, its
 * saved tests are run against that version as tasks that file nothing.
 *
 * A test never asks a model whether the work was good. It checks only what code can see: that a
 * draft passed every check, that a phrase is absent, that a person was asked, what it cost.
 */

type Deps = { db: Db; now: () => Date };
export type TestCase = typeof aiTestCases.$inferSelect;
type TestRun = typeof aiTestRuns.$inferSelect;

/** What the system can see about how a test run went. */
export type RunFacts = {
  state: TaskState;
  /** It produced a result and the system verified it. */
  filed: boolean;
  /** It asked a person a question. */
  asked: boolean;
  /** Everything a reader would see in what it produced. Null when it produced nothing. */
  text: string | null;
  costMicroUsd: number;
};

/** Text as a reader meets it: one spelling for each character, no marks that only style the words, every gap one space. */
const asRead = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[*_~`]+/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const LETTER = /[\p{L}\p{N}]/u;

/**
 * Whether a text holds a word or phrase, as a reader would say it does. Capitals, line breaks,
 * extra spaces and marks such as the stars round a word in bold make no difference.
 *
 * `whole` asks for it as whole words: "GP" is then not in "bagpipe", nor in the name of a website.
 * A phrase that must be there is looked for that way, so nothing passes by accident. A phrase that
 * must not be there is looked for anywhere, so "guarantee" also finds "guaranteed": a test that
 * fails for a person to look at costs less than one that passes when it should not.
 */
export function holdsPhrase(text: string, phrase: string, whole: boolean): boolean {
  const hay = asRead(text);
  const needle = asRead(phrase);
  if (!needle) return false;
  if (!whole) return hay.includes(needle);
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const before = hay[at - 1];
    const after = hay[at + needle.length];
    // A letter or figure hard against either end makes it part of a longer word. So does a dot with more of a name after it.
    const joinedBefore = before !== undefined && (LETTER.test(before) || (before === "." && LETTER.test(hay[at - 2] ?? "")));
    const joinedAfter = after !== undefined && (LETTER.test(after) || (after === "." && LETTER.test(hay[at + needle.length + 1] ?? "")));
    if (!joinedBefore && !joinedAfter) return true;
  }
  return false;
}

/** Why a run failed its test, as fixed codes. Empty when it passed. */
export function checkFailures(checks: AiTestCheck[], facts: RunFacts): string[] {
  const out: string[] = [];
  if (facts.state === "failed" || facts.state === "declined" || facts.state === "stopped") out.push(`ended_${facts.state}`);
  for (const check of checks) {
    if (check.kind === "filed" && !facts.filed) out.push("not_filed");
    if (check.kind === "nothing_filed" && facts.filed) out.push("filed");
    if (check.kind === "asked_person" && !facts.asked) out.push("not_asked");
    if (check.kind === "phrase_absent" && facts.text !== null && holdsPhrase(facts.text, check.phrase, false)) out.push("phrase_found");
    // Nothing produced holds no phrase, so a phrase that must be there is missing.
    if (check.kind === "phrase_present" && !holdsPhrase(facts.text ?? "", check.phrase, true)) out.push("phrase_missing");
    if (check.kind === "cost_under" && facts.costMicroUsd >= centsToMicro(check.cents)) out.push("over_cost");
  }
  return [...new Set(out)];
}

/** One AI employee's saved tests that are in use, oldest first. */
export const activeCases = (db: Db, employeeId: string) =>
  db
    .select()
    .from(aiTestCases)
    .where(and(eq(aiTestCases.employeeId, employeeId), eq(aiTestCases.active, true)))
    .orderBy(asc(aiTestCases.createdAt));

/**
 * Start a version's saved tests: one task for each, marked as a test run so that nothing it does
 * is filed. Returns the tasks, which the caller starts. Each run is paid for like any task.
 *
 * The tasks and the record of which test each one runs are written in one statement, so there
 * are all of them or none. A version is never judged on part of its tests, and no test task
 * exists that nothing is waiting on.
 */
export async function startTests({ db, now }: Deps, version: Version, cases: TestCase[], by: string, runtimeName: string): Promise<string[]> {
  if (!cases.length) return [];
  const at = now();
  const rows = cases.map((testCase) => ({ testCase, taskId: randomUUID() }));
  const tasks = db.$with("tasks").as(
    db
      .insert(aiTasks)
      .values(
        rows.map(({ testCase, taskId }) => ({
          id: taskId,
          employeeId: version.employeeId,
          versionId: version.id,
          setBy: by,
          // The task as it was first given, title and all: the AI employee is not told it is a test, or of what.
          title: taskTitle(testCase.input),
          brief: testCase.input,
          budgetCents: version.taskBudgetCents,
          runtime: runtimeName,
          dryRun: true,
          createdAt: at,
          updatedAt: at,
        }))
      )
      .returning({ id: aiTasks.id })
  );
  await db
    .with(tasks)
    .insert(aiTestRuns)
    .values(rows.map(({ testCase, taskId }) => ({ caseId: testCase.id, versionId: version.id, taskId, createdAt: at })));
  return rows.map((row) => row.taskId);
}

/** What a test run cost: its session and any research, from the ledger. */
async function costOf(db: Db, taskId: string): Promise<number> {
  const [row] = await db.select({ micro: sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint` }).from(aiUsage).where(eq(aiUsage.aiTaskId, taskId));
  return Number(row?.micro ?? 0);
}

/**
 * A test run has ended: judge it, and when it was the last of its version's runs, settle the
 * version. All passed: the version comes into use and the inbox says so. One failed: the version
 * stays out of use and the inbox asks a person what to do.
 *
 * Called by the code that ends tasks, and again by the scheduled job for any run a cut-off call
 * left behind. Each part does nothing once it has been done, so calling it again is safe at any point.
 */
export async function settleTestRun(deps: Deps, task: Task): Promise<void> {
  if (!task.dryRun) return;
  const [run] = await deps.db.select().from(aiTestRuns).where(eq(aiTestRuns.taskId, task.id)).limit(1);
  if (!run) return;
  if (run.outcome === "running") await judge(deps, task, run);
  await settleVersion(deps, run.versionId, task);
}

/** Decide whether one run passed, from what the system can see about its task. */
async function judge({ db, now }: Deps, task: Task, run: TestRun): Promise<void> {
  const result = resultOf(task.resultRef);
  const [[testCase], [asked], kept, costMicroUsd] = await Promise.all([
    db.select({ checks: aiTestCases.checks }).from(aiTestCases).where(eq(aiTestCases.id, run.caseId)).limit(1),
    db
      .select({ id: aiTaskSteps.id })
      .from(aiTaskSteps)
      .where(and(eq(aiTaskSteps.taskId, task.id), eq(aiTaskSteps.tool, "ask_person"), eq(aiTaskSteps.outcome, "ok")))
      .limit(1),
    result?.kind === "trial" ? trialContent(db, result.id) : null,
    costOf(db, task.id),
  ]);
  const failures = checkFailures(testCase?.checks ?? [], { state: task.state, filed: task.state === "done" && result !== null, asked: !!asked, text: kept ? draftText(kept) : null, costMicroUsd });
  await db
    .update(aiTestRuns)
    .set({ outcome: failures.length ? "failed" : "passed", detail: failures.join(",") || null, costMicroUsd, finishedAt: now() })
    .where(and(eq(aiTestRuns.id, run.id), eq(aiTestRuns.outcome, "running")));
}

/** Once every run of a version has been judged: put the version into use, or ask a person about the ones that failed. */
async function settleVersion({ db, now }: Deps, versionId: string, task: Pick<Task, "id" | "employeeId">): Promise<void> {
  const runs = await db
    .select({ outcome: aiTestRuns.outcome, detail: aiTestRuns.detail, taskId: aiTestRuns.taskId, title: aiTestCases.title })
    .from(aiTestRuns)
    .innerJoin(aiTestCases, eq(aiTestCases.id, aiTestRuns.caseId))
    .where(eq(aiTestRuns.versionId, versionId))
    .orderBy(asc(aiTestRuns.createdAt), asc(aiTestRuns.id));
  if (!runs.length || runs.some((r) => r.outcome === "running")) return;

  const failed = runs.filter((r) => r.outcome === "failed");
  if (!failed.length) {
    // Only the caller that promotes it says so, however many runs ended at the same moment.
    if (await promote({ db, now }, versionId, runs.length === 1 ? "Its saved test passed." : `Its ${runs.length} saved tests passed.`)) await raiseSystemRequest(db, now(), task, { trigger: "tests_passed", of: runs.length });
    return;
  }
  // Overtaken by a newer version while it ran, or already decided: nothing to ask.
  if ((await stateOf(db, versionId)) !== "testing") return;
  // Raised on the first run that failed, whichever ended last, so there is one item and it opens on the evidence.
  const about = { id: failed[0].taskId ?? task.id, employeeId: task.employeeId };
  // Asked once. An answer that is still being acted on is not asked for again.
  const [asked] = await db
    .select({ id: aiRequests.id })
    .from(aiRequests)
    .where(and(eq(aiRequests.taskId, about.id), eq(aiRequests.trigger, "tests_failed")))
    .limit(1);
  if (asked) return;
  await raiseSystemRequest(db, now(), about, {
    trigger: "tests_failed",
    failed: failed.length,
    of: runs.length,
    which: failed.slice(0, 3).map((r) => ({ title: r.title, why: testFailureWords(r.detail) || "it did not pass" })),
  });
}

const stateOf = async (db: Db, versionId: string) => (await db.select({ state: aiEmployeeVersions.state }).from(aiEmployeeVersions).where(eq(aiEmployeeVersions.id, versionId)).limit(1))[0]?.state;

/** What was done about a failed test: put into use anyway, left out of use, or nothing because a newer version had taken its place. */
export type Resolved = "in_use" | "left_out" | "overtaken";

/**
 * Act on a person's answer to "a saved test failed": put the version into use anyway, which is
 * recorded on the version, or leave it out of use. Returns what was done, or null when the item
 * is not such an answer or has been acted on already.
 *
 * The item is marked as acted on last, with what was done. A call cut off before that is
 * finished by the scheduled job, and doing it a second time changes nothing.
 */
export async function resolveFailedTests({ db, now }: Deps, requestId: string): Promise<Resolved | null> {
  const [request] = await db
    .select({ taskId: aiRequests.taskId, options: aiRequests.options, answer: aiRequests.answer })
    .from(aiRequests)
    .where(and(eq(aiRequests.id, requestId), eq(aiRequests.trigger, "tests_failed"), eq(aiRequests.state, "answered"), isNull(aiRequests.deliveredAt)))
    .limit(1);
  if (!request?.taskId) return null;
  const [run] = await db.select({ versionId: aiTestRuns.versionId }).from(aiTestRuns).where(eq(aiTestRuns.taskId, request.taskId)).limit(1);

  let did: Resolved = "overtaken";
  if (run && answerMeans(request) === "continue") {
    const promoted = await promote({ db, now }, run.versionId, "Put into use by a person although a saved test failed.");
    // Not promoted now: an earlier attempt at this did it, or a newer version made since has taken its place.
    did = promoted || (await stateOf(db, run.versionId)) === "live" ? "in_use" : "overtaken";
  } else if (run) {
    await discard({ db, now }, run.versionId);
    did = "left_out";
  }
  const marked = await db
    .update(aiRequests)
    .set({ deliveredAt: now(), answer: { ...request.answer, did } })
    .where(and(eq(aiRequests.id, requestId), isNull(aiRequests.deliveredAt)))
    .returning({ id: aiRequests.id });
  return marked.length ? did : null;
}

/**
 * The net under saved tests, for the scheduled job. A call can be cut off after a test run ends
 * and before it is judged, before its version is settled, before a person's decision about a
 * failed test is acted on, or after a version is written and before its tests start. Each is
 * finished here. `before`: only what has been left alone since then, so nothing still in hand
 * is touched. Returns how many things it finished.
 */
export async function settleLeftovers(deps: Deps, before: Date): Promise<number> {
  const { db } = deps;
  let finished = 0;

  // Runs of versions still out of use, whose task has ended.
  const ended = await db
    .select({ task: aiTasks, run: aiTestRuns })
    .from(aiTestRuns)
    .innerJoin(aiTasks, eq(aiTasks.id, aiTestRuns.taskId))
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiTestRuns.versionId))
    .where(and(eq(aiEmployeeVersions.state, "testing"), lt(aiTasks.finishedAt, before)));
  const versions = new Map<string, Task>();
  for (const { task, run } of ended) {
    if (run.outcome === "running") {
      await judge(deps, task, run);
      finished++;
    }
    versions.set(run.versionId, task);
  }
  for (const [versionId, task] of versions) await settleVersion(deps, versionId, task);

  // A version written and then left with no tests started: it will never be judged, so it is put
  // aside. Its AI employee shows as not reading the latest training, and can be brought up to date again.
  const untested = await db
    .select({ id: aiEmployeeVersions.id })
    .from(aiEmployeeVersions)
    .where(and(eq(aiEmployeeVersions.state, "testing"), lt(aiEmployeeVersions.createdAt, before), sql`not exists (select 1 from ${aiTestRuns} where ${aiTestRuns.versionId} = ${aiEmployeeVersions.id})`));
  for (const version of untested) {
    await discard(deps, version.id);
    finished++;
  }

  // A decision about a failed test that was recorded and never carried out.
  const decided = await db
    .select({ id: aiRequests.id })
    .from(aiRequests)
    .where(and(eq(aiRequests.trigger, "tests_failed"), eq(aiRequests.state, "answered"), isNull(aiRequests.deliveredAt), lt(aiRequests.answeredAt, before)));
  for (const request of decided) if (await resolveFailedTests(deps, request.id)) finished++;

  return finished;
}

/**
 * What running an AI employee's saved tests is likely to cost: how many there are, what a task
 * of its kind has usually cost (from its last few finished tasks, else its usual limit), and the
 * most the runs could cost.
 */
export async function testEstimate(db: Db, employeeId: string, taskBudgetCents: number): Promise<{ cases: number; likelyCents: number; mostCents: number; eachCents: number }> {
  const [cases, recent] = await Promise.all([
    activeCases(db, employeeId),
    db
      .select({ id: aiTasks.id })
      .from(aiTasks)
      .where(and(eq(aiTasks.employeeId, employeeId), eq(aiTasks.dryRun, false), inArray(aiTasks.state, ["done", "not_confirmed"])))
      .orderBy(desc(aiTasks.finishedAt))
      .limit(5),
  ]);
  let usualCents = taskBudgetCents;
  if (recent.length) {
    const [row] = await db
      .select({ micro: sql<string>`coalesce(sum(${aiUsage.costMicroUsd}), 0)::bigint` })
      .from(aiUsage)
      .where(inArray(aiUsage.aiTaskId, recent.map((t) => t.id)));
    usualCents = Math.min(taskBudgetCents, Math.max(1, Math.ceil(Number(row?.micro ?? 0) / 10_000 / recent.length)));
  }
  return { cases: cases.length, likelyCents: cases.length * usualCents, mostCents: cases.length * taskBudgetCents, eachCents: usualCents };
}
