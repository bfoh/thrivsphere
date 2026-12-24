import type { getDb } from "@/db";
import type { aiEmployeeVersions, aiEmployees, aiTasks } from "@/db/schema";
import type { AiAuditEntry } from "./audit";
import type { Voice } from "./media/narration";
import type { FileStore } from "./media/store";
import type { Researcher } from "./research";
import type { SpendLevel } from "./rules";
import type { AgentRuntime } from "./runtime/types";
import type { PageFetch, ToolDef } from "./tools/types";

export type Db = ReturnType<typeof getDb>;
export type Task = typeof aiTasks.$inferSelect;
export type Employee = typeof aiEmployees.$inferSelect;
export type Version = typeof aiEmployeeVersions.$inferSelect;

/** Something staff should be told once: a spending limit neared or reached. */
export type Notice = { kind: "spend"; level: Exclude<SpendLevel, "ok">; spentMicroUsd: number; capCents: number };

/**
 * Everything the AI team's code needs from outside itself, handed in so each part can be tested
 * against a real database with a scripted runtime and a clock the test controls.
 * The production wiring is in `server.ts`.
 */
export type AiTeamCtx = {
  db: Db;
  now: () => Date;
  /** The developer's switch. Off: nothing here does anything. */
  enabled: () => boolean;
  runtime: AgentRuntime;
  /** Every tool this system has. An AI employee may use only those its version grants. */
  tools: ToolDef[];
  audit: (entry: AiAuditEntry) => Promise<void>;
  /** The research step: one separate request that reads the trusted sites (research.ts). */
  research: Researcher;
  /** Reads one of our own public pages, by its path. The page and policy checker's only way to the website. */
  fetchPage: PageFetch;
  /**
   * Checks that what a task says it produced is really there. Given the `table:id` a tool filed,
   * returns one line saying what was found, or null when it cannot be confirmed.
   */
  verify: (resultRef: string) => Promise<string | null>;
  /**
   * What making videos needs from outside: where files are kept, and the voice that reads an
   * approved script. Left out where the media team is not set up; `voice` is null without its key.
   */
  media?: { store: FileStore; voice: Voice | null };
  notify: (notice: Notice) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /** How one call keeps looking at a session that is still running (see `PACE` in config.ts). */
  pace: { pollMs: number; pollMaxMs: number; maxPolls: number; budgetMs: number; routeMs: number };
};
