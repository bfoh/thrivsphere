import { it } from "node:test";
import assert from "node:assert/strict";
import { meetingToReturnTo } from "./return-to";

it("returns people to their meeting after signing in, and nowhere else", () => {
  const path = `/meet/${"a".repeat(24)}`;
  assert.equal(meetingToReturnTo(path), path);
  assert.equal(meetingToReturnTo(`https://thrivsphere.org${path}`), path);
  assert.equal(meetingToReturnTo(`https://evil.example${path}`), path, "only ever the path, on our own site");
  assert.equal(meetingToReturnTo("/join"), "/join");
  for (const bad of [undefined, "/join/x", "/join?to=//evil.example", "/admin", "//evil.example/meet/x", "javascript:alert(1)", `${path}/../../admin`, `${path}?x=1`, [path]]) {
    assert.equal(meetingToReturnTo(bad), null);
  }
});
