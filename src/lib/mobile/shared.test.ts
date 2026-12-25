import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BRAND_COLOURS, contrastRatio } from "@/lib/brand-tokens";
import { signposts } from "@/data/site";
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
