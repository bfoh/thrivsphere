import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { FRAMES, takeFrames } from "./frames";

const ffmpeg = join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg");
const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b.at(-2) === 0xff && b.at(-1) === 0xd9;
/** The width of a JPEG, read from its own header. */
function jpegWidth(b: Buffer): number {
  for (let i = 2; i < b.length - 9; ) {
    if (b[i] !== 0xff) return -1;
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return b.readUInt16BE(i + 7);
    i += 2 + b.readUInt16BE(i + 2);
  }
  return -1;
}

describe("stills from a finished video", () => {
  let dir = "";
  const video = (name: string, seconds: number) => {
    const file = join(dir, name);
    execFileSync(ffmpeg, ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc=size=270x480:rate=30:duration=${seconds}`, "-pix_fmt", "yuv420p", file]);
    return file;
  };
  before(() => { dir = mkdtempSync(join(tmpdir(), "frames-test-")); });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("takes the first frame and one every two seconds after it", async () => {
    const frames = await takeFrames(video("five.mp4", 5));
    assert.equal(frames.length, 3); // at 0, 2 and 4 seconds
    assert.ok(frames.every(isJpeg));
    assert.ok(frames.every((f) => jpegWidth(f) === FRAMES.width));
  });

  it("takes the gap and the width it is given", async () => {
    const frames = await takeFrames(video("four.mp4", 4), { everySeconds: 1, width: 128 });
    assert.equal(frames.length, 4);
    assert.equal(jpegWidth(frames[0]), 128);
  });

  it("never takes more than a 90 second video gives", async () => {
    const frames = await takeFrames(video("long.mp4", 12), { everySeconds: 0.2 });
    assert.equal(frames.length, FRAMES.most);
    assert.equal((await takeFrames(join(dir, "long.mp4"), { everySeconds: 0.2, most: 50 })).length, 50);
  });

  it("says so when the file is not a video", async () => {
    const file = join(dir, "not-a-video.mp4");
    writeFileSync(file, "this is text");
    await assert.rejects(takeFrames(file), /could not be read/);
  });

  it("refuses a gap or a width that makes no sense", async () => {
    await assert.rejects(takeFrames("unused.mp4", { everySeconds: 0 }), /gap above zero/);
    await assert.rejects(takeFrames("unused.mp4", { width: 3 }), /gap above zero/);
  });
});
