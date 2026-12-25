import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BRAND_COLOURS, contrastRatio } from "@/lib/brand-tokens";
import { signposts } from "@/data/site";
import { arrived, unopened, type Arrived } from "../../../mobile/src/call/unopened";
import { HELP_LINES } from "../../../mobile/src/lib/help";
import { brand, colour } from "../../../mobile/src/lib/theme";

/** The app keeps its own copy of a few things, so that they work with no signal. They must not drift. */
describe("what the phone app copies from the website", () => {
  it("has the same colours", () => {
    assert.deepEqual({ ...brand }, { ...BRAND_COLOURS });
  });
  it("has text dark enough to read on the backgrounds it is used on", () => {
    for (const [text, back] of [
      ["ink", "warmWhite"], ["navySoft", "warmWhite"], ["link", "white"], ["link", "warmWhite"], ["navy", "gold"], ["navy", "goldWash"],
      ["navy", "tealWash"], ["danger", "dangerWash"], ["white", "danger"], ["goldLight", "navy"], ["white", "navy"],
    ] as const) assert.ok(contrastRatio(colour[text], colour[back]) >= 4.5, `${text} on ${back}`);
  });
  it("has the same crisis numbers, and they dial what they say", () => {
    const digits = (s: string) => s.replace(/\D/g, "");
    const site = readFileSync("src/components/NotCrisisNotice.tsx", "utf8") + signposts.map((s) => s.phone ?? "").join("\n");
    for (const h of HELP_LINES) {
      assert.ok(site.includes(h.number), h.name);
      assert.ok(digits(h.number).endsWith(digits(h.dial)), h.name);
    }
    for (const must of ["999", "116 123"]) assert.ok(HELP_LINES.slice(0, 2).some((h) => h.number === must));
  });
});

describe("noticing a call the phone can't open", () => {
  // Counted on a test call, with the right key and with the wrong one.
  const sound = (packets: number, samples: number, concealed: number): Arrived => ({ kind: "audio", packets, frames: 0, samples, concealed });
  const picture = (packets: number, frames: number): Arrived => ({ kind: "video", packets, frames, samples: 0, concealed: 0 });
  it("leaves a good call alone", () => {
    assert.equal(unopened(sound(1499, 741120, 1794), sound(3021, 1463040, 23754), 30), false);
    assert.equal(unopened(picture(521, 144), picture(2024, 594), 30), false);
  });
  it("finds sound and pictures that arrive and can't be opened", () => {
    assert.equal(unopened(sound(1500, 960000, 957000), sound(3014, 1944960, 1931927), 30), true);
    assert.equal(unopened(picture(900, 0), picture(2649, 0), 30), true);
  });
  it("doesn't mistake a quiet microphone, or a picture just starting, for a fault", () => {
    assert.equal(unopened(sound(20, 960000, 950000), sound(35, 1248000, 1237000), 6), false);
    assert.equal(unopened(picture(0, 0), picture(60, 0), 6), false);
  });
  it("reads the phone's own report", () => {
    assert.deepEqual(arrived([{ type: "codec" }, { type: "inbound-rtp", kind: "video", packetsReceived: 5, framesDecoded: 2 }]), picture(5, 2));
    assert.equal(arrived([{ type: "outbound-rtp", kind: "video" }]), null);
  });
});
