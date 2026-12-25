import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { aiMediaFiles, aiMediaPosts, aiTasks } from "@/db/schema";
import type { Db } from "../context";
import { ffmpegProgram } from "./frames";
import { Mp4Error, formatProblems, readMp4 } from "./mp4";
import { KEEPS_ITS_VIDEO } from "./posts";
import type { FileStore } from "./store";

/**
 * The final sound mix of a video, done here.
 *
 * The AI employee hands in its picture and, as a file of its own, the music and effects. This
 * code lays the approved voice over that music, lowers the music while the voice speaks, and
 * writes the file a person is given. The picture is copied as it is, not made again. So the
 * voice in the finished video is the take that was approved, by construction: nobody has to
 * check it by ear, and nothing the AI employee did to the sound of its own file can change it.
 *
 * ffmpeg comes from the `ffmpeg-static` package and is run as a separate program (frames.ts).
 */
export const MIX = { timeoutMs: 120_000, perRun: 3 } as const;

/** Fixed codes for why a mix was not done, kept with the file. */
export type MixProblem = "files_missing" | "failed" | "not_the_format";

const STEREO = "aformat=sample_rates=48000:channel_layouts=stereo";
/**
 * The same mix the studio kit's recorder uses for the AI employee's own checks: the music at a
 * quarter of its level, pressed further down while the voice speaks, the voice untouched, and a
 * limiter so that nothing clips.
 */
const FILTER = `[1:a]${STEREO},volume=0.25[m];[2:a]${STEREO},asplit=2[v][key];[m][key]sidechaincompress=threshold=0.02:ratio=5:attack=20:release=500[duck];[duck][v]amix=inputs=2:normalize=0:duration=longest,alimiter=limit=0.89[a]`;

function run(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    // The comments in this file that say turbopackIgnore tell the build that a path is worked out
    // when the code runs (a temporary folder, the program's own place). See frames.ts.
    execFile(/* turbopackIgnore: true */ ffmpegProgram(), args, { timeout: MIX.timeoutMs, maxBuffer: 1 << 20 }, (err, _out, stderr) => {
      if (err) reject(new Error(`The sound could not be mixed: ${String(stderr || err.message).trim().slice(0, 300)}`));
      else resolve();
    });
  });
}

/** The film with its picture untouched and its sound replaced by our mix of the music and the voice. `seconds` is the film's length. */
export async function mixSound(input: { film: Buffer; score: Buffer; voice: Buffer; seconds: number }): Promise<Buffer> {
  if (!(input.seconds > 0)) throw new Error("A mix needs the film's length.");
  const dir = await mkdtemp(join(tmpdir(), "mix-"));
  try {
    const [film, score, voice, out] = ["film.mp4", "score.wav", "voice.wav", "final.mp4"].map((name) => join(/* turbopackIgnore: true */ dir, name));
    await Promise.all([writeFile(/* turbopackIgnore: true */ film, input.film), writeFile(/* turbopackIgnore: true */ score, input.score), writeFile(/* turbopackIgnore: true */ voice, input.voice)]);
    await run([
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
      "-i", film, "-i", score, "-i", voice,
      "-filter_complex", FILTER,
      // The picture as it was handed in, and our sound. Nothing else from the file is carried over.
      "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
      "-t", String(input.seconds), "-map_metadata", "-1", "-movflags", "+faststart", out,
    ]);
    return await readFile(/* turbopackIgnore: true */ out);
  } finally {
    await rm(/* turbopackIgnore: true */ dir, { recursive: true, force: true });
  }
}

type Deps = { db: Db; now: () => Date; store: FileStore };

/**
 * Do the final mix for one handed-in file, if it has not been done: read the picture, the music
 * and the approved voice from storage, mix, check that the result is still the one format, keep
 * it and record it. Returns whether the file now has its final version. A file handed in with no
 * music of its own has nothing to mix: it stays as it was made, and the page says so.
 */
export async function finishVideo(deps: Deps, fileId: string): Promise<{ done: boolean; problem?: MixProblem }> {
  const [row] = await deps.db
    .select({ file: aiMediaFiles, narration: aiMediaPosts.narration })
    .from(aiMediaFiles)
    .innerJoin(aiMediaPosts, eq(aiMediaPosts.id, aiMediaFiles.postId))
    .where(eq(aiMediaFiles.id, fileId))
    .limit(1);
  if (!row) return { done: false };
  const { file, narration } = row;
  if (file.finalPath) return { done: true };
  if (!file.scorePath || !narration) return { done: false };

  const problem = async (code: MixProblem) => {
    await deps.db
      .update(aiMediaFiles)
      .set({ checks: sql`${aiMediaFiles.checks} || ${JSON.stringify({ mixProblem: code })}::jsonb` })
      .where(and(eq(aiMediaFiles.id, file.id), eq(aiMediaFiles.sha256, file.sha256)));
    return { done: false, problem: code };
  };

  const [film, score, voice] = await Promise.all([deps.store.get(file.blobPath), deps.store.get(file.scorePath), deps.store.get(narration.blobPath)]);
  if (!film || !score || !voice) return problem("files_missing");
  // The voice must be the take that was approved, and the picture the file that was checked.
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  if (sha(voice) !== narration.sha256 || sha(film) !== file.sha256) return problem("files_missing");

  let mixed: Buffer;
  try {
    mixed = await mixSound({ film, score, voice, seconds: file.millis / 1000 });
  } catch (err) {
    console.error("[ai-team] the final sound mix failed", { fileId, err });
    return problem("failed");
  }
  try {
    if (formatProblems(readMp4(mixed), { shape: "9x16", seconds: narration.timings.seconds }).length) return problem("not_the_format");
  } catch (err) {
    if (err instanceof Mp4Error) return problem("not_the_format");
    throw err;
  }

  const finalSha256 = sha(mixed);
  const finalPath = `${file.blobPath.slice(0, file.blobPath.lastIndexOf("/"))}/final-${finalSha256.slice(0, 16)}.mp4`;
  await deps.store.put(finalPath, mixed, "video/mp4");
  // Recorded only if the file on record is still the one that was mixed: a newer hand-in is mixed on its own.
  const [kept] = await deps.db
    .update(aiMediaFiles)
    .set({ finalPath, finalSha256, finalBytes: mixed.length, mixedAt: deps.now(), checks: sql`${aiMediaFiles.checks} - 'mixProblem'` })
    .where(and(eq(aiMediaFiles.id, file.id), eq(aiMediaFiles.sha256, file.sha256), isNull(aiMediaFiles.finalPath)))
    .returning({ id: aiMediaFiles.id });
  if (kept) return { done: true };
  // Not recorded: another call mixed it first, or a newer file was handed in. Ours is removed,
  // unless the record names this very path. A mix of the same files comes out the same byte for
  // byte, so two calls at once store one file: removing it would take the one on record.
  const [stands] = await deps.db.select({ finalPath: aiMediaFiles.finalPath }).from(aiMediaFiles).where(eq(aiMediaFiles.id, file.id)).limit(1);
  if (stands?.finalPath !== finalPath) await deps.store.remove(finalPath).catch(() => {});
  return { done: stands?.finalPath === finalPath };
}

/**
 * For the scheduled job: the final mix of files whose task has ended in a way that leaves its
 * video standing (posts.ts), and that are still waiting for it. A few each run, and none once `until` has passed: a mix can take two
 * minutes, and the job has other work after it. One that could not be mixed is not tried again
 * by the job; a person can ask for it from the video's page.
 */
export async function finishVideos(deps: Deps, until: number = Infinity): Promise<number> {
  const waiting = await deps.db
    .select({ id: aiMediaFiles.id })
    .from(aiMediaFiles)
    .innerJoin(aiTasks, eq(aiTasks.id, aiMediaFiles.taskId))
    .where(and(inArray(aiTasks.state, KEEPS_ITS_VIDEO), isNull(aiMediaFiles.finalPath), isNotNull(aiMediaFiles.scorePath), sql`${aiMediaFiles.checks}->>'mixProblem' is null`))
    .orderBy(asc(aiMediaFiles.createdAt))
    .limit(MIX.perRun);
  let done = 0;
  for (const { id } of waiting) {
    if (Date.now() > until) break;
    try {
      if ((await finishVideo(deps, id)).done) done++;
    } catch (err) {
      console.error("[ai-team] could not do a video's final sound mix", { id, err });
    }
  }
  return done;
}
