import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PANES, readPanes, writePanes } from "./admin-panes";

describe("the panes", () => {
  const usual = { menu: 252, folders: 216, list: 372, menuClosed: false };
  it("start at the usual sizes", () => {
    for (const v of [undefined, "", "menu=abc&list=", "nonsense"]) assert.deepEqual(readPanes(v), usual);
  });
  it("come back as they were left", () => {
    const p = { menu: 300, folders: 180, list: 500, menuClosed: true };
    assert.deepEqual(readPanes(writePanes(p)), p);
  });
  it("never get too small or too large", () => {
    assert.deepEqual(readPanes("menu=1&folders=99999&list=-5"), { ...usual, menu: PANES.menu.min, folders: PANES.folders.max, list: PANES.list.min });
  });
});
