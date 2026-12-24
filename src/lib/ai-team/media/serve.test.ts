import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PIECE_BYTES, byteRange, fileName, serveBytes } from "./serve";

describe("sending a stored video", () => {
  const bytes = Buffer.from("0123456789");
  const body = async (r: Response) => Buffer.from(await r.arrayBuffer()).toString();

  it("reads the range a player asks for", () => {
    assert.deepEqual(byteRange("bytes=0-1", 10), { first: 0, last: 1 });
    assert.deepEqual(byteRange("bytes=4-", 10), { first: 4, last: 9 });
    assert.deepEqual(byteRange("bytes=-3", 10), { first: 7, last: 9 });
    assert.deepEqual(byteRange("bytes=8-200", 10), { first: 8, last: 9 }, "an end past the file is the end of the file");
    assert.equal(byteRange(null, 10), null);
    assert.equal(byteRange("bytes=0-1,4-5", 10), null, "several ranges at once are answered with the whole file");
    assert.equal(byteRange("lines=1-2", 10), null);
    assert.equal(byteRange("bytes=10-", 10), "bad");
    assert.equal(byteRange("bytes=5-2", 10), "bad");
    assert.equal(byteRange("bytes=-0", 10), "bad");
  });

  it("sends the whole file when no range is asked for", async () => {
    const r = serveBytes(bytes, { range: null, contentType: "video/mp4" });
    assert.equal(r.status, 200);
    assert.equal(await body(r), "0123456789");
    assert.deepEqual([r.headers.get("content-length"), r.headers.get("accept-ranges"), r.headers.get("cache-control"), r.headers.get("content-disposition")], ["10", "bytes", "private, no-store", null]);
  });

  it("sends the range asked for, and says which part of how much it is", async () => {
    const r = serveBytes(bytes, { range: "bytes=2-5", contentType: "video/mp4" });
    assert.equal(r.status, 206);
    assert.equal(await body(r), "2345");
    assert.deepEqual([r.headers.get("content-range"), r.headers.get("content-length")], ["bytes 2-5/10", "4"]);
  });

  it("hands a large file over a piece at a time, whole and in order", async () => {
    const big = Buffer.alloc(PIECE_BYTES * 2 + 1234);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >> 8)) & 255;
    const whole = serveBytes(big, { range: null, contentType: "video/mp4" });
    const reader = whole.body!.getReader();
    const sizes: number[] = [];
    const got: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      sizes.push(value.length);
      got.push(value);
    }
    assert.deepEqual(sizes, [PIECE_BYTES, PIECE_BYTES, 1234]);
    assert.ok(Buffer.concat(got).equals(big));
    assert.equal(whole.headers.get("content-length"), String(big.length));

    const part = serveBytes(big, { range: `bytes=${PIECE_BYTES - 10}-${PIECE_BYTES + 9}`, contentType: "video/mp4" });
    assert.ok(Buffer.from(await part.arrayBuffer()).equals(big.subarray(PIECE_BYTES - 10, PIECE_BYTES + 10)));
  });

  it("refuses a range the file does not have", () => {
    const r = serveBytes(bytes, { range: "bytes=50-", contentType: "video/mp4" });
    assert.deepEqual([r.status, r.headers.get("content-range")], [416, "bytes */10"]);
  });

  it("names a download after the video's title, with nothing in the name that could break the header", () => {
    assert.equal(fileName("The small print", "mp4"), "The-small-print.mp4");
    assert.equal(fileName('x"; filename="evil.exe', "mp4"), "x-filenameevilexe.mp4");
    assert.equal(fileName("Café: 20 minutes\r\nSet-Cookie: a=b", "mp4"), "Cafe-20-minutesSet-Cookie-ab.mp4");
    assert.equal(fileName("???", "mp4"), "video.mp4");
    assert.equal(serveBytes(bytes, { range: null, contentType: "video/mp4", downloadAs: fileName("The small print", "mp4") }).headers.get("content-disposition"), 'attachment; filename="The-small-print.mp4"');
  });
});
