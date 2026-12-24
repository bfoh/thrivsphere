import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { AiAuditEntry } from "../audit";
import type { ToolSettings } from "../rules";
import { saveSettings } from "../settings";
import { aiWorld } from "../testing/setup";
import { runTool } from "./run";
import { submitResult } from "./submit-result";
import { defineTool, type ToolDef, type ToolOutcome } from "./types";

let ran = 0;
const make = (key: string, o: Partial<ToolDef> & { result?: () => Promise<ToolOutcome> } = {}) =>
  defineTool({
    key,
    label: key,
    explains: "",
    description: key,
    input: z.object({ what: z.string().min(1) }),
    reads: ["task"],
    changes: "nothing",
    loosest: "auto",
    ...o,
    async run() {
      ran++;
      return o.result ? o.result() : { ok: true, text: "fine" };
    },
  });

const read = make("read");
const file = make("file", { changes: "files_draft", result: async () => ({ ok: true, text: "filed", resultRef: "things:9", audit: { action: "create", entity: "things", entityId: "9" } }) });
const own = make("own", { result: async () => ({ ok: false, code: "not_this_task", text: "That does not belong to this task." }) });
const boom = make("boom", {
  result: async () => {
    throw new Error("secret detail that must not reach the model");
  },
});
const slow = make("slow", { seconds: 0.05, result: () => new Promise<ToolOutcome>(() => {}) });
const ALL = [submitResult, read, file, own, boom, slow];

type W = Awaited<ReturnType<typeof aiWorld>>;
let w: W;
let audits: AiAuditEntry[];
beforeEach(async () => {
  ran = 0;
  w = await aiWorld({ tools: ALL });
  audits = [];
});

async function call(name: string, input: unknown, tools?: ToolSettings) {
  const hired = await w.hire({ tools });
  const task = await w.give(hired);
  const out = await runTool({ db: w.db, now: w.ctx.now, task, employee: hired.employee, version: hired.version, research: w.ctx.research, tools: ALL, audit: async (e) => void audits.push(e) }, { id: "toolu_1", name, input });
  return { out, task, hired };
}

describe("every tool call, in this order", () => {
  it("first the stop switch: nothing runs while everything is stopped", async () => {
    await saveSettings(w.db, { stoppedAt: w.clock.now }, w.clock.now);
    for (const tool of ALL) {
      const { out } = await call(tool.key, { what: "x", summary: "x" });
      assert.deepEqual([out.outcome, out.code], ["refused", "stopped"], tool.key);
    }
    assert.equal(ran, 0);
    assert.ok(audits.every((a) => a.action === "permission_denied"));
  });

  it("then whether this version may use the tool at all", async () => {
    for (const [name, tools] of [
      ["read", { read: "off" }],
      ["read", {}],
      ["no_such_tool", { read: "auto" }],
      ["constructor", { read: "auto" }],
    ] as const) {
      const { out } = await call(name, { what: "x" }, tools);
      assert.deepEqual([out.outcome, out.code], ["refused", "not_allowed"], name);
    }
    assert.equal(ran, 0);
    assert.equal(audits.filter((a) => a.action === "permission_denied").length, 4);
  });

  it("a tool that must ask first is not run: approval arrives with the inbox", async () => {
    const { out } = await call("file", { what: "x" }, { file: "ask" });
    assert.deepEqual([out.outcome, out.code], ["refused", "needs_approval"]);
    assert.equal(ran, 0);
  });

  it("then the per-task limit", async () => {
    const hired = await w.hire();
    const task = await w.give(hired);
    const ctx = { db: w.db, now: w.ctx.now, task, employee: hired.employee, version: hired.version, research: w.ctx.research, tools: ALL, audit: async (e: AiAuditEntry) => void audits.push(e) };
    assert.equal((await runTool(ctx, { id: "a", name: "submit_result", input: { summary: "Done." } })).outcome, "ok");
    await w.db.insert(w.schema.aiTaskSteps).values({ taskId: task.id, kind: "tool", tool: "submit_result", outcome: "ok" });
    const again = await runTool(ctx, { id: "b", name: "submit_result", input: { summary: "Done again." } });
    assert.deepEqual([again.outcome, again.code], ["refused", "limit_reached"]);
  });

  it("then the input against the tool's own schema", async () => {
    for (const input of [{}, { what: "" }, { what: 5 }, null, "text", { what: ["x"] }]) {
      const { out } = await call("read", input);
      assert.deepEqual([out.outcome, out.code], ["refused", "bad_input"], JSON.stringify(input));
    }
    assert.equal(ran, 0);
    const { out } = await call("read", { what: 5 });
    assert.match(out.text, /what/);
  });

  it("then the tool's own checks, whose refusal is passed on and put on record with its code and none of its words", async () => {
    const { out, hired, task } = await call("own", { what: "x" });
    assert.deepEqual([out.outcome, out.code, out.text], ["refused", "not_this_task", "That does not belong to this task."]);
    assert.deepEqual(audits, [{ aiEmployeeId: hired.employee.id, action: "permission_denied", entity: "ai_tasks", entityId: task.id, detail: "tool own: not_this_task" }]);
  });

  it("and last an audit row, in the AI employee's own name", async () => {
    const { out, hired, task } = await call("file", { what: "x" });
    assert.deepEqual([out.outcome, out.code, out.resultRef], ["ok", "ok", "things:9"]);
    assert.deepEqual(audits, [{ aiEmployeeId: hired.employee.id, action: "create", entity: "things", entityId: "9", detail: "tool file: ok" }]);

    const plain = await call("read", { what: "x" });
    assert.deepEqual(audits.at(-1), { aiEmployeeId: plain.hired.employee.id, action: "view", entity: "ai_tasks", entityId: plain.task.id, detail: "tool read: ok" });
    assert.notEqual(task.id, plain.task.id);
  });
});

describe("a tool that goes wrong", () => {
  it("is reported as failed, without its error reaching the model", async () => {
    const { out } = await call("boom", { what: "x" });
    assert.deepEqual([out.outcome, out.code], ["failed", "error"]);
    assert.equal(out.text.includes("secret detail"), false);
  });

  it("is stopped at its time limit", async () => {
    const { out } = await call("slow", { what: "x" });
    assert.deepEqual([out.outcome, out.code], ["failed", "timeout"]);
  });
});
