import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RATE, writeWav } from "./wav";

/** Small films and sounds for the tests, made here with this project's own copy of ffmpeg. Used only by the tests. */
const ffmpeg = join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg");

/** A script that passes every check: no price, no claim, the business spoken of in the third person. */
export const TEST_SCRIPT = {
  title: "The small print",
  idea: "The offer has small print, and the small print is good news.",
  look: { ground: "deep green", type: "large and plain" },
  scenes: [
    { say: "Free. And yes, there is an asterisk. Here is the small print, set in large print.", show: ["Free"], see: "One word fills the frame.", move: "The asterisk drops in." },
    { say: "Free is the introductory chat, twenty minutes with ThriveSphere, online, with nothing to pay and nothing to sign.", show: ["Introductory chat", "20 minutes"], see: "Two lines of type.", move: "They slide up." },
    { say: "Book a free chat at thrivsphere dot org whenever it suits.", show: ["Book a free chat", "thrivsphere.org"], see: "The address.", move: "It settles." },
  ],
};

const CAPTION = [
  "Twenty minutes, online, free.",
  "That is our introductory chat: ask questions and learn how ThriveSphere works. Non-clinical wellbeing support for adults.",
  "Book a free chat at thrivsphere.org",
  "ThriveSphere is not an emergency service.",
  "#ThriveSphereWellbeing #Wellbeing",
].join("\n\n");
/** Words to post with a video that pass every check. */
export const TEST_CAPTIONS = { instagram: CAPTION, facebook: CAPTION, tiktok: CAPTION, youtubeTitle: "Free, with small print", youtube: CAPTION };
/** The test script as an AI employee sends it. */
export const TEST_PROPOSAL = { ...TEST_SCRIPT, look: Object.entries(TEST_SCRIPT.look).map(([part, note]) => ({ part, note })), captions: TEST_CAPTIONS };

export type TestFilm = { size?: string; rate?: number; seconds?: number; sound?: boolean; indexFirst?: boolean; soundRate?: number; tone?: number };

/** A test card with a tone, as an MP4 in the one format unless told otherwise. */
export function testFilm(o: TestFilm = {}): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "film-test-"));
  try {
    const file = join(dir, "film.mp4");
    const seconds = o.seconds ?? 6;
    execFileSync(ffmpeg, [
      "-nostdin", "-loglevel", "error",
      "-f", "lavfi", "-i", `testsrc=size=${o.size ?? "1080x1920"}:rate=${o.rate ?? 30}:duration=${seconds}`,
      ...(o.sound === false ? [] : ["-f", "lavfi", "-i", `sine=frequency=${o.tone ?? 220}:sample_rate=${o.soundRate ?? 48000}:duration=${seconds}`, "-c:a", "aac", "-ac", "2"]),
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      ...(o.indexFirst === false ? [] : ["-movflags", "+faststart"]),
      file,
    ]);
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A steady tone as a stereo WAV: stands for the music and effects a film is handed in with. */
export function testScore(seconds: number, hz = 330): Buffer {
  const samples = new Int16Array(Math.round(seconds * RATE));
  for (let i = 0; i < samples.length; i++) samples[i] = Math.round(Math.sin((i * 2 * Math.PI * hz) / RATE) * 6000);
  return writeWav({ samples, sampleRate: RATE }, 2);
}

/**
 * A database that fails one chosen write, once: it stands for a call that is cut off just before
 * that statement. `cutBefore("update", table, 2)` lets two updates of that table through and
 * fails the third.
 */
export function cutOffDb<T extends object>(db: T) {
  const faults: { op: string; table: unknown; skip: number }[] = [];
  const proxy = new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop === "insert" || prop === "update" || prop === "delete") {
        return (table: unknown) => {
          const i = faults.findIndex((f) => f.op === prop && f.table === table);
          if (i >= 0) {
            if (faults[i].skip > 0) faults[i].skip--;
            else {
              faults.splice(i, 1);
              throw new Error("cut off here");
            }
          }
          return (value as (t: unknown) => unknown).call(target, table);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { db: proxy as T, cutBefore: (op: "insert" | "update" | "delete", table: unknown, skip = 0) => void faults.push({ op, table, skip }) };
}
