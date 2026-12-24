import { and, asc, eq, inArray, isNotNull, isNull, notInArray } from "drizzle-orm";
import { aiMediaAssets, aiMediaPosts, aiTasks, type AiRemoteFile } from "@/db/schema";
import type { Db } from "../context";
import { OPEN_STATES, mayUse, type ToolSettings } from "../rules";
import type { AgentRuntime, SessionFile } from "../runtime/types";
import type { ToolDef } from "../tools/types";
import type { Timings } from "./narration";
import type { MediaScript } from "./script";
import type { FileStore } from "./store";

/**
 * The studio: what an AI employee that makes videos works with.
 *
 * It works on a computer of its own, new for each task and sealed from every network. It is given
 * the studio kit (one archive of templates, fonts, the brand's marks and the recorder), written
 * guides, and, for the video it is to make, the approved script, the voice and the voice's
 * timings. All of it is public brand material. Nothing about a person or a client is ever sent.
 *
 * The kit and the guides are kept at the provider and are put there by the developer
 * (`ai_media_assets`). They are not in this repository.
 */
export const STUDIO = {
  /** The kit's name in `ai_media_assets`, and what it is called on the computer. */
  kit: "kit-pro",
  kitFile: "kit.tar.gz",
  /** Where the files a session is given appear on its computer, read-only. */
  uploads: "/mnt/session/uploads",
  /** Where it leaves what it made. Only files here can be fetched. */
  outputs: "/mnt/session/outputs",
  /** The finished video, and the music and effects alone, as it is asked to name them. */
  film: "9x16.mp4",
  score: "score.wav",
  /** The largest file that is fetched. A 90 second video at this format is well under it. */
  mostFilmBytes: 120 * 1024 * 1024,
  mostScoreBytes: 40 * 1024 * 1024,
} as const;

/** The names of the files a video's session is given beside the kit. */
export const GIVEN = { voice: "narration.wav", timings: "timings.json", timingsPage: "timings.js", script: "script.json" } as const;

const held = (settings: ToolSettings, tools: ToolDef[]) => tools.filter((t) => mayUse({ tools: settings }, t.key));

/** Whether a version works on a computer: it does when it may use an ability that needs one. */
export const computerOf = (settings: ToolSettings, tools: ToolDef[]): "studio" | undefined => (held(settings, tools).some((t) => t.computer) ? "studio" : undefined);

/** The written guides a version is given, by name, from the abilities it may use. */
export const guideNames = (settings: ToolSettings, tools: ToolDef[]): string[] => [...new Set(held(settings, tools).flatMap((t) => t.guides ?? []))].sort();

export type StudioAssets = { ok: true; kitFileId: string; guideIds: string[] } | { ok: false; missing: string[] };

/** The kit and the named guides as the provider knows them, or which of them have not been put there yet. */
export async function studioAssets(db: Db, guides: string[]): Promise<StudioAssets> {
  const rows = await db
    .select({ kind: aiMediaAssets.kind, name: aiMediaAssets.name, remoteId: aiMediaAssets.remoteId })
    .from(aiMediaAssets)
    .where(guides.length ? inArray(aiMediaAssets.kind, ["kit", "guide"]) : eq(aiMediaAssets.kind, "kit"));
  const kit = rows.find((r) => r.kind === "kit" && r.name === STUDIO.kit);
  const byName = new Map(rows.filter((r) => r.kind === "guide").map((r) => [r.name, r.remoteId]));
  const missing = [...(kit ? [] : [`the studio kit (${STUDIO.kit})`]), ...guides.filter((g) => !byName.has(g)).map((g) => `the guide ${g}`)];
  if (!kit || missing.length) return { ok: false, missing };
  return { ok: true, kitFileId: kit.remoteId, guideIds: guides.map((g) => byName.get(g)!) };
}

/** The timings as the kit's pages read them: one line of script that sets `window.TIMINGS`. Written by code from our own figures. */
export const timingsPage = (timings: Timings) => `// The narration's timings. Made by our server with the sound; do not edit.\nwindow.TIMINGS = ${JSON.stringify(timings).replace(/</g, "\\u003c")};\n`;

/** The approved script as the kit's checks read it. */
export const scriptFile = (script: MediaScript) => `${JSON.stringify({ ...script, language: "en-GB" }, null, 2)}\n`;

type Deps = { db: Db; runtime: Pick<AgentRuntime, "uploadFile" | "deleteFile">; store: FileStore };

export type GivenFiles = { ok: true; files: SessionFile[] } | { ok: false; why: "studio_not_ready" };

/**
 * The files to put on the computer of the session that is about to be opened for this task: the
 * kit, and for the video the task is to make, its voice, timings and script.
 *
 * The voice and the rest are stored at the provider once for a video and their ids kept with it,
 * so a call that is cut off and tried again gives the same files and stores nothing twice that
 * is not then deleted.
 */
export async function filesForTask(deps: Deps, taskId: string, kitFileId: string): Promise<GivenFiles> {
  const files: SessionFile[] = [{ name: STUDIO.kitFile, fileId: kitFileId }];
  const [post] = await deps.db.select().from(aiMediaPosts).where(eq(aiMediaPosts.videoTaskId, taskId)).limit(1);
  // A task that belongs to no video gets the kit alone. Its script ability will say there is no script.
  if (!post) return { ok: true, files };
  if (post.sessionFiles?.length) return { ok: true, files: [...files, ...post.sessionFiles] };
  if (!post.narration) return { ok: false, why: "studio_not_ready" };
  const voice = await deps.store.get(post.narration.blobPath);
  if (!voice) return { ok: false, why: "studio_not_ready" };

  const stored: AiRemoteFile[] = [];
  const give = async (name: string, bytes: Buffer) => stored.push({ name, fileId: (await deps.runtime.uploadFile(name, bytes)).fileId });
  try {
    await give(GIVEN.voice, voice);
    await give(GIVEN.timings, Buffer.from(JSON.stringify(post.narration.timings, null, 1)));
    await give(GIVEN.timingsPage, Buffer.from(timingsPage(post.narration.timings)));
    await give(GIVEN.script, Buffer.from(scriptFile(post.script)));
    const [kept] = await deps.db
      .update(aiMediaPosts)
      .set({ sessionFiles: stored })
      .where(and(eq(aiMediaPosts.id, post.id), isNull(aiMediaPosts.sessionFiles)))
      .returning({ id: aiMediaPosts.id });
    if (kept) return { ok: true, files: [...files, ...stored] };
  } catch (err) {
    await discard(deps.runtime, stored);
    throw err;
  }
  // Another call stored its own first. Ours are not needed.
  await discard(deps.runtime, stored);
  const [now] = await deps.db.select({ sessionFiles: aiMediaPosts.sessionFiles }).from(aiMediaPosts).where(eq(aiMediaPosts.id, post.id)).limit(1);
  return now?.sessionFiles?.length ? { ok: true, files: [...files, ...now.sessionFiles] } : { ok: false, why: "studio_not_ready" };
}

async function discard(runtime: Pick<AgentRuntime, "deleteFile">, files: AiRemoteFile[]) {
  for (const f of files) await runtime.deleteFile(f.fileId).catch((err) => console.error("[ai-team] could not delete a file at the provider", { err }));
}

/**
 * A task has ended: the provider's copies of its video's voice, timings and script are deleted.
 * The kit stays, as every video uses it. Safe to call again, and for a task that belongs to no video.
 */
export async function releaseTaskFiles(deps: Pick<Deps, "db" | "runtime">, taskId: string): Promise<number> {
  const [post] = await deps.db.select({ id: aiMediaPosts.id, sessionFiles: aiMediaPosts.sessionFiles }).from(aiMediaPosts).where(eq(aiMediaPosts.videoTaskId, taskId)).limit(1);
  if (!post?.sessionFiles?.length) return 0;
  for (const f of post.sessionFiles) await deps.runtime.deleteFile(f.fileId);
  // Forgotten only once they are gone, and only while the video still points to this task: a new
  // attempt is not started until this has been done (posts.ts), so nothing newer can be wiped.
  await deps.db.update(aiMediaPosts).set({ sessionFiles: null }).where(and(eq(aiMediaPosts.id, post.id), eq(aiMediaPosts.videoTaskId, taskId)));
  return post.sessionFiles.length;
}

/**
 * For the scheduled job: the provider's copies of the files of tasks that have ended, where the
 * tidy-up at the end of the task did not happen (the call was cut short, or the provider was
 * out of reach). A few each run.
 */
export async function releaseLeftovers(deps: Pick<Deps, "db" | "runtime">): Promise<number> {
  const left = await deps.db
    .select({ taskId: aiMediaPosts.videoTaskId })
    .from(aiMediaPosts)
    .innerJoin(aiTasks, eq(aiTasks.id, aiMediaPosts.videoTaskId))
    .where(and(isNotNull(aiMediaPosts.sessionFiles), notInArray(aiTasks.state, OPEN_STATES)))
    // The longest waiting first, so one the provider keeps refusing does not hold the rest back for ever.
    .orderBy(asc(aiMediaPosts.updatedAt))
    .limit(10);
  let released = 0;
  for (const { taskId } of left) {
    if (!taskId) continue;
    try {
      released += await releaseTaskFiles(deps, taskId);
    } catch (err) {
      console.error("[ai-team] could not delete a video task's files at the provider", { taskId, err });
    }
  }
  return released;
}
