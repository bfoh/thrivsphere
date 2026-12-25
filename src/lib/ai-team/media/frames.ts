import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Stills from a finished video, for the check that reads the words on screen. They are taken here,
 * by this application's own copy of ffmpeg, and never by the computer that made the video: a check
 * must not trust the thing it is checking.
 *
 * ffmpeg comes from the `ffmpeg-static` package and is run as a separate program. None of that
 * package's code is loaded into this application.
 */
export const FRAMES = { everySeconds: 2, width: 540, most: 46, timeoutMs: 60_000 } as const;

export function ffmpegProgram(): string {
  return process.env.FFMPEG_BIN || join(process.cwd(), "node_modules", "ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
}

function run(args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    // The comment tells the build that this path is worked out when it runs. Without it, the build
    // cannot tell which file is meant and brings the whole project along with every page that mixes.
    execFile(/* turbopackIgnore: true */ ffmpegProgram(), args, { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, _out, stderr) => {
      if (err) reject(new Error(`The video could not be read: ${String(stderr || err.message).trim().slice(0, 300)}`));
      else resolve();
    });
  });
}

/**
 * One still at the start and one every `everySeconds` after it, as JPEGs `width` pixels wide, in
 * the order they appear. A 90 second video, the longest allowed, gives 46.
 */
export async function takeFrames(file: string, opts: { everySeconds?: number; width?: number; most?: number } = {}): Promise<Buffer[]> {
  const every = opts.everySeconds ?? FRAMES.everySeconds;
  const width = opts.width ?? FRAMES.width;
  if (!(every > 0) || !Number.isInteger(width) || width < 16) throw new Error("Stills need a gap above zero and a width of at least 16 pixels.");
  const dir = await mkdtemp(join(tmpdir(), "frames-"));
  try {
    await run(
      [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-i", file,
        // The first frame, then each frame that comes at least `every` seconds after the last one kept.
        "-vf", `select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,${every})',scale=${width}:-2`,
        "-fps_mode", "vfr", "-frames:v", String(opts.most ?? FRAMES.most), "-q:v", "4", join(dir, "f-%03d.jpg"),
      ],
      FRAMES.timeoutMs
    );
    const names = (await readdir(/* turbopackIgnore: true */ dir)).filter((n) => n.endsWith(".jpg")).sort();
    return Promise.all(names.map((n) => readFile(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ dir, n))));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
