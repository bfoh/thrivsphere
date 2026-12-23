/**
 * The AI team's switch and fixed numbers. Pure: no database, no framework.
 *
 * The whole feature is off unless AI_TEAM_ENABLED is exactly "1" on the server. Off means the
 * menu entry, the pages, the actions, the webhook and the scheduled job all do nothing. It is the
 * developer's switch; the stop switch in the back office is the staff's.
 */
export function aiTeamEnabled(env: string | undefined = process.env[ENV.enabled]): boolean {
  return env === "1";
}

/** Environment variable names, in one place. Values are never read anywhere but where they are used. */
export const ENV = {
  enabled: "AI_TEAM_ENABLED",
  /** A key from the AI team's own Console workspace, so its spending has its own limit. */
  apiKey: "AI_TEAM_ANTHROPIC_API_KEY",
  /** The signing secret of the webhook endpoint registered in that workspace. */
  webhookKey: "AI_TEAM_WEBHOOK_SIGNING_KEY",
} as const;

export const DEFAULT_MODEL = "claude-opus-5-6";
export const DEFAULT_EFFORT = "high";

/** Limits on one task. Reaching one ends the task and puts an item in the inbox. */
export const TASK_LIMITS = {
  toolCalls: 40,
  refusals: 5,
} as const;

export const TIMING = {
  /** How long one caller holds a task before another may take it. Renewed before each slow step. */
  leaseSeconds: 90,
  /** A tool that has not finished by its own limit plus this is treated as failed. */
  toolGraceSeconds: 30,
  defaultToolSeconds: 30,
  /** No event for this long while working: the system asks a person to look. */
  stalledMinutes: 30,
  /** The scheduled job picks up any unfinished task nobody has touched for this long. */
  untouchedMinutes: 2,
  /** How long a person has to answer before the request's default applies. */
  answerDays: 3,
} as const;

/**
 * How one call to `advanceTask` looks at a session that is still running: after `pollMs`, then
 * twice as long each time nothing has happened, up to `pollMaxMs`. It stops after `maxPolls` looks
 * or `budgetMs`, whichever comes first, inside a 300-second route. The webhook and the scheduled
 * job pick up whatever happens after that.
 */
export const PACE = { pollMs: 3_000, pollMaxMs: 15_000, maxPolls: 60, budgetMs: 200_000 } as const;

/** The scheduled job: how much it takes on in one run, and how often it does its clear-out. */
export const SETTLE = { maxTasks: 25, maxSessions: 50, housekeepingHours: 24 } as const;

/** One request to the provider. Short, so a call that hangs cannot outlast a task's lease. */
export const PROVIDER = { timeoutMs: 30_000, maxRetries: 1 } as const;

/** How long things are kept after a task finishes. The owner sets these. */
export const RETENTION = {
  /** The provider's copy of the session. */
  remoteDays: 7,
  /** What was sent and received, in our own database. */
  contentDays: 30,
  /** Handled webhook ids. */
  webhookDays: 7,
} as const;

/** Spending: a warning from this share of a limit, and no new tasks at all of it. */
export const WARN_AT = 0.8;
/** The team's limit for a calendar month until the owner sets another: $40. */
export const DEFAULT_TEAM_CAP_CENTS = 4000;
/** How the AI team's rows are marked in the shared AI cost ledger (`ai_usage`). */
export const LEDGER_FEATURE = "ai_team";

/** What the provider charges for a session's running time, on top of tokens. */
export const RUNTIME_USD_PER_HOUR = 0.08;
