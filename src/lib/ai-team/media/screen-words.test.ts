import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { SCREEN_WORDS } from "../config";
import { centsToMicro } from "../rules";
import { stopAll } from "../stop";
import { aiWorld } from "../testing/setup";
import { checkScreenWords, comparable, compareWords, readAnswer, type ScreenRead } from "./screen-words";
import { scriptHash, type MediaScript } from "./script";
import { TEST_SCRIPT, testFilm } from "./testing";

const SCRIPT = { ...TEST_SCRIPT, scenes: TEST_SCRIPT.scenes.map((x, i) => ({ ...x, id: `s${i + 1}` })) } as unknown as MediaScript;
/** Every line the script puts on screen, one scene to a still. */
const RIGHT = TEST_SCRIPT.scenes.map((s) => [...s.show]);
const extra = (...stills: string[][]) => compareWords(SCRIPT, [...RIGHT, ...stills], 1).extra.map((e) => e.text);

describe("comparing the words on screen with the script", () => {
  it("finds nothing in a film that shows its script, its captions and the logo", () => {
    const stills = [...RIGHT, ["ThriveSphere", "Mental Wellbeing"], ["and yes, there is"], ["TWENTY MINUTES"], ["thrivsphere dot org"], ["*"]];
    assert.deepEqual(compareWords(SCRIPT, stills, 1), { extra: [], missing: [] });
  });

  it("says what is not in the script and when it is first seen", () => {
    const { extra: found } = compareWords(SCRIPT, [...RIGHT, ["Half price today"], ["Half price today"]], 1);
    assert.deepEqual(found, [{ text: "Half price today", second: 3 }]);
    assert.deepEqual(extra(["30 minutes"]), ["30 minutes"]);
    assert.deepEqual(extra(["£20"]), ["£20"]);
    assert.deepEqual(extra(["thrivesphere.org"]), ["thrivesphere.org"]);
  });

  it("does not take the right words in another order as the script's", () => {
    assert.deepEqual(extra(["chat free"]), ["chat free"]);
  });

  it("lets a line caught once while it moves be cut short, and one that stays has to be right", () => {
    assert.deepEqual(extra(["Introductory ch"]), []);
    assert.deepEqual(extra(["Introductory ch"], ["Introductory ch"]), ["Introductory ch"]);
  });

  it("says which of the script's lines no still shows", () => {
    assert.deepEqual(compareWords(SCRIPT, [["Free"], ["20 minutes"], ["Book a free chat"]], 1).missing, ["Introductory chat", "thrivsphere.org"]);
  });

  it("reads a number, an address and an apostrophe one way", () => {
    assert.deepEqual(comparable("Twenty-five minutes. It’s at Thrivsphere dot org!"), ["25", "minutes", "its", "at", "thrivsphere.org"]);
  });

  it("takes an answer only when it accounts for every still", () => {
    const answer = (...n: number[]) => JSON.stringify({ stills: n.map((still) => ({ still, lines: [`line ${still}`] })) });
    assert.deepEqual(readAnswer(answer(2, 1), 2), [["line 1"], ["line 2"]]);
    for (const bad of [answer(1), answer(1, 1), answer(1, 3), answer(1, 2, 3), "not json", "{}"]) assert.equal(readAnswer(bad, 2), null);
  });
});

describe("checking a finished file", () => {
  let film: Buffer;
  let w: Awaited<ReturnType<typeof aiWorld>>;
  let by: string;
  let fileId: string;
  let answer: Partial<ScreenRead>;
  let asked: number;
  before(() => { film = testFilm({ seconds: 3 }); });

  const check = () =>
    checkScreenWords(
      {
        db: w.db,
        now: w.ctx.now,
        store: w.store,
        reader: async (stills) => {
          asked++;
          assert.equal((await ledger())[0].costMicroUsd, centsToMicro(SCREEN_WORDS.holdCents));
          assert.equal(stills.length, 3);
          return { outcome: "ok", stills: RIGHT, usage: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 }, answered: true, model: "claude-opus-5-6", requestId: "r1", ...answer };
        },
      },
      by,
      fileId
    );
  const ledger = () => w.db.select().from(w.schema.aiUsage);
  const file = async () => (await w.db.select().from(w.schema.aiMediaFiles).where(eq(w.schema.aiMediaFiles.id, fileId)))[0];

  beforeEach(async () => {
    w = await aiWorld();
    by = (await w.staff("dana", "founder")).userId;
    [answer, asked] = [{}, 0];
    const task = await w.give(await w.hire());
    const [post] = await w.db.insert(w.schema.aiMediaPosts).values({ title: "The small print", script: SCRIPT, scriptHash: scriptHash(SCRIPT), state: "ready", videoTaskId: task.id }).returning();
    const path = `ai-media/${post.id}/made.mp4`;
    await w.store.put(path, film, "video/mp4");
    const [made] = await w.db
      .insert(w.schema.aiMediaFiles)
      .values({ postId: post.id, taskId: task.id, shape: "9x16", blobPath: path, sha256: createHash("sha256").update(film).digest("hex"), bytes: film.length, millis: 3000, width: 1080, height: 1920, checks: { format: [], score: true }, deleteAfter: new Date(w.clock.now.getTime() + 86_400_000) })
      .returning();
    fileId = made.id;
  });

  it("keeps the result beside the other checks, records what it cost, and does not pay twice", async () => {
    assert.deepEqual(await check(), { ok: true });
    const { checks } = await file();
    assert.deepEqual([checks.score, checks.words?.stills, checks.words?.extra, checks.words?.missing], [true, 3, [], []]);
    const [row] = await ledger();
    assert.ok(row.costMicroUsd > 0 && row.costMicroUsd < centsToMicro(5));
    assert.deepEqual([row.outcome, row.actorId], ["ok", by]);
    assert.deepEqual(await check(), { ok: true });
    assert.equal(asked, 1);
  });

  it("counts the whole amount held when no answer came, and keeps no result", async () => {
    answer = { outcome: "error", stills: [], answered: false };
    assert.equal((await check()).ok, false);
    assert.equal((await ledger())[0].costMicroUsd, centsToMicro(SCREEN_WORDS.holdCents));
    assert.equal((await file()).checks.words, undefined);
  });

  it("asks nothing when the team is stopped, over its limit, or the stored film has changed", async () => {
    await w.store.put((await file()).blobPath, Buffer.from("something else"), "video/mp4");
    assert.equal((await check()).ok, false);
    await w.store.put((await file()).blobPath, film, "video/mp4");
    await w.db.insert(w.schema.aiUsage).values({ feature: "ai_team", provider: "anthropic", model: "claude-opus-5-6", costMicroUsd: centsToMicro(100_000), outcome: "ok", createdAt: w.clock.now });
    const over = await check();
    assert.ok(!over.ok && /limit/.test(over.message));
    await stopAll({ db: w.db, now: w.ctx.now, advance: async () => {} }, { userId: by, role: "founder", status: "active" });
    const stopped = await check();
    assert.ok(!stopped.ok && /stopped/.test(stopped.message));
    assert.equal(asked, 0);
  });
});
