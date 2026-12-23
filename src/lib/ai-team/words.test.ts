import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { onlyCanStart, stoppedLine, taskNow, whenWords } from "./words";

const now = new Date("2026-12-23T16:30:00Z");

describe("the AI team's sentences", () => {
  it("says when in UK time, today or by date", () => {
    assert.equal(whenWords(new Date("2026-12-23T14:02:00Z"), now), "today at 14:02");
    assert.equal(whenWords(new Date("2026-12-21T09:05:00Z"), now), "on 21 Dec at 09:05");
    // 23:30 UTC in June is half past midnight the next day in the UK.
    assert.equal(whenWords(new Date("2026-06-30T23:30:00Z"), new Date("2026-07-01T08:00:00Z")), "today at 00:30");
  });
  it("says who stopped the team, to the person reading", () => {
    const at = new Date("2026-12-23T14:02:00Z");
    assert.equal(stoppedLine({ byId: "dana", byName: "  Dana Reid ", at }, "ama", now), "Stopped by Dana today at 14:02.");
    assert.equal(stoppedLine({ byId: "dana", byName: "Dana Reid", at }, "dana", now), "Stopped by you today at 14:02.");
    // Someone whose account has gone is not "you", whoever is reading.
    assert.equal(stoppedLine({ byId: null, byName: null, at: new Date("2026-12-20T14:02:00Z") }, undefined, now), "Stopped by a colleague on 20 Dec at 14:02.");
  });
  it("says who may start it again", () => {
    assert.equal(onlyCanStart(["Ama Owusu T."], false), "Only Ama can start them again.");
    assert.equal(onlyCanStart(["Ama Owusu T."], true), "Only you can start them again.");
    assert.equal(onlyCanStart(["Ama B", "Kofi K"], true), "Only Ama or Kofi can start them again.");
    assert.equal(onlyCanStart(["Ama B", null], false), "Only Ama or a colleague can start them again.");
    assert.equal(onlyCanStart([], false, "the AI team"), "Only the founder can start the AI team again.");
  });
  it("says where an unfinished task stands", () => {
    assert.equal(taskNow({ state: "waiting", startedAt: new Date("2026-12-23T13:40:00Z") }), "Waiting for an answer.");
    assert.equal(taskNow({ state: "working", startedAt: new Date("2026-12-23T13:40:00Z") }), "Started at 13:40.");
    assert.equal(taskNow({ state: "queued", startedAt: null }), "Not started yet.");
  });
});
