import Anthropic from "@anthropic-ai/sdk";
import { RUNTIME_USD_PER_HOUR } from "../config";
import { budgetAmount, centsToMicro } from "../rules";
import { RuntimeError, type AgentRuntime, type Cost, type EmployeeSpec, type NormalisedEvent, type Progress, type StartInput, type ToolCall, type ToolResult } from "./types";

/**
 * Claude Managed Agents as the runtime.
 *
 * Anthropic runs the model's loop. This application runs every tool: the agent record holds only
 * custom tools, so each call comes back here as an event and waits for our answer. There is no
 * built-in toolset, no MCP server and no Skill, and the shared environment has no network access.
 *
 * Written against the SDK's types and not yet run against the live service: the first real
 * session is a paid step that waits for the developer's go-ahead.
 */

/** Where the shared environment's id is kept (one row in `ai_settings`). */
export type EnvironmentStore = { read(): Promise<string | null>; save(id: string): Promise<void> };

const text = (value: string) => [{ type: "text" as const, text: value }];
const budget = (cents: number) => ({ type: "limit" as const, max_list_cost: { amount: budgetAmount(cents), currency: "USD" as const } });

function asRuntimeError(what: string, err: unknown): RuntimeError {
  if (err instanceof RuntimeError) return err;
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === "number" ? err.status : null;
    // A refused request will be refused again. A timeout, a clash or a busy service may not be.
    const permanent = status !== null && status >= 400 && status < 500 && ![408, 409, 429].includes(status);
    return new RuntimeError(`${what} failed (${status ?? "no answer"})`, permanent);
  }
  return new RuntimeError(`${what} failed`, false);
}

const gone = (err: unknown) => err instanceof Anthropic.NotFoundError;

/**
 * The provider's own figure for a session, plus its running time, which is billed apart from
 * tokens. Whether the figure already counts cached tokens at their own price is not documented;
 * the first real run compares it with our own count. Until then this may count slightly high,
 * which is the safe side for a limit.
 */
function costOf(session: { usage?: { active_seconds?: number | null; list_cost?: { amount: string } | null } | null }): Cost {
  const activeSeconds = Math.round(session.usage?.active_seconds ?? 0);
  const listCents = Number(session.usage?.list_cost?.amount ?? 0);
  const runtimeMicro = Math.round((activeSeconds / 3600) * RUNTIME_USD_PER_HOUR * 1_000_000);
  return { costMicroUsd: centsToMicro(Number.isFinite(listCents) ? listCents : 0) + runtimeMicro, activeSeconds };
}

const NO_COST: Cost = { costMicroUsd: 0, activeSeconds: 0 };

export class ManagedRuntime implements AgentRuntime {
  readonly name = "managed";

  constructor(
    private client: Anthropic,
    private environment: EnvironmentStore
  ) {}

  private async call<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw asRuntimeError(what, err);
    }
  }

  /** One environment for every AI employee, made the first time it is needed. It can reach nothing. */
  private async environmentId(): Promise<string> {
    const known = await this.environment.read();
    if (known) return known;
    const made = await this.client.beta.environments.create({
      name: "ai-team",
      config: { type: "cloud", networking: { type: "limited", allowed_hosts: [], allow_mcp_servers: false, allow_package_managers: false } },
    });
    await this.environment.save(made.id);
    return made.id;
  }

  async publishVersion(spec: EmployeeSpec) {
    return this.call("publishing the AI employee", async () => {
      const body = {
        model: { id: spec.model, effort: spec.effort as "low" | "medium" | "high" | "xhigh" | "max" },
        system: spec.instructions,
        // The permission setting is restated every time: an update that leaves it out resets it.
        // "Always allow" here only means the call always reaches this application, which decides.
        tools: spec.tools.map((t) => ({
          type: "custom" as const,
          name: t.name,
          description: t.description,
          input_schema: t.inputSchema as { type: "object" },
          permission_policy: { type: "always_allow" as const },
        })),
      };
      const agent = spec.agentId ? await this.client.beta.agents.update(spec.agentId, body) : await this.client.beta.agents.create({ name: spec.label, ...body });
      return { agentId: agent.id, agentVersion: agent.version };
    });
  }

  async startTask(input: StartInput) {
    return this.call("opening the session", async () => {
      const session = await this.client.beta.sessions.create({
        agent: { type: "agent", id: input.agentId, version: input.agentVersion },
        environment_id: await this.environmentId(),
        budget: budget(input.budgetCents),
        metadata: { task: input.taskId },
      });
      return { sessionId: session.id };
    });
  }

  async readProgress(sessionId: string, cursor: string | null): Promise<Progress> {
    return this.call("reading the session", async () => {
      let session;
      try {
        session = await this.client.beta.sessions.retrieve(sessionId);
      } catch (err) {
        if (gone(err)) return { status: "gone" as const, started: false, pendingToolCalls: [], events: [], cursor, cost: NO_COST };
        throw err;
      }

      // From the cursor's own moment, inclusive: the last event comes again, and is recorded once.
      const raw = [];
      for await (const event of this.client.beta.sessions.events.list(sessionId, { order: "asc", limit: 100, ...(cursor ? { "created_at[gte]": cursor } : {}) })) raw.push(event);

      const events: NormalisedEvent[] = [];
      let latest = cursor;
      for (const e of raw) {
        const at = "processed_at" in e && e.processed_at ? e.processed_at : null;
        if (at && (!latest || new Date(at) > new Date(latest))) latest = at;
        if (e.type === "agent.message") {
          const said = e.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
          if (said) events.push({ id: e.id, at: at ? new Date(at) : null, kind: "message", text: said });
        } else if (e.type === "session.error") {
          events.push({ id: e.id, at: at ? new Date(at) : null, kind: "error", code: e.error.type, text: e.error.message });
        }
      }

      const started = cursor !== null || raw.some((e) => e.type === "user.message");
      const done = (status: Progress["status"], pendingToolCalls: ToolCall[] = []): Progress => ({ status, started, pendingToolCalls, events, cursor: latest, cost: costOf(session) });

      if (session.status === "terminated") return done("failed");
      if (session.status !== "idle") return done("running");

      const idle = raw.findLast((e) => e.type === "session.status_idle");
      // Idle with nothing said about why: a session that has not been given its brief yet.
      if (!idle || idle.type !== "session.status_idle") return done("running");
      const why = idle.stop_reason;
      if (why.type === "end_turn") return done("finished");
      if (why.type === "budget_reached") return done("budget_reached");
      if (why.type === "refusal") return done("declined");
      if (why.type === "retries_exhausted") return done("failed");

      // Waiting on tool calls. Leave out any whose result has already been sent.
      const answered = new Set(raw.flatMap((e) => (e.type === "user.custom_tool_result" ? [e.custom_tool_use_id] : [])));
      const wanted = why.event_ids.filter((id) => !answered.has(id));
      if (!wanted.length) return done("running");
      const uses = new Map<string, ToolCall>();
      for (const e of raw) if (e.type === "agent.custom_tool_use") uses.set(e.id, { id: e.id, name: e.name, input: e.input });
      if (wanted.some((id) => !uses.has(id))) {
        // Asked for before the cursor: look the calls up from the start.
        for await (const e of this.client.beta.sessions.events.list(sessionId, { order: "asc", limit: 100, types: ["agent.custom_tool_use"] })) {
          if (e.type === "agent.custom_tool_use") uses.set(e.id, { id: e.id, name: e.name, input: e.input });
        }
      }
      const pending = wanted.flatMap((id) => uses.get(id) ?? []);
      return pending.length ? done("waiting_for_tools", pending) : done("running");
    });
  }

  async sendToolResults(sessionId: string, results: ToolResult[]) {
    if (!results.length) return;
    await this.call("sending tool results", () =>
      this.client.beta.sessions.events.send(sessionId, {
        events: results.map((r) => ({ type: "user.custom_tool_result" as const, custom_tool_use_id: r.toolUseId, content: text(r.text), is_error: r.isError })),
      })
    );
  }

  async sendMessage(sessionId: string, message: string) {
    await this.call("sending a message", () => this.client.beta.sessions.events.send(sessionId, { events: [{ type: "user.message", content: text(message) }] }));
  }

  async raiseBudget(sessionId: string, budgetCents: number) {
    await this.call("raising the limit", () => this.client.beta.sessions.update(sessionId, { budget: budget(budgetCents) }));
  }

  async readCost(sessionId: string) {
    return this.call("reading the cost", async () => costOf(await this.client.beta.sessions.retrieve(sessionId)));
  }

  async stop(sessionId: string) {
    try {
      await this.client.beta.sessions.events.send(sessionId, { events: [{ type: "user.interrupt" }] });
    } catch (err) {
      const mapped = asRuntimeError("stopping the session", err);
      // Refused because it is not running, or not there: it is stopped either way.
      if (!mapped.permanent) throw mapped;
    }
  }

  async deleteSession(sessionId: string) {
    try {
      await this.client.beta.sessions.delete(sessionId);
    } catch (err) {
      if (gone(err)) return;
      // A running session cannot be deleted. Interrupt it; the next run of the job deletes it.
      await this.stop(sessionId).catch(() => {});
      throw new RuntimeError("deleting the session failed", false);
    }
  }

  async listSessions(createdBefore: Date) {
    return this.call("listing sessions", async () => {
      const found: { sessionId: string; createdAt: Date }[] = [];
      for await (const s of this.client.beta.sessions.list({ order: "asc", limit: 100, "created_at[lt]": createdBefore.toISOString() })) found.push({ sessionId: s.id, createdAt: new Date(s.created_at) });
      return found;
    });
  }

  async retire(agentId: string) {
    await this.call("retiring the AI employee", () => this.client.beta.agents.archive(agentId));
  }
}
