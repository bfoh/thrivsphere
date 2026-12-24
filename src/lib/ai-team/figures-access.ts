import { eq, inArray, sql, type AnyColumn } from "drizzle-orm";
import { aiRequests, aiTasks } from "@/db/schema";
import type { Db } from "./context";
import { TOOLS } from "./tools/registry";

/**
 * Who may read what an AI employee wrote about a task that was handed figures about the business.
 *
 * Such a task's own record is shown only to the person who gave it and to whoever may manage the
 * AI team (see `forSetter` on a tool). The same has to hold wherever else the AI employee's words
 * from that task are shown: a question it put in the inbox, the options it offered, and a rule it
 * proposed may each repeat a figure it was handed. What the system itself wrote holds none, and
 * anyone who sees the AI team may read it.
 */
export type Viewer = { userId: string; mayManage: boolean };

/** The steps that hand over, or take, figures about the business. */
const FOR_SETTER = TOOLS.filter((t) => t.forSetter).map((t) => t.key);

/**
 * As a column: whether the task with this id was handed figures about the business. `taskId` is a
 * column of the query this is used in.
 *
 * The outer column is wrapped so that it keeps its table's name. A query on one table writes its
 * columns bare, and a bare "id" in here would be read as the steps' own.
 */
export const handedFigures = (taskId: AnyColumn) => sql<boolean>`exists (select 1 from ai_task_steps fs where fs.task_id = ${sql`${taskId}`} and ${inArray(sql`fs.tool`, FOR_SETTER)})`;

/** As a column: who gave the task with this id. For a query that does not read the tasks itself. */
export const setterOf = (taskId: AnyColumn) => sql<string | null>`(select ft.set_by from ai_tasks ft where ft.id = ${sql`${taskId}`})`;

/** Whether this person may read words an AI employee wrote in, or about, a task. */
export const mayReadWords = (of: { handedFigures: boolean; setBy: string | null }, viewer: Viewer): boolean => !of.handedFigures || viewer.mayManage || (of.setBy !== null && viewer.userId === of.setBy);

/** What is shown in the place of words a person may not read. Written here, so it is the same everywhere. */
export const WITHHELD = {
  ask: "A question about a task that was given figures about the business. Only the person who gave the task, or the founder, can read and answer it.",
  answer: "Only the person who gave this task, or the founder, can answer this.",
  ruleTitle: "A proposed rule from a task that was given figures about the business",
  ruleBody: "Only the person who gave the task, or the founder, can read this until it has been decided.",
};

/** What decides who may read one inbox item: whether an AI employee wrote it, and about which kind of task. Null when there is no such item. */
export async function requestAccess(db: Db, requestId: string): Promise<{ byAi: boolean; handedFigures: boolean; setBy: string | null } | null> {
  const [row] = await db
    .select({ raisedBy: aiRequests.raisedBy, setBy: aiTasks.setBy, handedFigures: handedFigures(aiTasks.id) })
    .from(aiRequests)
    .leftJoin(aiTasks, eq(aiTasks.id, aiRequests.taskId))
    .where(eq(aiRequests.id, requestId))
    .limit(1);
  return row ? { byAi: row.raisedBy === "ai_employee", handedFigures: row.handedFigures, setBy: row.setBy } : null;
}

/** Whether this person may read, and so answer, one inbox item. An item the system raised is for everyone. */
export async function mayReadRequest(db: Db, requestId: string, viewer: Viewer): Promise<boolean> {
  const access = await requestAccess(db, requestId);
  return !access || !access.byAi || mayReadWords(access, viewer);
}
