import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { aiMediaFiles, aiMediaPosts, type AiMediaChecks } from "@/db/schema";
import { VIDEO } from "../config";
import { Mp4Error, formatProblems, readMp4, type VideoFacts } from "../media/mp4";
import { STUDIO } from "../media/studio";
import { readWav, secondsOf } from "../media/wav";
import { DAY_MS } from "../rules";
import type { OutputFile } from "../runtime/types";
import { defineTool, type TaskOutputs } from "./types";

/** The guides a motion designer is given. Their text is kept at the provider, not here. */
export const MOTION_GUIDES = ["ts-art-direction", "ts-motion-craft", "ts-transitions", "ts-scene-recipes", "ts-film-review", "ts-brand-and-rules", "ts-short-form-platforms", "ts-creative-ideas"];

/** A file's own name, whatever folder the listing gives with it. */
const named = (file: OutputFile, name: string) => file.name.split("/").pop() === name;

/**
 * The newest file of that name. Writing a file again leaves the older copy listed too, and the
 * order of the list is the provider's own, so the time each was made decides. Where the provider
 * gives no time, the last one listed is taken.
 */
export const newestNamed = (files: OutputFile[], name: string): OutputFile | null =>
  files.filter((f) => named(f, name)).reduce<OutputFile | null>((newest, f) => (!newest || f.madeAt >= newest.madeAt ? f : newest), null);

/**
 * A file the computer has just written can take a little while to be listed. So the list is read
 * again, a few times, before the file is taken to be missing.
 */
const LOOKS = { tries: 6, pauseMs: 5_000 } as const;

async function findOutput(outputs: TaskOutputs, name: string, pause: (ms: number) => Promise<void>): Promise<OutputFile | null> {
  for (let attempt = 0; attempt < LOOKS.tries; attempt++) {
    const found = newestNamed(await outputs.list(), name);
    if (found) return found;
    if (attempt < LOOKS.tries - 1) await pause(LOOKS.pauseMs);
  }
  return null;
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const AGAIN = `Fix that, film it again to ${STUDIO.outputs}/${STUDIO.film}, and call submit_video again.`;

/**
 * Hand in the finished video.
 *
 * The AI employee names nothing and sends nothing: this code looks in its task's own outputs
 * folder for the one file name it was told to use, fetches it, and reads it for itself. A file
 * that is not the one format every platform takes, or is not exactly as long as the approved
 * voice, is refused with the reason, so it can be put right. A file that passes is kept in
 * private storage with its SHA-256. What the AI employee says about its own file counts for
 * nothing.
 */
export const submitVideo = defineTool({
  key: VIDEO.tool,
  label: "Make a video and hand it in",
  did: "Handed in a video.",
  explains:
    "Lets it make a video on a computer of its own and hand the file in. The computer is new for each task and can reach nothing: no website, nothing of ours. The system fetches the file, checks its format and length for itself, and keeps it for a person to watch and download. Nothing is posted anywhere.",
  description:
    `Hands in the finished video. It takes no input: the system looks for ${STUDIO.outputs}/${STUDIO.film} on your computer, fetches it and checks it. ` +
    `It must be an MP4 with H.264 picture at 1080 by 1920 and 30 frames a second, AAC sound at 48 kHz, the index at the front, and exactly as long as the voice. The kit's recorder makes exactly that. ` +
    `If ${STUDIO.score} (the music and effects alone, which the recorder writes) is beside it, that is fetched too. If the video is refused you are told why: fix that, film it again to the same path and call this again.`,
  input: z.object({}),
  reads: ["task"],
  changes: "files_video",
  loosest: "auto",
  limitPerTask: VIDEO.handInsPerTask,
  seconds: 150,
  computer: "studio",
  guides: MOTION_GUIDES,
  finishes: `Film the finished video to ${STUDIO.outputs}/${STUDIO.film} and call submit_video. If it is refused, fix what it names, film it again and call submit_video again.`,
  async run({ db, now, task, outputs, store, pause }) {
    if (!outputs || !store) return { ok: false, code: "not_set_up", text: "Videos cannot be handed in here yet. Say so with submit_result and stop.", failed: true };
    const [post] = await db.select().from(aiMediaPosts).where(eq(aiMediaPosts.videoTaskId, task.id)).limit(1);
    if (!post || !post.narration) return { ok: false, code: "no_script", text: "This task has no approved script, so there is no video to hand in. Say so with submit_result and stop." };

    const wait = pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const listed = await findOutput(outputs, STUDIO.film, wait);
    if (!listed) return { ok: false, code: "no_video", text: `There is no ${STUDIO.film} in ${STUDIO.outputs}/. Film the video to exactly that path, then call submit_video again.` };
    if (listed.bytes > STUDIO.mostFilmBytes) return { ok: false, code: "video_too_large", text: `The video is ${Math.round(listed.bytes / 1e6)} MB. The most allowed is ${Math.round(STUDIO.mostFilmBytes / 1e6)} MB. ${AGAIN}` };

    const film = await outputs.fetch(listed, STUDIO.mostFilmBytes);
    let facts: VideoFacts;
    try {
      facts = readMp4(film);
    } catch (err) {
      if (!(err instanceof Mp4Error)) throw err;
      return { ok: false, code: "video_refused", text: `The video was not accepted: it could not be read as an MP4 (${err.message}). ${AGAIN}` };
    }
    const problems = formatProblems(facts, { shape: "9x16", seconds: post.narration.timings.seconds });
    if (problems.length) return { ok: false, code: "video_refused", text: `The video was not accepted. ${problems.join(" ")} ${AGAIN}` };

    // The music and effects alone, for our own sound mix. It is used only if it reads as sound of the film's own length.
    let score: Buffer | null = null;
    const scoreListed = newestNamed(await outputs.list(), STUDIO.score);
    if (scoreListed && scoreListed.bytes <= STUDIO.mostScoreBytes) {
      try {
        const bytes = await outputs.fetch(scoreListed, STUDIO.mostScoreBytes);
        if (Math.abs(secondsOf(readWav(bytes)) - facts.seconds) <= 0.5) score = bytes;
      } catch {
        score = null;
      }
    }
    const checks: AiMediaChecks = { format: [], score: score !== null };
    const video = facts.video[0];
    const told = `The video was fetched and checked: ${video.width} by ${video.height}, ${facts.seconds.toFixed(2)} seconds, the right format.${score ? "" : ` No usable ${STUDIO.score} was beside it, so its sound is kept as you mixed it.`} Now call submit_result with a short account.`;

    // A trial keeps nothing.
    if (task.dryRun) return { ok: true, text: told };

    const hash = sha256(film);
    const folder = `ai-media/${post.id}/${task.id}`;
    const blobPath = `${folder}/9x16-${hash.slice(0, 16)}.mp4`;
    const scorePath = score ? `${folder}/score-${sha256(score).slice(0, 16)}.wav` : null;
    await store.put(blobPath, film, "video/mp4");
    if (score && scorePath) await store.put(scorePath, score, "audio/wav");

    const [before] = await db
      .select({ blobPath: aiMediaFiles.blobPath, scorePath: aiMediaFiles.scorePath, finalPath: aiMediaFiles.finalPath })
      .from(aiMediaFiles)
      .where(and(eq(aiMediaFiles.taskId, task.id), eq(aiMediaFiles.shape, "9x16")))
      .limit(1);
    const values = {
      blobPath,
      sha256: hash,
      bytes: film.length,
      millis: Math.round(facts.seconds * 1000),
      width: video.width,
      height: video.height,
      scorePath,
      // A new file has had no sound mix of ours: whatever was mixed from the file before it is put aside.
      finalPath: null,
      finalSha256: null,
      finalBytes: null,
      mixedAt: null,
      checks,
      deleteAfter: new Date(now().getTime() + VIDEO.keepDays * DAY_MS),
      createdAt: now(),
    };
    // One file for a task and a shape: handing in again replaces it.
    let kept: { id: string };
    try {
      [kept] = await db
        .insert(aiMediaFiles)
        .values({ postId: post.id, taskId: task.id, shape: "9x16", ...values })
        .onConflictDoUpdate({ target: [aiMediaFiles.taskId, aiMediaFiles.shape], set: values })
        .returning({ id: aiMediaFiles.id });
    } catch (err) {
      // Not recorded, so nothing points to what was just stored. It is removed, unless it is the very file already on record.
      for (const path of [blobPath, scorePath]) {
        if (path && path !== before?.blobPath && path !== before?.scorePath) await store.remove(path).catch(() => {});
      }
      throw err;
    }
    // The files it replaces are no longer on record, so they are removed. One that cannot be removed is only left behind.
    for (const old of [before?.blobPath, before?.scorePath, before?.finalPath]) {
      if (old && old !== blobPath && old !== scorePath) await store.remove(old).catch((err) => console.error("[ai-team] could not remove a replaced video file", { err }));
    }
    return { ok: true, text: told, resultRef: `ai_media_files:${kept.id}`, audit: { action: "create", entity: "ai_media_files", entityId: kept.id } };
  },
});
