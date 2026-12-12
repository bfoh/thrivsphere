import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { START, STEPS, nextPace, signalOf, type Pace, type Reading } from "./pace";

const fine: Reading = { availableKbps: 5000, loss: 0, rttMs: 40, busy: false };
const weak: Reading = { availableKbps: 260, loss: 0.02, rttMs: 200, busy: false };
const awful: Reading = { availableKbps: 60, loss: 0.4, rttMs: 900, busy: false };
const run = (p: Pace, r: Reading, n: number, best = 0) => {
  const steps: number[] = [];
  for (let i = 0; i < n; i++) steps.push((p = nextPace(p, r, best)).step);
  return { p, steps, changes: steps.filter((s, i) => i > 0 && s !== steps[i - 1]).length };
};

describe("how good a picture to send", () => {
  it("reaches the best picture within ten seconds on a good line, and stays there", () => {
    const { steps } = run(START, fine, 60);
    assert.equal(steps[5], 0);
    assert.ok(steps.slice(5).every((s) => s === 0));
  });
  it("comes down within a few seconds on a weak one, but keeps a picture", () => {
    const { steps } = run({ ...START, step: 0 }, weak, 12);
    assert.equal(STEPS[steps[11]].height, 240);
    assert.ok(STEPS[steps[4]].height <= 360);
  });
  it("stops the picture only when even the smallest can't get through", () => {
    assert.equal(STEPS[run(START, awful, 20).p.step].height, 0);
    assert.notEqual(STEPS[run(START, weak, 60).p.step].height, 0);
  });
  it("ignores one bad moment", () => {
    let p = run(START, fine, 10).p;
    p = nextPace(p, awful);
    assert.equal(p.step, 0);
    assert.equal(run(p, fine, 5).p.step, 0);
  });
  it("doesn't swing up and down on a line that can only just carry the next size", () => {
    // Good at 360, not at 540.
    let p: Pace = { ...START, step: 2 };
    let changes = 0;
    for (let i = 0; i < 300; i++) {
      const before = p.step;
      p = nextPace(p, p.step >= 2 ? { ...fine, availableKbps: 560 } : { ...fine, availableKbps: 520, loss: 0.12 });
      if (p.step !== before) changes++;
    }
    assert.ok(changes <= 16, `${changes} changes in ten minutes`);
  });
  it("does without the figures some browsers leave out", () => {
    assert.equal(run(START, { availableKbps: null, loss: null, rttMs: null, busy: false }, 20).p.step, 0);
    assert.ok(run({ ...START, step: 0 }, { availableKbps: null, loss: 0.2, rttMs: null, busy: false }, 8).p.step > 0);
  });
  it("eases off when the phone itself can't keep up", () => {
    assert.ok(run({ ...START, step: 0 }, { ...fine, busy: true }, 12).p.step >= 1);
  });
  it("goes no higher than is wanted", () => {
    assert.ok(run(START, fine, 60, 2).steps.every((s) => s >= 2));
  });
  it("puts a connection into words", () => {
    assert.equal(signalOf({ rttMs: 40, loss: 0, jitterMs: 5 }), 3);
    assert.equal(signalOf({ rttMs: 300, loss: 0, jitterMs: 5 }), 2);
    assert.equal(signalOf({ rttMs: 40, loss: 0.2, jitterMs: null }), 1);
  });
});
