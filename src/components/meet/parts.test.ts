import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BOARD, EMPTY_BOARD, apply, readOp, readState, strokeAt, type BoardState } from "./board";
import { FILE_LIMIT, fileProblem, isImage, safeName, typeFor } from "./files";
import { bestGrid, contain } from "./layout";

const line = (id: string, p = [0, 0, 100, 100]) => ({ o: "p" as const, id, s: BOARD, c: 0, w: 0, p });

describe("drawing", () => {
  it("accepts only proper operations from other browsers", () => {
    assert.ok(readOp(line("stroke-1")));
    for (const bad of [null, 1, {}, { ...line("stroke-1"), c: 99 }, { ...line("stroke-1"), p: [1] }, { ...line("stroke-1"), p: [1, -5] }, { ...line("stroke-1"), p: [1, 1.5] }, { ...line("stroke-1"), s: "javascript:" }, { ...line("<b>"), p: [1, 1] }, { o: "show", on: "yes" }, { o: "drop" }]) {
      assert.equal(readOp(bad), null, JSON.stringify(bad));
    }
  });
  it("lets people rub out their own lines, and a host anyone's", () => {
    let b = apply(apply(EMPTY_BOARD, line("from-ann"), "ann-id", false), line("from-bob"), "bob-id", false);
    b = apply(b, { o: "x", id: "from-ann" }, "bob-id", false);
    assert.equal(b.strokes.length, 2);
    assert.deepEqual(apply(b, { o: "clear", s: BOARD }, "bob-id", false).strokes.map((s) => s.id), ["from-ann"]);
    assert.equal(apply(b, { o: "clear", s: BOARD }, "host-id", true).strokes.length, 0);
  });
  it("won't let one person add to another's line", () => {
    const b = apply(EMPTY_BOARD, line("from-ann"), "ann-id", false);
    assert.equal(apply(b, line("from-ann", [5, 5]), "bob-id", false), b);
  });
  it("stays a manageable size however much is sent", () => {
    let b: BoardState = EMPTY_BOARD;
    for (let i = 0; i < 1600; i++) b = apply(b, line(`stroke-${i}`), "ann-id", false);
    assert.equal(b.strokes.length, 1500);
  });
  it("drops the bad lines from a copy of the board, and refuses a huge one", () => {
    const good = apply(EMPTY_BOARD, line("stroke-1"), "ann-id-1", false);
    const read = readState({ open: true, strokes: [...good.strokes, { id: "x" }, null] });
    assert.equal(read?.strokes.length, 1);
    assert.equal(readState({ strokes: new Array(1501).fill(good.strokes[0]) }), null);
  });
  it("finds the line under the rubber", () => {
    const { strokes } = apply(EMPTY_BOARD, line("stroke-1", [0, 5000, 10000, 5000]), "ann-id", false);
    assert.equal(strokeAt(strokes, BOARD, 4000, 5050, 16 / 9)?.id, "stroke-1");
    assert.equal(strokeAt(strokes, BOARD, 4000, 9000, 16 / 9), null);
    assert.equal(strokeAt(strokes, "TR_other", 4000, 5000, 16 / 9), null);
  });
});

describe("files in a meeting", () => {
  it("allows documents and pictures only", () => {
    for (const ok of ["a.pdf", "A.PNG", "plan.docx"]) assert.equal(fileProblem(ok, 10), null, ok);
    for (const bad of ["a.html", "a.svg", "a.exe", "a.pdf.js", "noending", "a.docm", "a.zip"]) assert.ok(fileProblem(bad, 10), bad);
    assert.ok(fileProblem("a.pdf", FILE_LIMIT + 1));
    assert.ok(fileProblem("a.pdf", undefined));
    assert.ok(fileProblem("a.pdf", 0));
  });
  it("makes names safe without changing what they are", () => {
    assert.equal(safeName("../../etc/plan.pdf"), "plan.pdf");
    assert.equal(safeName("C:\\x\\plan.pdf"), "plan.pdf");
    assert.equal(safeName("invoice\u202Efdp.exe"), "invoicefdp.exe");
    assert.equal(safeName("a<b>\n.pdf"), "a_b_.pdf");
    assert.ok(safeName(`${"x".repeat(300)}.pdf`).endsWith(".pdf"));
    assert.ok(safeName(`${"x".repeat(300)}.pdf`).length <= 91);
  });
  it("goes by the ending, not the sender's word", () => {
    assert.equal(typeFor("a.pdf"), "application/pdf");
    assert.equal(typeFor("a.html"), "application/octet-stream");
    assert.equal(isImage("a.svg"), false);
  });
});

describe("the grid", () => {
  it("fits everyone in at 16 by 9", () => {
    for (const n of [1, 2, 3, 4, 7, 12, 25]) {
      const g = bestGrid(n, 1280, 720);
      const rows = Math.ceil(n / g.columns);
      assert.ok(g.columns * g.width + (g.columns - 1) * 12 <= 1280, `${n} across`);
      assert.ok(rows * g.height + (rows - 1) * 12 <= 721, `${n} down`);
    }
  });
  it("stacks two people on a phone and sets them side by side on a desktop", () => {
    assert.equal(bestGrid(2, 360, 640).columns, 1);
    assert.equal(bestGrid(2, 1600, 700).columns, 2);
  });
  it("copes with nothing to show", () => {
    assert.deepEqual(contain(0, 0, 100, 100), { width: 0, height: 0 });
    assert.deepEqual(contain(1920, 1080, 960, 960), { width: 960, height: 540 });
  });
});
