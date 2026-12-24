import { RuntimeError, type AgentRuntime, type Cost, type EmployeeSpec, type NormalisedEvent, type OutputFile, type Progress, type ProgressStatus, type SessionFile, type StartInput, type ToolCall, type ToolResult } from "../runtime/types";

/**
 * A runtime that follows a written script. No network and no model: it lets every path a task can
 * take be tested, including the ones that are hard to cause on purpose.
 */
export type ScriptStep =
  | { say: string; costCents?: number }
  /** One tool call. The session then waits for its result. */
  | { call: string; input?: unknown; costCents?: number }
  /** Several tool calls at once. */
  | { calls: { name: string; input?: unknown }[]; costCents?: number }
  /** Writes a file to the session's outputs folder, as work on its own computer would, and carries on. */
  | { writes: string; bytes: Buffer; costCents?: number }
  /** Keeps running, with nothing to report, until `resume` is called. */
  | { pause: true }
  | { error: string }
  | { end: Exclude<ProgressStatus, "running" | "waiting_for_tools" | "gone"> };

type Session = {
  id: string;
  taskId: string;
  budgetCents: number;
  script: ScriptStep[];
  at: number;
  events: (NormalisedEvent & { seq: number })[];
  pending: ToolCall[];
  status: ProgressStatus;
  started: boolean;
  paused: boolean;
  costCents: number;
  createdAt: Date;
  /** The files it was given when it was opened. */
  files: SessionFile[];
  /** What it has written to its outputs folder. Writing a name again replaces the file. */
  outputs: (OutputFile & { body: Buffer })[];
};

const costOf = (s: Session): Cost => ({ costMicroUsd: s.costCents * 10_000, activeSeconds: s.events.length * 5 });

export class ScriptedRuntime implements AgentRuntime {
  readonly name = "scripted";
  sessions = new Map<string, Session>();
  published: EmployeeSpec[] = [];
  messages: { sessionId: string; text: string }[] = [];
  results: { sessionId: string; results: ToolResult[] }[] = [];
  raised: { sessionId: string; budgetCents: number }[] = [];
  stopped: string[] = [];
  deleted: string[] = [];
  retired: string[] = [];
  /** Files stored at the provider, by id. */
  stored = new Map<string, { name: string; bytes: Buffer }>();
  deletedFiles: string[] = [];
  /** The next call to this method throws this once. */
  failNext: { on: keyof AgentRuntime; error: Error } | null = null;

  private scripts: ScriptStep[][] = [];
  private seq = 0;

  constructor(private now: () => Date = () => new Date()) {}

  /** The script the next session to start will follow. Without one a session finishes at once. */
  script(...steps: ScriptStep[]): this {
    this.scripts.push(steps);
    return this;
  }

  /** A session nobody here started, as a lost request would leave behind. */
  orphan(createdAt: Date): string {
    const id = `sess_orphan_${this.sessions.size + 1}`;
    this.sessions.set(id, { id, taskId: "", budgetCents: 0, script: [], at: 0, events: [], pending: [], status: "running", started: false, paused: false, costCents: 0, createdAt, files: [], outputs: [] });
    return id;
  }

  resume(sessionId: string) {
    const s = this.need(sessionId);
    s.paused = false;
    this.run(s);
  }

  session(sessionId: string) {
    return this.need(sessionId);
  }

  private fail(on: keyof AgentRuntime) {
    if (this.failNext?.on !== on) return;
    const { error } = this.failNext;
    this.failNext = null;
    throw error;
  }

  private need(sessionId: string): Session {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`no session ${sessionId}`);
    return s;
  }

  private emit(s: Session, event: { kind: "message"; text: string } | { kind: "error"; code: string; text: string }) {
    const seq = ++this.seq;
    s.events.push({ ...event, id: `evt_${seq}`, at: this.now(), seq });
  }

  private run(s: Session) {
    if (s.paused || s.pending.length) return;
    while (s.at < s.script.length) {
      // The limit is enforced between steps, as the provider enforces it between model requests.
      if (s.costCents >= s.budgetCents) {
        s.status = "budget_reached";
        return;
      }
      const step = s.script[s.at++];
      if ("costCents" in step && step.costCents) s.costCents += step.costCents;
      if ("say" in step) this.emit(s, { kind: "message", text: step.say });
      else if ("writes" in step) {
        s.outputs = [...s.outputs.filter((f) => f.name !== step.writes), { id: `file_out_${++this.seq}`, name: step.writes, bytes: step.bytes.length, madeAt: this.seq * 1000, body: step.bytes }];
      }
      else if ("error" in step) this.emit(s, { kind: "error", code: step.error, text: "The provider reported an error." });
      else if ("pause" in step) {
        s.paused = true;
        s.status = "running";
        return;
      } else if ("end" in step) {
        s.at = s.script.length;
        s.status = step.end;
        return;
      } else {
        const calls = "calls" in step ? step.calls : [{ name: step.call, input: step.input }];
        s.pending = calls.map((c) => ({ id: `toolu_${++this.seq}`, name: c.name, input: c.input ?? {} }));
        s.status = "waiting_for_tools";
        return;
      }
    }
    s.status = "finished";
  }

  async publishVersion(spec: EmployeeSpec) {
    this.fail("publishVersion");
    this.published.push(spec);
    const agentId = spec.agentId ?? `agent_${this.published.length}`;
    return { agentId, agentVersion: this.published.filter((p) => (p.agentId ?? agentId) === agentId).length };
  }

  async startTask(input: StartInput) {
    this.fail("startTask");
    const id = `sess_${this.sessions.size + 1}`;
    this.sessions.set(id, { id, taskId: input.taskId, budgetCents: input.budgetCents, script: this.scripts.shift() ?? [], at: 0, events: [], pending: [], status: "running", started: false, paused: false, costCents: 0, createdAt: this.now(), files: input.files ?? [], outputs: [] });
    return { sessionId: id };
  }

  async readProgress(sessionId: string, cursor: string | null): Promise<Progress> {
    this.fail("readProgress");
    const s = this.sessions.get(sessionId);
    if (!s) return { status: "gone", started: false, pendingToolCalls: [], events: [], cursor, cost: { costMicroUsd: 0, activeSeconds: 0 } };
    // The event at the cursor comes again, as it does from the provider: each is recorded once.
    const from = cursor === null ? 0 : Number(cursor);
    const events = s.events
      .filter((e) => e.seq >= from)
      .map((e): NormalisedEvent => {
        const copy: NormalisedEvent & { seq?: number } = { ...e };
        delete copy.seq;
        return copy;
      });
    const last = s.events.at(-1)?.seq;
    return {
      status: s.status,
      started: s.started,
      pendingToolCalls: s.status === "waiting_for_tools" ? [...s.pending] : [],
      events,
      cursor: last === undefined ? cursor : String(last),
      cost: costOf(s),
    };
  }

  async sendToolResults(sessionId: string, results: ToolResult[]) {
    this.fail("sendToolResults");
    const s = this.need(sessionId);
    this.results.push({ sessionId, results });
    const answered = new Set(results.map((r) => r.toolUseId));
    const before = s.pending.length;
    s.pending = s.pending.filter((c) => !answered.has(c.id));
    if (before && !s.pending.length) {
      s.status = "running";
      this.run(s);
    }
  }

  async sendMessage(sessionId: string, text: string) {
    this.fail("sendMessage");
    const s = this.need(sessionId);
    this.messages.push({ sessionId, text });
    s.started = true;
    if (!s.pending.length) {
      s.status = "running";
      this.run(s);
    }
  }

  async raiseBudget(sessionId: string, budgetCents: number) {
    this.fail("raiseBudget");
    this.need(sessionId).budgetCents = budgetCents;
    this.raised.push({ sessionId, budgetCents });
  }

  async readCost(sessionId: string) {
    this.fail("readCost");
    return costOf(this.need(sessionId));
  }

  async stop(sessionId: string) {
    this.fail("stop");
    this.stopped.push(sessionId);
  }

  async deleteSession(sessionId: string) {
    this.fail("deleteSession");
    this.sessions.delete(sessionId);
    this.deleted.push(sessionId);
  }

  async listSessions(createdBefore: Date) {
    this.fail("listSessions");
    return [...this.sessions.values()].filter((s) => s.createdAt < createdBefore).map((s) => ({ sessionId: s.id, createdAt: s.createdAt }));
  }

  async retire(agentId: string) {
    this.fail("retire");
    this.retired.push(agentId);
  }

  async uploadFile(name: string, bytes: Buffer) {
    this.fail("uploadFile");
    const fileId = `file_${this.stored.size + this.deletedFiles.length + 1}`;
    this.stored.set(fileId, { name, bytes });
    return { fileId };
  }

  async deleteFile(fileId: string) {
    this.fail("deleteFile");
    if (this.stored.delete(fileId)) this.deletedFiles.push(fileId);
  }

  async listOutputs(sessionId: string) {
    this.fail("listOutputs");
    return this.need(sessionId).outputs.map(({ id, name, bytes, madeAt }) => ({ id, name, bytes, madeAt }));
  }

  async downloadOutput(fileId: string, maxBytes: number) {
    this.fail("downloadOutput");
    for (const s of this.sessions.values()) {
      const file = s.outputs.find((f) => f.id === fileId);
      if (!file) continue;
      if (file.bytes > maxBytes) throw new RuntimeError("fetching a file the session made failed: it is larger than is allowed", true);
      return file.body;
    }
    throw new RuntimeError("fetching a file the session made failed (404)", true);
  }
}
