/**
 * What the AI team needs from whatever runs the model. Two things implement it: `managed.ts`
 * (Claude Managed Agents) and `testing/scripted-runtime.ts` (fixed steps, for tests, no network).
 *
 * The runtime holds no rules. It cannot decide what an AI employee may do: every tool call comes
 * back to this application, which checks it and runs it (tools/run.ts).
 */

/** What the provider is told about one AI employee. No names, no personal data. */
export type EmployeeSpec = {
  /** The provider's record to update, or null to make one. */
  agentId: string | null;
  /** A neutral label. The provider's record cannot be deleted, so it never holds a name. */
  label: string;
  instructions: string;
  model: string;
  effort: string;
  tools: RemoteTool[];
  /**
   * `studio`: each of its tasks runs on a computer of its own, new for that task, with the
   * provider's command and file tools. The computer can reach nothing: no website, no package
   * registry, nothing of ours. Left out, an AI employee has no computer at all.
   */
  computer?: "studio";
  /** Written guides attached to the record, by the provider's ids for them. Only an AI employee with a computer can open them. */
  skills?: string[];
};

/** A file given to a session before it starts. It is read-only there, at /mnt/session/uploads/ and its name. */
export type SessionFile = { name: string; fileId: string };

/** A file a session wrote to its outputs folder, /mnt/session/outputs/. `madeAt` is when, in milliseconds, or 0 when the provider does not say. */
export type OutputFile = { id: string; name: string; bytes: number; madeAt: number };

/** A tool as the model sees it. Calling it only ever asks this application to act. */
export type RemoteTool = { name: string; description: string; inputSchema: Record<string, unknown> };

export type StartInput = { agentId: string; agentVersion: number; budgetCents: number; taskId: string; /** Files to put on the session's computer. Only for an AI employee that has one. */ files?: SessionFile[] };

export type ToolCall = { id: string; name: string; input: unknown };
export type ToolResult = { toolUseId: string; text: string; isError: boolean };

/** The events the application keeps. Everything else the provider reports is left where it is. */
export type NormalisedEvent =
  | { id: string; at: Date | null; kind: "message"; text: string }
  | { id: string; at: Date | null; kind: "error"; code: string; text: string };

/** What a session has cost so far: tokens and running time together, in millionths of a US dollar. */
export type Cost = { costMicroUsd: number; activeSeconds: number };

export type ProgressStatus = "running" | "waiting_for_tools" | "finished" | "budget_reached" | "declined" | "failed" | "gone";

export type Progress = {
  status: ProgressStatus;
  /** Whether the task's brief has reached the session. */
  started: boolean;
  /** Tool calls the session is waiting on, oldest first. Empty unless `waiting_for_tools`. */
  pendingToolCalls: ToolCall[];
  /** Events since the cursor. May repeat ones already seen: each is recorded once, by its id. */
  events: NormalisedEvent[];
  /** Where to read from next time. */
  cursor: string | null;
  cost: Cost;
  /**
   * The session has done something since the cursor that is not among `events`: work on its own
   * computer, which is not recorded step by step. It counts as a sign of life.
   */
  active?: boolean;
};

export interface AgentRuntime {
  /** Recorded on each task it runs: `managed`, or `scripted` in tests. */
  readonly name: string;
  /** Makes or updates the provider's record for an AI employee. Safe to repeat. */
  publishVersion(spec: EmployeeSpec): Promise<{ agentId: string; agentVersion: number }>;
  /** Opens a session with its spending limit. Nothing runs, and nothing is spent, until a message is sent. */
  startTask(input: StartInput): Promise<{ sessionId: string }>;
  readProgress(sessionId: string, cursor: string | null): Promise<Progress>;
  sendToolResults(sessionId: string, results: ToolResult[]): Promise<void>;
  sendMessage(sessionId: string, text: string): Promise<void>;
  raiseBudget(sessionId: string, budgetCents: number): Promise<void>;
  /** The cost alone, for when nothing else is needed: at the end of a task, after it is interrupted. */
  readCost(sessionId: string): Promise<Cost>;
  /** Interrupts a session. Safe when it is not running or no longer exists. */
  stop(sessionId: string): Promise<void>;
  /** Deletes the provider's copy. Safe when it is already gone. */
  deleteSession(sessionId: string): Promise<void>;
  /** Every session the provider holds that was made before a moment, whoever made it. */
  listSessions(createdBefore: Date): Promise<{ sessionId: string; createdAt: Date }[]>;
  /** Puts a provider record out of use. It cannot be deleted. */
  retire(agentId: string): Promise<void>;
  /** Stores a file at the provider, so that sessions can be given it. */
  uploadFile(name: string, bytes: Buffer): Promise<{ fileId: string }>;
  /** Deletes a stored file. Safe when it is already gone. */
  deleteFile(fileId: string): Promise<void>;
  /** What a session has written to its outputs folder. The files it was given are not among them. */
  listOutputs(sessionId: string): Promise<OutputFile[]>;
  /** One of those files. A file larger than `maxBytes` is refused, not read. */
  downloadOutput(fileId: string, maxBytes: number): Promise<Buffer>;
}

/**
 * A runtime call that failed. `permanent` means trying again cannot help (the request itself was
 * refused), so the task ends; otherwise the task is left as it is and looked at again later.
 */
export class RuntimeError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean
  ) {
    super(message);
    this.name = "RuntimeError";
  }
}
