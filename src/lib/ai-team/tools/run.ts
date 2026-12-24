import { and, eq, sql } from "drizzle-orm";
import { aiTaskSteps } from "@/db/schema";
import type { AiAuditEntry } from "../audit";
import { TIMING } from "../config";
import { mayUse } from "../rules";
import type { ToolCall } from "../runtime/types";
import { readSettings } from "../settings";
import type { ToolContext, ToolDef } from "./types";

export type ToolRun = {
  /** waiting: the call's result is a person's answer, which has not come yet. */
  outcome: "ok" | "refused" | "failed" | "waiting";
  /** A fixed code for the log: `ok`, or why not. */
  code: string;
  /** What the model is told. */
  text: string;
  resultRef?: string;
};

const refuse = (code: string, text: string): ToolRun => ({ outcome: "refused", code, text });

/** How long one call to a tool may take. A name that is not a tool of ours gets the default. */
export const toolSeconds = (tool: ToolDef | undefined) => tool?.seconds ?? TIMING.defaultToolSeconds;

/**
 * Run one tool call an AI employee has asked for.
 *
 * Every call takes the same checks in the same order, and a tool's own code runs only after all
 * of them pass: the stop switch; whether this version may use the tool at all; the per-task
 * limit; the input against the tool's schema. Then the tool's own checks, then an audit row.
 * A call that is refused at any of these is put on record too, with why as a fixed code.
 *
 * The model's request is never trusted. What it may do was decided when its version was saved.
 */
export async function runTool(ctx: ToolContext & { tools: ToolDef[]; audit: (e: AiAuditEntry) => Promise<void> }, call: ToolCall): Promise<ToolRun> {
  const { db, task, employee, version } = ctx;
  const denied = (run: ToolRun) =>
    ctx.audit({ aiEmployeeId: employee.id, action: "permission_denied", entity: "ai_tasks", entityId: task.id, detail: `tool ${call.name.slice(0, 64)}: ${run.code}` }).then(() => run);

  if ((await readSettings(db)).stoppedAt) return denied(refuse("stopped", "All AI employees have been stopped. Do nothing more."));

  const tool = ctx.tools.find((t) => t.key === call.name);
  const grant = tool ? mayUse(version, tool.key) : null;
  if (!tool || !grant) return denied(refuse("not_allowed", "You are not allowed to do that. Carry on without it, or say what you need."));
  // Acting only after a person approves arrives with the inbox. Until then such a call is not run.
  if (grant === "ask") return denied(refuse("needs_approval", "That needs a person's approval, which is not available yet."));

  if (tool.limitPerTask) {
    const [used] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(aiTaskSteps)
      .where(and(eq(aiTaskSteps.taskId, task.id), eq(aiTaskSteps.tool, tool.key), eq(aiTaskSteps.outcome, "ok")));
    if ((used?.n ?? 0) >= tool.limitPerTask) return denied(refuse("limit_reached", "You have used that as many times as this task allows."));
  }

  const input = tool.input.safeParse(call.input);
  if (!input.success) return denied(refuse("bad_input", `That was not in the expected form: ${input.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).slice(0, 5).join("; ")}`));

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([
      tool.run(ctx, input.data),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), toolSeconds(tool) * 1000);
      }),
    ]);
    // Refused for what it held, such as personal details or an address that leads away: on record, with the fixed code and none of its words.
    if (!out.ok) return out.failed ? { outcome: "failed", code: out.code, text: out.text } : denied(refuse(out.code, out.text));
    await ctx.audit({
      aiEmployeeId: employee.id,
      action: out.audit?.action ?? "view",
      entity: out.audit?.entity ?? "ai_tasks",
      entityId: out.audit?.entityId ?? task.id,
      detail: `tool ${tool.key}: ok`,
    });
    if (out.waitsFor) return { outcome: "waiting", code: "asked", text: "" };
    return { outcome: "ok", code: "ok", text: out.text, resultRef: out.resultRef };
  } catch (err) {
    const timedOut = err instanceof Error && err.message === "timeout";
    console.error("[ai-team] tool failed", { tool: tool.key, taskId: task.id, timedOut });
    return { outcome: "failed", code: timedOut ? "timeout" : "error", text: timedOut ? "That took too long and was stopped." : "That did not work. Nothing was changed." };
  } finally {
    clearTimeout(timer);
  }
}
