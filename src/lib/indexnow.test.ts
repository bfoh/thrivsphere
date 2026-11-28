import test from "node:test";
import assert from "node:assert/strict";
import { INDEXNOW_KEY, indexNowPayload } from "./indexnow";

test("the key is a valid IndexNow key", () => {
  assert.match(INDEXNOW_KEY, /^[a-f0-9]{32}$/);
});

test("a notice lists full addresses on this site only, once each", () => {
  const p = indexNowPayload(["/blog/a", "/blog/a", "https://thrivsphere.org/blog", "https://example.com/x"]);
  assert.equal(p.host, "thrivsphere.org");
  assert.equal(p.keyLocation, "https://thrivsphere.org/indexnow-key.txt");
  assert.deepEqual(p.urlList, ["https://thrivsphere.org/blog/a", "https://thrivsphere.org/blog"]);
});
