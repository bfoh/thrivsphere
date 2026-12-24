import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { mixSound } from "./mix";
import { formatProblems, readMp4 } from "./mp4";
import { testFilm, testScore } from "./testing";
import { RATE, writeWav } from "./wav";

const ffmpeg = join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg");

describe("the final sound mix", () => {
  let dir = "";
  before(() => { dir = mkdtempSync(join(tmpdir(), "mix-test-")); });
  after(() => rmSync(dir, { recursive: true, force: true }));

  const saved = (name: string, bytes: Buffer) => {
    const file = join(dir, name);
    writeFileSync(file, bytes);
    return file;
  };
  /** A fingerprint of the picture alone, as it is stored in the file. */
  const picture = (file: string) => execFileSync(ffmpeg, ["-nostdin", "-loglevel", "error", "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "md5", "-"]).toString().trim();
  /** The file's sound, decoded: one channel, 48,000 samples a second. */
  const sound = (file: string) => {
    const raw = execFileSync(ffmpeg, ["-nostdin", "-loglevel", "error", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"], { maxBuffer: 64 << 20 });
    return new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  };
  /** How loud the sound is between two moments, from 0 to 1. */
  const level = (samples: Int16Array, from: number, to: number) => {
    let sum = 0;
    const a = Math.round(from * RATE), b = Math.round(to * RATE);
    for (let i = a; i < b; i++) sum += (samples[i] / 32768) ** 2;
    return Math.sqrt(sum / (b - a));
  };
  /** How strongly one note sounds between two moments (the size of that one frequency, from 0 to 1). */
  const note = (samples: Int16Array, hz: number, from: number, to: number) => {
    let re = 0, im = 0;
    const a = Math.round(from * RATE), b = Math.round(to * RATE);
    for (let i = a; i < b; i++) {
      const x = samples[i] / 32768, angle = (2 * Math.PI * hz * i) / RATE;
      re += x * Math.cos(angle);
      im += x * Math.sin(angle);
    }
    return (2 * Math.hypot(re, im)) / (b - a);
  };
  /** A voice that speaks only from two seconds to three: silence, a second of tone, silence. */
  const voice = (seconds: number) => {
    const samples = new Int16Array(Math.round(seconds * RATE));
    for (let i = 2 * RATE; i < 3 * RATE; i++) samples[i] = Math.round(Math.sin((i * 2 * Math.PI * 220) / RATE) * 16000);
    return writeWav({ samples, sampleRate: RATE }, 2);
  };

  it("lays the voice over the music, lowers the music under it, and leaves the picture exactly as it was", async () => {
    const film = testFilm({ seconds: 6, tone: 880 });
    const mixed = await mixSound({ film, score: testScore(6), voice: voice(6), seconds: 6 });

    // Still the one format, and the same length.
    assert.deepEqual(formatProblems(readMp4(mixed), { shape: "9x16", seconds: 6 }), []);
    // The picture was copied, not made again.
    const before = saved("before.mp4", film), after = saved("after.mp4", mixed);
    assert.equal(picture(after), picture(before));

    const heard = sound(after);
    const speaking = level(heard, 2.2, 2.8), musicOnly = level(heard, 4.5, 5.5);
    // The music is there throughout, at about a quarter of the level it was handed in at (0.18 peak, so about 0.03 on average).
    assert.ok(musicOnly > 0.015 && musicOnly < 0.06, `music alone at ${musicOnly}`);
    // The voice is far above it while it speaks.
    assert.ok(speaking > musicOnly * 4, `speaking ${speaking}, music ${musicOnly}`);
    // None of the film's own sound (a tone at 880) is left: where only music plays, the music's own note (330) is what is heard.
    assert.ok(note(sound(before), 880, 4.5, 5.5) > 0.01);
    assert.ok(note(heard, 880, 4.5, 5.5) < note(heard, 330, 4.5, 5.5) / 50, `880: ${note(heard, 880, 4.5, 5.5)}, 330: ${note(heard, 330, 4.5, 5.5)}`);
  });

  it("says so when it is given something that is not a film", async () => {
    await assert.rejects(mixSound({ film: Buffer.from("not a film"), score: testScore(6), voice: voice(6), seconds: 6 }), /The sound could not be mixed/);
    await assert.rejects(mixSound({ film: Buffer.alloc(0), score: testScore(6), voice: voice(6), seconds: 0 }), /needs the film's length/);
  });
});
