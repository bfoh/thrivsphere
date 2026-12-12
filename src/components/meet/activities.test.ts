import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Pacer, applyTogether, breathAt, lasts, readTogether, type Together } from "./activities";
import { pinch } from "./layout";
import { readOp } from "./board";

const ID = "0b1c2d3e-0000-4000-8000-000000000000";
const poll = { k: "poll", question: "How was that?", options: ["Calmer", "The same"] } as const;
const start = (what: unknown, more = {}) => ({ do: "start", id: ID, age: 0, what, ...more });

describe("doing something together", () => {
  it("accepts only proper activities from other browsers", () => {
    for (const good of [start({ k: "breathe", breath: "box", minutes: 3 }), start({ k: "quiet", minutes: 20 }), start({ k: "senses" }), start({ k: "words", text: "Hello" }), start(poll), { do: "stop" }, { do: "vote", id: ID, choice: 1 }]) assert.ok(readTogether(good), JSON.stringify(good));
    for (const bad of [null, 5, {}, start({ k: "breathe", breath: "toString", minutes: 3 }), start({ k: "quiet", minutes: 600 }), start({ k: "quiet", minutes: 1.5 }), start({ k: "words", text: " " }), start({ k: "words", text: "x".repeat(301) }), start({ ...poll, options: ["One"] }), start({ k: "senses" }, { id: "<b>" }), start({ k: "senses" }, { age: -1 }), start({ k: "senses" }, { age: 1e9 }), { do: "vote", id: ID, choice: 9 }, { do: "vote", id: ID, choice: "1" }]) {
      assert.equal(readTogether(bad), null, JSON.stringify(bad));
    }
  });

  it("lets only a host start and stop, and anyone answer", () => {
    const go = readTogether(start(poll))!;
    assert.equal(applyTogether(null, go, "cara", false, 1000), null);
    let t: Together = applyTogether(null, go, "pat", true, 1000);
    t = applyTogether(t, { do: "vote", id: ID, choice: 1 }, "cara", false, 2000);
    t = applyTogether(t, { do: "vote", id: ID, choice: 0 }, "cara", false, 3000);
    assert.deepEqual(t?.votes, { cara: 0 }, "a change of mind replaces the first answer");
    assert.equal(applyTogether(t, { do: "vote", id: ID, choice: 5 }, "cara", false, 3000), t);
    assert.equal(applyTogether(t, { do: "stop" }, "cara", false, 4000), t);
    assert.equal(applyTogether(t, { do: "stop" }, "pat", true, 4000), null);
  });

  it("keeps answers when someone arriving late is told again", () => {
    let t = applyTogether(null, readTogether(start(poll))!, "pat", true, 1000);
    t = applyTogether(t, { do: "vote", id: ID, choice: 1 }, "cara", false, 2000);
    t = applyTogether(t, readTogether(start(poll, { age: 4000 }))!, "pat", true, 5000);
    assert.deepEqual(t?.votes, { cara: 1 });
    assert.equal(t?.began, 1000, "timed from when it began, not when they were told");
  });

  it("breathes in step", () => {
    assert.deepEqual(breathAt("slow", 0), { say: "Breathe in", left: 4, full: 0 });
    assert.deepEqual(breathAt("slow", 4000), { say: "Breathe out", left: 6, full: 1 });
    assert.equal(breathAt("slow", 10_000).say, "Breathe in");
    assert.deepEqual(breathAt("box", 5000), { say: "Hold", left: 3, full: 1 });
    assert.deepEqual(breathAt("box", 13_000), { say: "Hold", left: 3, full: 0 });
    for (let ms = 0; ms < 40_000; ms += 137) for (const b of ["slow", "box"] as const) assert.ok(breathAt(b, ms).full >= 0 && breathAt(b, ms).full <= 1);
    assert.equal(lasts({ k: "senses" }), 150_000);
    assert.equal(lasts({ k: "words", text: "x" }), null);
  });

  it("holds back a flood from one person without silencing the others", () => {
    const p = new Pacer(2, 1000);
    assert.deepEqual([p.allow("a", 0), p.allow("a", 10), p.allow("a", 20), p.allow("b", 20), p.allow("a", 1001)], [true, true, false, true, true]);
  });
});

describe("magnifying a shared screen", () => {
  const still = { k: 1, x: 0, y: 0 };
  it("keeps what is under the fingers where it is", () => {
    const v = pinch(still, [100, 50], [100, 50], 2, 800, 600);
    assert.deepEqual(v, { k: 2, x: -100, y: -50 });
  });
  it("can't be lost off the edge, or made smaller than it was", () => {
    const far = pinch({ k: 2, x: 0, y: 0 }, [0, 0], [5000, -5000], 1, 800, 600);
    assert.deepEqual(far, { k: 2, x: 400, y: -300 });
    assert.deepEqual(pinch(far, [0, 0], [0, 0], 0.1, 800, 600), still);
    assert.equal(pinch(still, [0, 0], [0, 0], 99, 800, 600).k, 5);
  });
});

it("draws on a screen from either video service", () => {
  const line = (s: string) => ({ o: "p", id: "stroke-1", s, c: 0, w: 0, p: [0, 0] });
  assert.ok(readOp(line(ID)));
  assert.ok(readOp(line("TR_VSabcdef123")));
  assert.equal(readOp(line("../admin")), null);
});
