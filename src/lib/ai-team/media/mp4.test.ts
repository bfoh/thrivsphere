import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { Mp4Error, formatProblems, readMp4 } from "./mp4";

const ffmpeg = join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg");

describe("reading a finished video's header", () => {
  let dir = "";
  /** A small test film made here: a test card and a tone. */
  const film = (name: string, o: { size?: string; rate?: number; seconds?: number; sound?: boolean; indexFirst?: boolean; soundRate?: number; codec?: string } = {}) => {
    const file = join(dir, name);
    const seconds = o.seconds ?? 6;
    execFileSync(ffmpeg, [
      "-nostdin", "-loglevel", "error",
      "-f", "lavfi", "-i", `testsrc=size=${o.size ?? "1080x1920"}:rate=${o.rate ?? 30}:duration=${seconds}`,
      ...(o.sound === false ? [] : ["-f", "lavfi", "-i", `sine=frequency=220:sample_rate=${o.soundRate ?? 48000}:duration=${seconds}`, "-c:a", "aac", "-ac", "2"]),
      "-c:v", o.codec ?? "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      ...(o.indexFirst === false ? [] : ["-movflags", "+faststart"]),
      file,
    ]);
    return readFileSync(file);
  };
  before(() => { dir = mkdtempSync(join(tmpdir(), "mp4-test-")); });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("reads what a right file holds, and finds nothing wrong with it", () => {
    const facts = readMp4(film("right.mp4"));
    assert.deepEqual(facts.video, [{ codec: "avc1", profile: facts.video[0].profile, width: 1080, height: 1920, frames: 180, fps: 30, colour: 1 }]);
    assert.deepEqual(facts.audio, [{ codec: "mp4a", channels: 2, sampleRate: 48000 }]);
    assert.ok(Math.abs(facts.seconds - 6) < 0.05, String(facts.seconds));
    assert.equal(facts.indexFirst, true);
    assert.deepEqual(formatProblems(facts, { shape: "9x16" }), []);
    assert.deepEqual(formatProblems(facts, { shape: "9x16", seconds: 6 }), []);
  });

  it("names each thing that is wrong with a file", () => {
    const facts = readMp4(film("wrong.mp4", { size: "270x480", rate: 25, soundRate: 44100, indexFirst: false }));
    assert.deepEqual(formatProblems(facts, { shape: "9x16" }), [
      "The picture is 270 by 480, not 1080 by 1920.",
      "The picture runs at 25 frames a second, not 30.",
      "The sound is at 44100 samples a second, not 48000.",
      "The file's index is at the end, so it cannot start playing until it has all arrived.",
    ]);
  });

  it("refuses a file with no sound, or with a picture stored another way", () => {
    assert.ok(formatProblems(readMp4(film("silent.mp4", { sound: false, size: "64x64" })), { shape: "9x16" }).includes("The file has no sound."));
    assert.ok(formatProblems(readMp4(film("mpeg4.mp4", { codec: "mpeg4", size: "64x64" })), { shape: "1x1" }).includes("The picture is stored as mp4v, not H.264."));
  });

  it("holds a film to the length of its voice-over, and to 90 seconds", () => {
    const facts = readMp4(film("six.mp4", { size: "64x64" }));
    assert.match(formatProblems(facts, { shape: "9x16", seconds: 7.5 }).join(" "), /The film runs 6(\.\d+)? seconds and the voice-over runs 7\.5\. They must be the same length\./);
    const long = readMp4(film("long.mp4", { size: "32x32", seconds: 91, rate: 1 }));
    assert.match(formatProblems(long, { shape: "9x16" }).join(" "), /The longest allowed is 90\./);
    const short = readMp4(film("short.mp4", { size: "32x32", seconds: 2 }));
    assert.match(formatProblems(short, { shape: "9x16" }).join(" "), /too short to be a film/);
  });

  it("does not take a file's word for its length: the picture's own frames have to add up to it", () => {
    const twelve = film("twelve.mp4", { seconds: 12 });
    // The one number in the header that says how long the whole file runs, changed to say 6 seconds.
    const at = twelve.indexOf(Buffer.from("mvhd", "latin1"));
    const changed = Buffer.from(twelve);
    assert.equal(changed[at + 4], 0);
    changed.writeUInt32BE(6 * changed.readUInt32BE(at + 4 + 12), at + 4 + 16);
    const facts = readMp4(changed);
    assert.equal(facts.seconds, 6);
    assert.match(formatProblems(facts, { shape: "9x16", seconds: 6 }).join(" "), /The file says it runs 6 seconds, but its picture runs 12\./);
    assert.deepEqual(formatProblems(readMp4(twelve), { shape: "9x16", seconds: 12 }), []);
  });

  it("checks each shape against its own size", () => {
    const square = readMp4(film("square.mp4", { size: "1080x1080" }));
    assert.deepEqual(formatProblems(square, { shape: "1x1" }), []);
    assert.deepEqual(formatProblems(square, { shape: "16x9" }), ["The picture is 1080 by 1080, not 1920 by 1080."]);
  });

  it("refuses what is not a video", () => {
    assert.throws(() => readMp4(Buffer.from("this is text, not a film")), Mp4Error);
    assert.throws(() => readMp4(Buffer.alloc(0)), Mp4Error);
    assert.throws(() => readMp4(Buffer.from([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70])), Mp4Error); // a file type and nothing else
  });

  it("refuses a file that was cut short, wherever it was cut", () => {
    const whole = film("cut.mp4", { size: "64x64", seconds: 2 });
    for (const at of [9, 40, 200, whole.length >> 1, whole.length - 1]) assert.throws(() => readMp4(whole.subarray(0, at)), Mp4Error, `cut at ${at}`);
  });

  it("never fails in any other way, whatever a file's header is changed to", () => {
    const whole = film("changed.mp4", { size: "64x64", seconds: 2 });
    // The header is everything before the pictures and the sound, which come last in a file with its index first.
    const header = whole.indexOf(Buffer.from("mdat", "latin1"));
    assert.ok(header > 100);
    let seed = 20261224;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    let refused = 0;
    for (let round = 0; round < 3000; round++) {
      const copy = Buffer.from(whole);
      const changes = 1 + (next() % 3);
      for (let c = 0; c < changes; c++) copy[next() % header] = next() & 0xff;
      try {
        const facts = readMp4(copy);
        formatProblems(facts, { shape: "9x16" });
      } catch (e) {
        assert.ok(e instanceof Mp4Error, `round ${round}: ${(e as Error).stack}`);
        refused++;
      }
    }
    assert.ok(refused > 0);
  });
});
