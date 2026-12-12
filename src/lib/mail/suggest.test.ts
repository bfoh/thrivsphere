import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseRecipients } from "./recipients";
import { alreadyIn, choose, pieceAt, suggest } from "./suggest";

const people = [
  { address: "dan@frith.test", name: "Dan Frith" },
  { address: "beth.cole@example.org", name: "Beth Cole" },
  { address: "info@bethel.test", name: "" },
  { address: "zoe@example.org", name: "Zoë O'Neil" },
  { address: "elizabeth@example.org", name: "" },
];
const found = (q: string, skip?: Set<string>) => suggest(people, q, skip).map((p) => p.address);

describe("suggesting people", () => {
  it("matches the start of a name or any part of an address, before anything in the middle", () => {
    assert.deepEqual(found("beth"), ["beth.cole@example.org", "info@bethel.test", "elizabeth@example.org"]);
    assert.deepEqual(found("COLE"), ["beth.cole@example.org"]);
    assert.deepEqual(found("dan f"), ["dan@frith.test"]);
    assert.deepEqual(found("zoe o"), ["zoe@example.org"]);
    assert.deepEqual(found("neil"), ["zoe@example.org"]);
  });
  it("stays quiet when there is nothing useful to offer", () => {
    assert.deepEqual(found(""), []);
    assert.deepEqual(found("  "), []);
    assert.deepEqual(found("nobody"), []);
    assert.deepEqual(found("dan@frith.test"), []);
    assert.deepEqual(found("beth", alreadyIn("Beth Cole <beth.cole@example.org>", "info@bethel.test")), ["elizabeth@example.org"]);
  });
  it("looks only at the address being typed", () => {
    const text = `"Cole, Beth" <beth.cole@example.org>, dan; zo`;
    assert.equal(pieceAt(text, text.length).typed, "zo");
    assert.equal(pieceAt(text, text.indexOf("dan") + 2).typed, "da");
    assert.equal(pieceAt("", 0).typed, "");
  });
  it("puts the person in and leaves the rest alone", () => {
    const text = "dan@frith.test, be, zoe@example.org";
    const r = choose(text, 18, people[1]);
    assert.equal(r.text, "dan@frith.test, Beth Cole <beth.cole@example.org>, zoe@example.org");
    assert.equal(r.text.slice(r.cursor), "zoe@example.org");
    assert.deepEqual(choose("be", 2, people[1]), { text: "Beth Cole <beth.cole@example.org>, ", cursor: 35 });
    assert.deepEqual(parseRecipients(choose("", 0, { address: "a@b.co", name: "Lee, Ann" }).text), { people: [{ address: "a@b.co", name: "Lee, Ann" }], invalid: [] });
  });
});
