import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { aiEmployees, aiMediaPosts, aiRequests, aiTasks, users } from "@/db/schema";
import { nameOf } from "../person-name";
import { outputsOf, type Output } from "./posting";
import { settleVideo, shownFile, type MediaFile, type Post } from "./posts";

/** What the Videos pages read. */

export const VIDEOS_SHOWN = 100;

export type VideoRow = { id: string; title: string; state: string; createdBy: string | null; writtenBy: string | null; /** The AI employee that put it forward, if one did. */ proposedBy: string | null; updatedAt: Date };

/** Every video, the most recently changed first. One more than is shown, so the page can say when there are older ones. */
export function videoList(): Promise<VideoRow[]> {
  return getDb()
    .select({ id: aiMediaPosts.id, title: aiMediaPosts.title, state: aiMediaPosts.state, createdBy: aiMediaPosts.createdBy, writtenBy: nameOf(users), proposedBy: aiEmployees.name, updatedAt: aiMediaPosts.updatedAt })
    .from(aiMediaPosts)
    .leftJoin(users, eq(users.id, aiMediaPosts.createdBy))
    .leftJoin(aiTasks, eq(aiTasks.id, aiMediaPosts.proposedByTask))
    .leftJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId))
    .orderBy(desc(aiMediaPosts.updatedAt))
    .limit(VIDEOS_SHOWN + 1);
}

export type VideoView = {
  post: Post;
  /** The file a person is shown, if there is one: the newest, or an earlier attempt's while a new one is being made. */
  file: MediaFile | null;
  /** The task that is making it, or made it. */
  task: { id: string; state: string; stateReason: string | null } | null;
  /** The question in the inbox its task is waiting on, if it is waiting on one. */
  waitingOn: string | null;
  /** The AI employee that put the script forward, and the task it did so in. Null when a person wrote it. */
  proposal: { taskId: string; employee: string } | null;
  /** Where it has been posted, or is on its way to. */
  outputs: Output[];
  /** Names of the people who wrote and approved the script or approved a post, by their ids. */
  names: Map<string, string | null>;
};

/** One video, brought up to date with its task first, so the page never shows "being made" for a task that has ended. */
export async function videoView(id: string, now: Date): Promise<VideoView | null> {
  const db = getDb();
  const post = await settleVideo({ db, now: () => now }, id);
  if (!post) return null;
  const outputs = await outputsOf(db, post.id);
  const people = [...new Set([post.createdBy, post.approvedBy, ...outputs.map((o) => o.approvedBy)].filter((p): p is string => !!p))];
  const [file, tasks, named, proposed, asked] = await Promise.all([
    shownFile(db, post),
    post.videoTaskId ? db.select({ id: aiTasks.id, state: aiTasks.state, stateReason: aiTasks.stateReason }).from(aiTasks).where(eq(aiTasks.id, post.videoTaskId)).limit(1) : [],
    people.length ? db.select({ id: users.id, name: nameOf(users) }).from(users).where(inArray(users.id, people)) : [],
    post.proposedByTask ? db.select({ taskId: aiTasks.id, employee: aiEmployees.name }).from(aiTasks).innerJoin(aiEmployees, eq(aiEmployees.id, aiTasks.employeeId)).where(eq(aiTasks.id, post.proposedByTask)).limit(1) : [],
    post.state === "making" && post.videoTaskId ? db.select({ id: aiRequests.id }).from(aiRequests).where(and(eq(aiRequests.taskId, post.videoTaskId), eq(aiRequests.state, "open"))).orderBy(desc(aiRequests.createdAt)).limit(1) : [],
  ]);
  return { post, file, task: tasks[0] ?? null, waitingOn: tasks[0]?.state === "waiting" ? (asked[0]?.id ?? null) : null, proposal: proposed[0] ?? null, outputs, names: new Map(named.map((p) => [p.id, p.name])) };
}
