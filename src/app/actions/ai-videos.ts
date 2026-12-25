"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getDb } from "@/db";
import { aiMediaPosts } from "@/db/schema";
import { advanceTask } from "@/lib/ai-team/advance";
import type { AiTeamFormState } from "@/lib/ai-team/form-state";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { finishVideo } from "@/lib/ai-team/media/mix";
import { approveScript, continueVideo, makeAgain, refuseScript, saveCaptions, shownFile, writeScript, type PostResult } from "@/lib/ai-team/media/posts";
import { PLATFORMS } from "@/lib/ai-team/media/captions";
import { checkScreenWords } from "@/lib/ai-team/media/screen-words";
import { lookNotes } from "@/lib/ai-team/media/script";
import { aiTeamContext, screenWordsDeps, videoDeps } from "@/lib/ai-team/server";
import { MIX_PROBLEM } from "@/lib/ai-team/words";

/**
 * What people do on the Videos pages: write a script, approve or refuse it, and have a video
 * made again. Open to anyone who may give an AI employee a task, because approving a script
 * gives one. Each is audited under the person's own name by the access check.
 *
 * Nothing here posts anything anywhere. A finished video is a file to watch and download.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SET_UP = "The AI team is not connected to its AI provider yet, so a video cannot be made. The developer needs to finish setting it up.";
const failed = (message: string): AiTeamFormState => ({ status: "error", message });
/** The message, then each problem on a line of its own: the form shows them as a list. */
const refused = (out: Extract<PostResult, { ok: false }>): AiTeamFormState => failed([out.message, ...(out.problems ?? [])].join("\n"));

function text(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}
const all = (fd: FormData, name: string) => fd.getAll(name).map((v) => (typeof v === "string" ? v : ""));

function idOf(fd: FormData): string | undefined {
  const id = text(fd, "id");
  return UUID.test(id) ? id : undefined;
}

const page = (id: string) => `/admin/ai-team/videos/${id}`;

/** Start the video's task once the page has been sent. The scheduled job picks it up if this does not finish. */
async function startSoon(postId: string) {
  const ctx = aiTeamContext();
  if (!ctx) return;
  const [post] = await getDb().select({ taskId: aiMediaPosts.videoTaskId, state: aiMediaPosts.state }).from(aiMediaPosts).where(eq(aiMediaPosts.id, postId)).limit(1);
  const taskId = post?.state === "making" ? post.taskId : null;
  if (taskId) after(() => advanceTask(ctx, taskId).catch((err) => console.error("[ai-team] could not start a video's task", { taskId, err })));
}

/** Write a new script, or change one that has not been approved yet. It is held to the script checks before it is stored. */
export async function saveScriptAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: id ? "update" : "create", detail: id ? "changed a video's script" : "wrote a video's script" });
  const [say, show, see, move] = [all(fd, "say"), all(fd, "show"), all(fd, "see"), all(fd, "move")];
  // A scene left wholly empty is one the person added and did not use.
  const scenes = say
    .map((spoken, i) => ({ say: spoken, show: (show[i] ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean), see: see[i] ?? "", move: move[i] ?? "" }))
    .filter((s) => s.say.trim() || s.show.length || s.see.trim() || s.move.trim());
  const out = await writeScript(videoDeps(), actor.userId, { title: text(fd, "title"), idea: text(fd, "idea"), scenes, look: lookNotes(text(fd, "look")) }, { postId: id });
  if (!out.ok) return refused(out);
  revalidatePath("/admin/ai-team/videos");
  redirect(page(out.id));
}

/**
 * Approve the script a person has just read, and start its video: the voice is made, then the
 * video is given to the AI employee who makes them. `hash` is the fingerprint of the script as the
 * page showed it, so a script changed in the meantime is not approved.
 */
export async function approveScriptAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: "update", detail: "approved a video's script" });
  if (!id) return failed("That video could not be found.");
  if (!aiTeamContext()) return failed(NOT_SET_UP);
  const out = await approveScript(videoDeps(), actor.userId, id, text(fd, "hash"));
  revalidatePath("/admin/ai-team", "layout");
  if (!out.ok) return refused(out);
  await startSoon(id);
  redirect(page(id));
}

export async function refuseScriptAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: "update", detail: "refused a video's script" });
  if (!id) return failed("That video could not be found.");
  const out = await refuseScript(videoDeps(), id, text(fd, "reason"));
  if (!out.ok) return refused(out);
  revalidatePath("/admin/ai-team/videos");
  redirect(page(id));
}

/** Write or change the words to post with a video. They are checked, and nothing is posted. */
export async function saveCaptionsAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: "update", detail: "changed the words to post with a video" });
  if (!id) return failed("That video could not be found.");
  const out = await saveCaptions(videoDeps(), id, Object.fromEntries(PLATFORMS.map((p) => [p.key, text(fd, p.key)])));
  if (!out.ok) return refused(out);
  revalidatePath(page(id));
  redirect(page(id));
}

/** Carry on with an approved video that stopped before its task was given: the voice could not be made, or nothing could start then. */
export async function continueVideoAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: "update", detail: "started an approved video" });
  if (!id) return failed("That video could not be found.");
  if (!aiTeamContext()) return failed(NOT_SET_UP);
  const out = await continueVideo(videoDeps(), actor.userId, id);
  revalidatePath("/admin/ai-team", "layout");
  if (!out.ok) return refused(out);
  await startSoon(id);
  redirect(page(id));
}

/** Have the video made again from the same approved script and the same voice. A new task, with its own spending limit. */
export async function makeAgainAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: "update", detail: "had a video made again" });
  if (!id) return failed("That video could not be found.");
  if (!aiTeamContext()) return failed(NOT_SET_UP);
  const out = await makeAgain(videoDeps(), actor.userId, id);
  revalidatePath("/admin/ai-team", "layout");
  if (!out.ok) return refused(out);
  await startSoon(id);
  redirect(page(id));
}

/** Do the final sound mix now, without waiting for the scheduled job, or try it again after it could not be done. */
export async function mixVideoAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: "update", detail: "asked for a video's final sound mix" });
  if (!id) return failed("That video could not be found.");
  const deps = videoDeps();
  const [post] = await deps.db.select({ id: aiMediaPosts.id, state: aiMediaPosts.state, videoTaskId: aiMediaPosts.videoTaskId }).from(aiMediaPosts).where(eq(aiMediaPosts.id, id)).limit(1);
  const file = post ? await shownFile(deps.db, post) : null;
  if (!file) return failed("That video has no file yet.");
  const out = await finishVideo(deps, file.id);
  if (!out.done) return failed(out.problem ? `The sound could not be mixed: ${MIX_PROBLEM[out.problem]}. The video as it was handed in is still here. Tell the developer.` : "There is nothing to mix: the video was handed in without its music as a separate file.");
  revalidatePath(page(id));
  redirect(page(id));
}

/** Have the words on screen read and compared with the approved script. It costs a few cents, so it is done only when a person asks. */
export async function checkWordsAction(_prev: AiTeamFormState, fd: FormData): Promise<AiTeamFormState> {
  const id = idOf(fd);
  const actor = await requireAiTeam("aiteam:assign", { entity: "ai_media_posts", entityId: id, action: "update", detail: "asked for a video's words on screen to be checked" });
  if (!id) return failed("That video could not be found.");
  const deps = screenWordsDeps();
  const [post] = await deps.db.select({ id: aiMediaPosts.id, state: aiMediaPosts.state, videoTaskId: aiMediaPosts.videoTaskId }).from(aiMediaPosts).where(eq(aiMediaPosts.id, id)).limit(1);
  const file = post ? await shownFile(deps.db, post) : null;
  if (!file) return failed("That video has no file yet.");
  const out = await checkScreenWords(deps, actor.userId, file.id);
  if (!out.ok) return failed(out.message);
  revalidatePath(page(id));
  redirect(page(id));
}
