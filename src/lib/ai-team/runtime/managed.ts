import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { budgetAmount, centsToMicro } from "../rules";
import { RuntimeError, type AgentRuntime, type Cost, type EmployeeSpec, type NormalisedEvent, type OutputFile, type Progress, type StartInput, type ToolCall, type ToolResult } from "./types";

/**
 * Claude Managed Agents as the runtime.
 *
 * Anthropic runs the model's loop. This application runs every tool of its own: each call comes
 * back here as an event and waits for our answer. There is no MCP server, and the shared
 * environment has no network access.
 *
 * An AI employee with a computer (`studio`) is the one exception to "only our own tools": its
 * record also holds the provider's command and file tools, with web search and web fetch switched
 * off, and the written guides it was given. Those tools run on the session's own sealed computer
 * and can change nothing but files there. What it makes reaches this application only as files in
 * its outputs folder, which our own code fetches and checks.
 *
 * The computer, guides and files were proved against the live service in the media test kit, not
 * yet from inside this application: the first such session here is a paid step that waits for the
 * developer's go-ahead.
 */

/** The beta the provider's files are listed by session under. */
const FILES_BETA = "managed-agents-2026-04-01";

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
 * The provider's own figure for a session: its list cost, in whole cents. That figure already
 * prices the model's tokens, any searches and the session's running time, so nothing is added
 * to it here. It is rounded to the nearest cent, and the request in flight when a limit is
 * reached still finishes, so a session can read a little over its limit.
 */
function costOf(session: { usage?: { active_seconds?: number | null; list_cost?: { amount: string } | null } | null }): Cost {
  const listCents = Number(session.usage?.list_cost?.amount ?? 0);
  return { costMicroUsd: centsToMicro(Number.isFinite(listCents) ? listCents : 0), activeSeconds: Math.round(session.usage?.active_seconds ?? 0) };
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
        tools: [
          // A computer's own tools. Nothing on it can reach the web, and these two would only fail: they are off so they are never tried.
          ...(spec.computer === "studio" ? [{ type: "agent_toolset_20260401" as const, configs: [{ name: "web_fetch" as const, enabled: false }, { name: "web_search" as const, enabled: false }] }] : []),
          ...spec.tools.map((t) => ({
            type: "custom" as const,
            name: t.name,
            description: t.description,
            input_schema: t.inputSchema as { type: "object" },
            permission_policy: { type: "always_allow" as const },
          })),
        ],
        // Restated every time, like the tools: an update that leaves them out would keep or drop them without our say.
        skills: (spec.computer === "studio" ? (spec.skills ?? []) : []).map((id) => ({ type: "custom" as const, skill_id: id, version: "latest" })),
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
        ...(input.files?.length ? { resources: input.files.map((f) => ({ type: "file" as const, file_id: f.fileId, mount_path: `/${f.name}` })) } : {}),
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
      // Anything newer than the cursor: the event at the cursor itself always comes again.
      let active = false;
      for (const e of raw) {
        const at = "processed_at" in e && e.processed_at ? e.processed_at : null;
        if (at && cursor && new Date(at) > new Date(cursor)) active = true;
        if (at && (!latest || new Date(at) > new Date(latest))) latest = at;
        if (e.type === "agent.message") {
          const said = e.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
          if (said) events.push({ id: e.id, at: at ? new Date(at) : null, kind: "message", text: said });
        } else if (e.type === "session.error") {
          events.push({ id: e.id, at: at ? new Date(at) : null, kind: "error", code: e.error.type, text: e.error.message });
        }
      }

      const started = cursor !== null || raw.some((e) => e.type === "user.message");
      const done = (status: Progress["status"], pendingToolCalls: ToolCall[] = []): Progress => ({ status, started, pendingToolCalls, events, cursor: latest, cost: costOf(session), active });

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

  async uploadFile(name: string, bytes: Buffer) {
    return this.call("storing a file", async () => {
      const file = await this.client.beta.files.upload({ file: await toFile(bytes, name) });
      return { fileId: file.id };
    });
  }

  async deleteFile(fileId: string) {
    try {
      await this.client.beta.files.delete(fileId);
    } catch (err) {
      if (gone(err)) return;
      throw asRuntimeError("deleting a file", err);
    }
  }

  async listOutputs(sessionId: string) {
    return this.call("listing what the session made", async () => {
      const found: OutputFile[] = [];
      // The list also holds the session's own copy of each file it was given, which the provider will not hand back.
      for await (const f of this.client.beta.files.list({ scope_id: sessionId, betas: [FILES_BETA] })) {
        if (f.downloadable) found.push({ id: f.id, name: f.filename, bytes: f.size_bytes, madeAt: Date.parse(f.created_at) || 0 });
      }
      return found;
    });
  }

  async downloadOutput(fileId: string, maxBytes: number) {
    return this.call("fetching a file the session made", async () => {
      const meta = await this.client.beta.files.retrieveMetadata(fileId);
      if (meta.size_bytes > maxBytes) throw new RuntimeError("fetching a file the session made failed: it is larger than is allowed", true);
      const body = await this.client.beta.files.download(fileId);
      const bytes = Buffer.from(await body.arrayBuffer());
      if (bytes.length > maxBytes) throw new RuntimeError("fetching a file the session made failed: it is larger than is allowed", true);
      return bytes;
    });
  }
}
