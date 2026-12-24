import type { z } from "zod";
import type { AiAuditEntry } from "../audit";
import type { Db, Employee, Task, Version } from "../context";
import type { Researcher } from "../research";

/** The kinds of information a tool can hand to the model. None of them is about a client. */
export type DataClass = "task" | "brand" | "service_facts" | "public_pages" | "business_totals" | "lessons" | "trusted_web";

/** What a tool can change. `nothing` covers a tool that only reads or reports on its own task. */
export type Changes = "nothing" | "raises_request" | "files_draft" | "files_report" | "own_notes";

export type ToolContext = {
  db: Db;
  now: () => Date;
  task: Task;
  employee: Employee;
  version: Version;
  /** The research step (research.ts). The only way anything from the web reaches an AI employee. */
  research: Researcher;
};

/** What a tool did. `text` is what the model is told. */
export type ToolOutcome =
  | {
      ok: true;
      text: string;
      /** What it filed, as `table:id`. */
      resultRef?: string;
      /** The inbox item whose answer is this call's result. The task waits, and the model is told nothing until a person answers. */
      waitsFor?: string;
      audit?: Pick<AiAuditEntry, "action" | "entity" | "entityId">;
    }
  | { ok: false; /** A fixed code, kept in the log. */ code: string; text: string };

export type ToolDef<I = unknown> = {
  /** The name the model calls it by, and the key in a version's settings. */
  key: string;
  /** Shown in the hiring form: "File a blog draft". */
  label: string;
  /** What the log says when it worked, in the past tense: "Filed a blog draft." */
  did?: string;
  /** One line for the founder on what allowing it means. */
  explains: string;
  /** For the model. */
  description: string;
  input: z.ZodType<I>;
  reads: DataClass[];
  changes: Changes;
  /** The loosest it may ever be set. `ask` means it can never act without a person's approval. */
  loosest: "auto" | "ask";
  /** Returns text an outsider wrote, as they wrote it. */
  rawOutsiderText?: boolean;
  limitPerTask?: number;
  /** How long one call may take. */
  seconds?: number;
  /** What the AI employee is told counts as finishing a task, when it holds this tool. */
  finishes?: string;
  /** What an AI employee holding this tool is told about it in its standing instructions. Written here, added by code. */
  guidance?: string;
  /** Every AI employee has this unless it has been set to off: it is added when a new version is made. */
  everyone?: boolean;
  run(ctx: ToolContext, input: I): Promise<ToolOutcome>;
};

/** Lets tools of different input types share one list. */
export const defineTool = <I>(def: ToolDef<I>): ToolDef => def as unknown as ToolDef;
