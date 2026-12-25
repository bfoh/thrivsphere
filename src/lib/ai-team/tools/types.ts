import type { z } from "zod";
import type { AiAuditEntry } from "../audit";
import type { Db, Employee, Task, Version } from "../context";
import type { FileStore } from "../media/store";
import type { Researcher } from "../research";
import type { OutputFile } from "../runtime/types";

/** The kinds of information a tool can hand to the model. None of them is about a client. */
export type DataClass = "task" | "brand" | "service_facts" | "public_pages" | "business_totals" | "lessons" | "trusted_web";

/** What a tool can change. `nothing` covers a tool that only reads or reports on its own task. */
export type Changes = "nothing" | "raises_request" | "files_draft" | "files_report" | "own_notes" | "files_video" | "files_script";

/** What a task's own computer has written to its outputs folder, and the way to fetch one of those files. */
export type TaskOutputs = { list(): Promise<OutputFile[]>; fetch(file: OutputFile, maxBytes: number): Promise<Buffer> };

export type ToolContext = {
  db: Db;
  now: () => Date;
  task: Task;
  employee: Employee;
  version: Version;
  /** The research step (research.ts). The only way anything from the web reaches an AI employee. */
  research: Researcher;
  /** Reads one of our own public pages (tools/public-pages.ts). Left out only where a test builds a tool's surroundings by hand. */
  fetchPage?: PageFetch;
  /** The files this task's computer has made. Only a task whose AI employee works on a computer has any. */
  outputs?: TaskOutputs;
  /** Where the media team's files are kept. Left out where the media team is not set up. */
  store?: FileStore;
  /** Waits. Handed in so that a test does not really wait. */
  pause?: (ms: number) => Promise<void>;
};

/** One of our own public pages as the website sent it, or why it could not be read. */
export type FetchedPage = { ok: true; html: string } | { ok: false; why: "not_found" | "failed" };
/** Fetches a page of our own website by its path, such as /pricing. It goes nowhere else. */
export type PageFetch = (path: string) => Promise<FetchedPage>;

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
  | { ok: false; /** A fixed code, kept in the log. */ code: string; text: string; /** It did not work, through no fault of the AI employee: not counted as something it was refused. */ failed?: true };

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
  /** Something it knows, not something it does: the hiring form lists it under "What it knows", as a tick box with these words. */
  knows?: string;
  /** Why the hiring form will not let it be switched off. Only for a tool no AI employee can work without. */
  always?: string;
  /**
   * What it hands over or takes is for the person who gave the task: figures about the business.
   * What a task that used it sent and received is shown only to that person and to whoever may manage the AI team.
   */
  forSetter?: true;
  /**
   * An AI employee that holds this works on a computer of its own (runtime/types.ts): new for each
   * task, sealed from every network, with the provider's command and file tools. Nothing leaves
   * it except files in its outputs folder, which this application's own code fetches and checks.
   */
  computer?: "studio";
  /** The written guides an AI employee that holds this is given, by name (media/studio.ts). */
  guides?: string[];
  run(ctx: ToolContext, input: I): Promise<ToolOutcome>;
};

/** Lets tools of different input types share one list. */
export const defineTool = <I>(def: ToolDef<I>): ToolDef => def as unknown as ToolDef;
