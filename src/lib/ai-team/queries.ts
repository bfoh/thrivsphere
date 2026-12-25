import "server-only";

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { aiEmployees, aiEmployeeVersions, aiMediaFiles, aiMediaPosts, aiRequests, aiTaskContent, aiTasks, aiTaskSteps, aiTestRuns, aiUsage, blogPosts, users } from "@/db/schema";
import { STAFF_ROLES, can, type Capability } from "@/lib/authz";
import { LEDGER_FEATURE, VIDEO } from "./config";
import { WITHHELD, handedFigures, mayReadWords, type Viewer } from "./figures-access";
import { nameOf } from "./person-name";
import { reportLink, type ResultLink } from "./report-page";
import { isKeptReport } from "./reports";
import { STOP_ASKED } from "./requests";
import { resultOf, trialContent } from "./results";
import { isKeptScripts, keptScriptsText } from "./results-kept";
import { OPEN_STATES, isFinished, mayUse, monthStart } from "./rules";
import { readSettings } from "./settings";
import { teamSpend } from "./spend";
import { TOOLS } from "./tools/registry";
import type { Stopped } from "./words";

/** What the AI team's pages read. Nothing here changes anything. */

export { nameOf };

/** Whether everything is stopped, and by whom. */
export async function stopState(): Promise<Stopped> {
  const db = getDb();
  const settings = await readSettings(db);
  if (!settings.stoppedAt) return { stopped: false };
  const [by] = settings.stoppedBy ? await db.select({ displayName: nameOf(users) }).from(users).where(eq(users.id, settings.stoppedBy)).limit(1) : [];
  return { stopped: true, at: settings.stoppedAt, byId: settings.stoppedBy, byName: by?.displayName ?? null, reason: settings.stopReason };
}

/** The roles that hold a capability, read from the access rules so a page never repeats who that is. */
const rolesWith = (capability: Capability) => STAFF_ROLES.filter((role) => can({ userId: "", role, status: "active" }, capability));

/** The people who may start the team again. */
export async function starters() {
  return getDb()
    .select({ id: users.id, displayName: nameOf(users) })
    .from(users)
    .where(and(inArray(users.role, rolesWith("aiteam:manage")), eq(users.status, "active")))
    .orderBy(asc(users.createdAt));
}

const tasks = (where: SQL | undefined) =>
  getDb()
    .select({ id: aiTasks.id, title: aiTasks.title, state: aiTasks.state, startedAt: aiTasks.startedAt, employee: aiEmployees.name })
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .where(where)
    .orderBy(asc(aiTasks.createdAt));

/** Tasks in progress: what a stop would interrupt. */
export const tasksInProgress = () => tasks(inArray(aiTasks.state, OPEN_STATES));

/** Tasks the current stop interrupted. */
export const tasksInterrupted = (since: Date) => tasks(and(eq(aiTasks.state, "stopped"), eq(aiTasks.stateReason, "stop_all"), gte(aiTasks.finishedAt, since)));

export async function teamOverview() {
  const db = getDb();
  const [[count], spend] = await Promise.all([db.select({ n: sql<number>`count(*)::int` }).from(aiEmployees), teamSpend(db, new Date())]);
  return { employees: count?.n ?? 0, spend };
}

const micro = (column: typeof aiUsage.costMicroUsd) => sql<string>`coalesce(sum(${column}), 0)::bigint`;
const n = sql<number>`count(*)::int`;

/** What an AI employee may do, as a short list for its card: the labels of the tools it holds, less the one every AI employee has. */
const mayList = (tools: Record<string, "auto" | "ask" | "off"> | null) =>
  TOOLS.filter((t) => t.key !== "submit_result" && tools && mayUse({ tools }, t.key)).map((t) => t.label.charAt(0).toLowerCase() + t.label.slice(1));

/** Every AI employee, with what its card shows: who looks after it, what it may do, this month's spending and its last result. */
export async function employeeCards() {
  const db = getDb();
  const rows = await db
    .select({
      id: aiEmployees.id,
      name: aiEmployees.name,
      status: aiEmployees.status,
      monthlyBudgetCents: aiEmployees.monthlyBudgetCents,
      owner: nameOf(users),
      role: aiEmployeeVersions.role,
      tools: aiEmployeeVersions.tools,
    })
    .from(aiEmployees)
    .leftJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .leftJoin(users, eq(users.id, aiEmployees.ownerId))
    .orderBy(asc(aiEmployees.createdAt));
  if (!rows.length) return [];

  const [spent, open, asking, last] = await Promise.all([
    db
      .select({ employeeId: aiUsage.aiEmployeeId, micro: micro(aiUsage.costMicroUsd) })
      .from(aiUsage)
      .where(and(eq(aiUsage.feature, LEDGER_FEATURE), gte(aiUsage.createdAt, monthStart(new Date())), isNotNull(aiUsage.aiEmployeeId)))
      .groupBy(aiUsage.aiEmployeeId),
    // Test runs are left out of all three: they are not work anyone was given.
    db.select({ employeeId: aiTasks.employeeId, n }).from(aiTasks).where(and(inArray(aiTasks.state, OPEN_STATES), eq(aiTasks.dryRun, false))).groupBy(aiTasks.employeeId),
    db.select({ employeeId: aiRequests.employeeId, n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false))).groupBy(aiRequests.employeeId),
    // The task each one ended most recently.
    db
      .selectDistinctOn([aiTasks.employeeId], { employeeId: aiTasks.employeeId, id: aiTasks.id, title: aiTasks.title, state: aiTasks.state, finishedAt: aiTasks.finishedAt })
      .from(aiTasks)
      .where(and(isNotNull(aiTasks.finishedAt), eq(aiTasks.dryRun, false)))
      .orderBy(aiTasks.employeeId, desc(aiTasks.finishedAt)),
  ]);
  const of = <T extends { employeeId: string | null }>(list: T[], id: string) => list.find((row) => row.employeeId === id);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    role: row.role,
    owner: row.owner,
    may: mayList(row.tools),
    /** It makes videos, so its work starts from a script on the Videos page and not from the task form. */
    makesVideos: !!row.tools && !!mayUse({ tools: row.tools }, VIDEO.tool),
    monthlyBudgetCents: row.monthlyBudgetCents,
    spentMicroUsd: Number(of(spent, row.id)?.micro ?? 0),
    working: of(open, row.id)?.n ?? 0,
    waiting: of(asking, row.id)?.n ?? 0,
    last: of(last, row.id) ?? null,
  }));
}

/** This month in three figures, for the overview. */
export async function monthFigures() {
  const db = getDb();
  const [[finished], [waiting]] = await Promise.all([
    db.select({ n }).from(aiTasks).where(and(eq(aiTasks.state, "done"), eq(aiTasks.dryRun, false), gte(aiTasks.finishedAt, monthStart(new Date())))),
    db.select({ n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false))),
  ]);
  return { finished: finished?.n ?? 0, waiting: waiting?.n ?? 0 };
}

/** How many inbox items are waiting for a person. Shown beside "Inbox" in the area's own menu. */
export async function waitingCount(): Promise<number> {
  const [row] = await getDb().select({ n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false)));
  return row?.n ?? 0;
}

/** How many items are waiting on the developer's own list: faults of the system, and abilities an AI employee asked for. */
export async function developerCount(): Promise<number> {
  const [row] = await getDb().select({ n }).from(aiRequests).where(and(eq(aiRequests.state, "open"), eq(aiRequests.forDeveloper, true)));
  return row?.n ?? 0;
}

const requestRow = {
  id: aiRequests.id,
  kind: aiRequests.kind,
  raisedBy: aiRequests.raisedBy,
  trigger: aiRequests.trigger,
  ask: aiRequests.ask,
  state: aiRequests.state,
  ifNoAnswer: aiRequests.ifNoAnswer,
  answerBy: aiRequests.answerBy,
  answeredAt: aiRequests.answeredAt,
  createdAt: aiRequests.createdAt,
  employee: aiEmployees.name,
  taskId: aiTasks.id,
  taskTitle: aiTasks.title,
  /** Who gave the task, and whether it was handed figures about the business: these decide who may read an AI employee's words about it. */
  setBy: aiTasks.setBy,
  handedFigures: handedFigures(aiTasks.id),
};
/** Whether this person may read an inbox item's words. What the system wrote is for everyone. */
const readable = (row: { raisedBy: string; handedFigures: boolean; setBy: string | null }, viewer: Viewer) => row.raisedBy !== "ai_employee" || mayReadWords(row, viewer);

/**
 * The inbox: what is waiting (soonest deadline first), what has been dealt with (newest first),
 * or the developer's own list (what is still open first).
 *
 * An AI employee's question about a task that was handed figures about the business is listed
 * for everyone, but its words are only for the person who gave the task and the founder.
 */
export async function inbox(view: "waiting" | "answered" | "developer", viewer: Viewer, limit = 50) {
  const waiting = view === "waiting";
  const list = getDb().select(requestRow).from(aiRequests).innerJoin(aiEmployees, eq(aiEmployees.id, aiRequests.employeeId)).leftJoin(aiTasks, eq(aiTasks.id, aiRequests.taskId));
  const rows =
    view === "developer"
      ? await list
          .where(eq(aiRequests.forDeveloper, true))
          .orderBy(sql`(${aiRequests.state} = 'open') desc`, desc(aiRequests.createdAt))
          .limit(limit)
      : await list
          .where(and(waiting ? eq(aiRequests.state, "open") : ne(aiRequests.state, "open"), eq(aiRequests.forDeveloper, false)))
          .orderBy(waiting ? asc(aiRequests.answerBy) : desc(aiRequests.createdAt))
          .limit(limit);
  return rows.map((row) => (readable(row, viewer) ? row : { ...row, ask: WITHHELD.ask }));
}
export type InboxRow = Awaited<ReturnType<typeof inbox>>[number];

/** The steps of a task, oldest first: the log, as fixed words and codes. */
const stepsOf = (taskId: string) =>
  getDb()
    .select({ id: aiTaskSteps.id, at: aiTaskSteps.at, kind: aiTaskSteps.kind, tool: aiTaskSteps.tool, outcome: aiTaskSteps.outcome, detail: aiTaskSteps.detail })
    .from(aiTaskSteps)
    .where(eq(aiTaskSteps.taskId, taskId))
    .orderBy(asc(aiTaskSteps.seq));

/** One inbox item, with the task it is about and what that task has done so far. `withheld`: its words are not for this person. */
export async function inboxItem(id: string, viewer: Viewer) {
  const db = getDb();
  const [item] = await db
    .select({
      ...requestRow,
      tried: aiRequests.tried,
      forDeveloper: aiRequests.forDeveloper,
      employeeId: aiRequests.employeeId,
      options: aiRequests.options,
      recommended: aiRequests.recommended,
      answer: aiRequests.answer,
      answeredBy: nameOf(users),
      brief: aiTasks.brief,
      taskState: aiTasks.state,
    })
    .from(aiRequests)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiRequests.employeeId))
    .leftJoin(aiTasks, eq(aiTasks.id, aiRequests.taskId))
    .leftJoin(users, eq(users.id, aiRequests.answeredBy))
    .where(eq(aiRequests.id, id))
    .limit(1);
  if (!item) return null;
  const steps = item.taskId ? await stepsOf(item.taskId) : [];
  if (readable(item, viewer)) return { ...item, steps, withheld: false };
  // The question, what it tried, the options it offered and the answer that was picked from them are all the AI employee's words.
  return { ...item, ask: WITHHELD.ask, tried: null, options: [], recommended: null, answer: null, steps, withheld: true };
}

const givenBy = alias(users, "given_by");
const taskRow = {
  id: aiTasks.id,
  title: aiTasks.title,
  state: aiTasks.state,
  stateReason: aiTasks.stateReason,
  budgetCents: aiTasks.budgetCents,
  createdAt: aiTasks.createdAt,
  finishedAt: aiTasks.finishedAt,
  employeeId: aiTasks.employeeId,
  employee: aiEmployees.name,
  givenBy: nameOf(givenBy),
  /** A trial or a run of a saved test: nothing it does is filed. */
  dryRun: aiTasks.dryRun,
  /** Of those, a run of a saved test. The others are trials. */
  savedTest: sql<boolean>`exists (select 1 from ${aiTestRuns} where ${aiTestRuns.taskId} = ${aiTasks.id})`,
  /** A video's task: the version that did it holds the ability to hand in a video. It is made again from its video's page, and is not saved as a test. */
  video: sql<boolean>`exists (select 1 from ${aiEmployeeVersions} v where v."id" = ${aiTasks.versionId} and v."tools"->>${VIDEO.tool} in ('auto', 'ask'))`,
};

/** What each of these tasks has cost so far: the session and any research, from the ledger. */
async function costOf(taskIds: string[]): Promise<Map<string, number>> {
  if (!taskIds.length) return new Map();
  const rows = await getDb().select({ taskId: aiUsage.aiTaskId, micro: micro(aiUsage.costMicroUsd) }).from(aiUsage).where(inArray(aiUsage.aiTaskId, taskIds)).groupBy(aiUsage.aiTaskId);
  return new Map(rows.map((row) => [row.taskId!, Number(row.micro)]));
}

/** The newest tasks, each with who gave it and what it has cost. */
export async function taskList(limit = 100) {
  const rows = await getDb()
    .select(taskRow)
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .leftJoin(givenBy, eq(givenBy.id, aiTasks.setBy))
    .orderBy(desc(aiTasks.createdAt))
    .limit(limit);
  const cost = await costOf(rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, costMicroUsd: cost.get(row.id) ?? 0 }));
}

/** Where a task's result can be opened, if it still exists, and what a person should know about it. */
async function resultLink(ref: string | null): Promise<ResultLink | null> {
  const result = resultOf(ref);
  if (!result) return null;
  if (result.kind === "video") {
    // The file's record leads to its video, which is where a person watches and downloads it.
    const [file] = await getDb().select({ postId: aiMediaFiles.postId }).from(aiMediaFiles).where(eq(aiMediaFiles.id, result.id)).limit(1);
    return file ? { href: `/admin/ai-team/videos/${file.postId}`, label: "Open the video", note: "Watch it with the sound on before you use it. Nothing has been posted anywhere." } : null;
  }
  if (result.kind === "script") {
    const [post] = await getDb().select({ taskId: aiMediaPosts.proposedByTask }).from(aiMediaPosts).where(eq(aiMediaPosts.id, result.id)).limit(1);
    if (!post) return null;
    // A task can put forward more than one: then the list is the place to read them.
    const [count] = post.taskId ? await getDb().select({ n: sql<number>`count(*)::int` }).from(aiMediaPosts).where(eq(aiMediaPosts.proposedByTask, post.taskId)) : [];
    const n = count?.n ?? 1;
    return { href: n > 1 ? "/admin/ai-team/videos" : `/admin/ai-team/videos/${result.id}`, label: n > 1 ? `Read the ${n} scripts` : "Read the script", note: "Nothing has been made or posted. A video is made only from a script a person approves." };
  }
  // A report, or what a trial would have filed where that was a report: read on the report page.
  if (result.kind !== "blog_draft") return reportLink({ kind: result.kind, id: result.id });
  const [post] = await getDb().select({ id: blogPosts.id }).from(blogPosts).where(eq(blogPosts.id, result.id)).limit(1);
  return post ? { href: `/admin/blog/${post.id}`, label: "Open the draft in the blog editor", note: "It is a draft. A person still has to read it, send it for review and approve it before it can be published." } : null;
}

/**
 * The blog draft a trial would have filed, for as long as it is kept with the trial. (A report a
 * trial would have filed is read on the report page instead.) Null when there is none to show.
 */
async function wouldHaveDrafted(ref: string | null) {
  const result = resultOf(ref);
  if (result?.kind !== "trial") return null;
  const kept = await trialContent(getDb(), result.id);
  if (!kept || isKeptReport(kept)) return null;
  if (isKeptScripts(kept)) return { title: kept.videoScripts.map((v) => v.script.title).join(" · "), excerpt: null, body: keptScriptsText(kept), sources: [] };
  return { title: kept.title, excerpt: kept.excerpt, body: kept.body, sources: kept.sources.map((s) => ({ title: s.title, url: s.url ?? null })) };
}

/**
 * One task: its header, its result, the AI employee's own account, the log, and what was sent
 * and received at each step for as long as that is kept.
 */
export async function taskDetail(id: string, viewer: { userId: string; mayManage: boolean }) {
  const db = getDb();
  const [task] = await db
    .select({ ...taskRow, brief: aiTasks.brief, resultRef: aiTasks.resultRef, verifiedDetail: aiTasks.verifiedDetail, startedAt: aiTasks.startedAt, employeeStatus: aiEmployees.status, setBy: aiTasks.setBy })
    .from(aiTasks)
    .innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .leftJoin(givenBy, eq(givenBy.id, aiTasks.setBy))
    .where(eq(aiTasks.id, id))
    .limit(1);
  if (!task) return null;

  const [steps, content, cost, result, requests, wouldFile, stopOnItsWay] = await Promise.all([
    stepsOf(id),
    db
      .select({ stepId: aiTaskContent.stepId, kind: aiTaskContent.kind, body: aiTaskContent.body, purgeAfter: aiTaskContent.purgeAfter })
      .from(aiTaskContent)
      .where(and(eq(aiTaskContent.taskId, id), isNotNull(aiTaskContent.stepId)))
      .orderBy(asc(aiTaskContent.createdAt)),
    costOf([id]),
    resultLink(task.resultRef),
    db.select({ id: aiRequests.id, ask: aiRequests.ask, raisedBy: aiRequests.raisedBy }).from(aiRequests).where(and(eq(aiRequests.taskId, id), eq(aiRequests.state, "open"))),
    task.dryRun ? wouldHaveDrafted(task.resultRef) : null,
    // A person's word to stop this task that has not reached it yet.
    db
      .select({ id: aiRequests.id })
      .from(aiRequests)
      .where(and(eq(aiRequests.taskId, id), eq(aiRequests.trigger, STOP_ASKED), eq(aiRequests.state, "answered"), isNull(aiRequests.deliveredAt)))
      .limit(1),
  ]);

  // The AI employee's own account is what it sent when it said it had finished.
  const said = steps.find((step) => step.tool === "submit_result" && step.outcome === "ok");
  const sent = said ? content.find((c) => c.stepId === said.id && c.kind === "tool_input") : undefined;
  let account: string | null = null;
  try {
    const summary = sent ? (JSON.parse(sent.body) as { summary?: unknown } | null)?.summary : null;
    account = typeof summary === "string" ? summary : null;
  } catch {
    account = null;
  }

  // A task that was handed figures about the business: what it sent and received, and its own account, may hold them.
  // Those are for the person who gave the task and whoever may manage the AI team, as the summary itself is.
  const guarded = steps.some((step) => step.tool && TOOLS.find((t) => t.key === step.tool)?.forSetter);
  const withheld = guarded && !viewer.mayManage && viewer.userId !== task.setBy;
  const ended = isFinished(task.state);
  // A question the AI employee asked may repeat a figure it was handed, so it is withheld like the rest of what it wrote.
  const asked = requests.map((r) => ({ id: r.id, ask: withheld && r.raisedBy === "ai_employee" ? WITHHELD.ask : r.ask }));
  const base = { ...task, ended, costMicroUsd: cost.get(id) ?? 0, steps, result, requests: asked, stopping: !ended && stopOnItsWay.length > 0 };
  if (withheld) return { ...base, withheld, content: [], account: null, accountKept: false, wouldFile: null };
  return { ...base, withheld, content, account, accountKept: !!sent, wouldFile };
}

/** The AI employees a task can be given to, with what the form needs to know about each. */
export async function assignable() {
  return getDb()
    .select({ id: aiEmployees.id, name: aiEmployees.name, tools: aiEmployeeVersions.tools, taskBudgetCents: aiEmployeeVersions.taskBudgetCents })
    .from(aiEmployees)
    .innerJoin(aiEmployeeVersions, eq(aiEmployeeVersions.id, aiEmployees.currentVersionId))
    .where(and(eq(aiEmployees.status, "on"), eq(aiEmployeeVersions.state, "live")))
    .orderBy(asc(aiEmployees.createdAt))
    // One that makes videos is given its work by a script's approval, never from the task form.
    .then((rows) => rows.filter((e) => !mayUse(e, VIDEO.tool)));
}
