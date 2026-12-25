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

/**
 * Before launch the area can be kept to named accounts. AI_TEAM_ONLY_FOR holds their user ids,
 * separated by commas; everyone else sees what they would with the feature off. Empty or unset,
 * every member of staff the access rules allow sees it. The webhook and the scheduled job belong
 * to no person, so this does not touch them.
 */
export function aiTeamOpenTo(userId: string, env: { enabled?: string; onlyFor?: string } = { enabled: process.env[ENV.enabled], onlyFor: process.env[ENV.onlyFor] }): boolean {
  if (!aiTeamEnabled(env.enabled)) return false;
  const named = (env.onlyFor ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  return named.length === 0 || named.includes(userId);
}

/** Environment variable names, in one place. Values are never read anywhere but where they are used. */
export const ENV = {
  enabled: "AI_TEAM_ENABLED",
  /** User ids, separated by commas. Set before launch only. */
  onlyFor: "AI_TEAM_ONLY_FOR",
  /** A key from the AI team's own Console workspace, so its spending has its own limit. */
  apiKey: "AI_TEAM_ANTHROPIC_API_KEY",
  /** The signing secret of the webhook endpoint registered in that workspace. */
  webhookKey: "AI_TEAM_WEBHOOK_SIGNING_KEY",
  /** The voice provider's key, for the voice-over of a video. Read by this application only: no AI employee is ever given it. */
  voiceKey: "MEDIA_VOICE_API_KEY",
  /** The voice to use, by the provider's own name for it. Left unset, the voice in `VOICE.name`. */
  voiceName: "MEDIA_VOICE_ID",
  /** The platforms videos may be posted to, separated by commas: instagram, facebook, youtube, tiktok. Empty or unset, posting is off. */
  posting: "MEDIA_POSTING",
  /** Sign-ins to the platforms. Read only by the code that posts: no AI employee is ever given one, and no page shows one. */
  metaPageId: "MEDIA_META_PAGE_ID",
  metaPageToken: "MEDIA_META_PAGE_TOKEN",
  instagramUserId: "MEDIA_IG_USER_ID",
  youtubeChannelId: "MEDIA_YT_CHANNEL_ID",
  youtubeClientId: "MEDIA_YT_CLIENT_ID",
  youtubeClientSecret: "MEDIA_YT_CLIENT_SECRET",
  youtubeRefreshToken: "MEDIA_YT_REFRESH_TOKEN",
} as const;

export const DEFAULT_MODEL = "claude-opus-5-6";
export const DEFAULT_EFFORT = "high";

/** Limits on one task. Reaching one ends the task and puts an item in the inbox. */
export const TASK_LIMITS = {
  toolCalls: 40,
  refusals: 5,
  /** One ability refused this many times makes the task wait for a person. */
  sameToolRefusals: 3,
  /** One ability failing this many times is reported to the developer. */
  sameToolFailures: 2,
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
 * job pick up whatever happens after that. `routeMs` is how long the route itself may run: a step
 * that could not finish inside it is left for the next call.
 */
export const PACE = { pollMs: 3_000, pollMaxMs: 15_000, maxPolls: 60, budgetMs: 200_000, routeMs: 290_000 } as const;

/** The scheduled job: how much it takes on in one run, and how often it does its clear-out. */
export const SETTLE = { maxTasks: 25, maxSessions: 50, housekeepingHours: 24 } as const;

/**
 * Regular duties: how many one AI employee may have, and how many the scheduled job starts in one
 * run. Any more that are due stay due, and start in the next run, five minutes later.
 */
export const DUTIES = { perEmployee: 5, perRun: 5 } as const;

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

/**
 * The research step. An AI employee never reads the web itself: it asks a question, and one
 * separate request, holding no business records and no other tools, reads the trusted sites and
 * hands back findings in a fixed form (research.ts).
 */
export const RESEARCH = {
  /** The tool's key, named here because a task's spending limit depends on whether it is granted. */
  tool: "research",
  callsPerTask: 3,
  /**
   * Held back from a task's spending limit for research, which is billed outside the session and
   * so outside the session's own budget: three calls at up to about 65 cents each.
   */
  reserveCents: 200,
  /**
   * What one call is taken to cost at most: a third of the money held back. It is put on the
   * ledger before the call is made and replaced by the real figure when the call answers, so a
   * call that is cut off still counts. A call that has spent this much makes no further request.
   */
  callCents: 67,
  /** What one research request may do. */
  searches: 3,
  fetches: 2,
  pageTokens: 6_000,
  maxTokens: 12_000,
  effort: "medium",
  /** How long one call may take, all its requests together. */
  seconds: 120,
  /** What comes back at most, and how long a quoted passage may be. */
  findings: 8,
  quoteChars: 300,
  /** What the provider charges for one web search, on top of tokens. */
  usdPerSearch: 0.01,
} as const;

/** A task's spending limit, as a person may set it: from $1 to $10, and enough for a session after any research reserve. */
export const TASK_BUDGET = { minCents: 100, maxCents: 1000, minSessionCents: 100 } as const;

/** The hiring form: how long each part may be, and the range of each limit a person sets. Amounts are whole US cents. */
export const HIRING = {
  name: { min: 2, max: 60 },
  role: { min: 20, max: 600 },
  duties: { most: 8, chars: 160 },
  reason: { min: 5, max: 300 },
  monthlyCents: { min: 100, max: 20_000 },
  weekly: { min: 1, max: 50 },
} as const;

/**
 * A test run is a task that files nothing: what it would have filed is kept with the run itself,
 * under this kind, and its result is recorded as `trial:<task id>`.
 */
export const TRIAL = { content: "trial_result", ref: "trial" } as const;

/** Training: how long a lesson's parts may be, and how many times a task may ask or propose. */
export const TRAINING = { title: 80, rule: 500, method: 4000, reason: 300, quote: 600, phrase: 120, asksPerTask: 3, proposalsPerTask: 2 } as const;

/** The most saved tests one AI employee may have in use. Each one is a paid task every time they are run. */
export const MOST_TESTS_IN_USE = 50;

/** Working notes an AI employee keeps for itself: how long one is kept, how long it may be, how many a task may save. */
export const NOTES = { days: 30, chars: 1000, perTask: 5, read: 20 } as const;

/**
 * The voice-over of a video. One ready-made voice from the provider's own set, chosen by ear by
 * the developer, reads every film: it speaks for the business and never as a person. The request
 * goes to the provider's European address.
 */
export const VOICE = {
  source: "google",
  name: "en-GB-Chirp3-HD-Aoede",
  address: "https://eu-texttospeech.googleapis.com/v1/text:synthesize",
  timeoutMs: 30_000,
} as const;

/** The most scripts one task may put in front of a person. */
export const PROPOSALS = { perTask: 3 } as const;

/**
 * Making a video. `tool` is the ability that hands a finished video in: an AI employee that holds
 * it makes videos, and is given tasks only by a person approving a script. `taskCents` is the
 * spending limit of one video task, which is also the most any task may have. A stored file is
 * kept for `keepDays` and then deleted by the scheduled job. `voiceMicroUsdPerCharacter` is the
 * voice provider's list price (30 US dollars for a million characters), which is what the ledger
 * records: the provider's free monthly allowance is not counted, so the ledger never reads low.
 */
export const VIDEO = { tool: "submit_video", taskCents: 1000, keepDays: 30, voiceMicroUsdPerCharacter: 30, handInsPerTask: 5 } as const;

/**
 * The check of the words on screen (media/screen-words.ts), done when a person asks for it: one
 * still for every `everySeconds`, and enough of them for the longest video. `holdCents` is what
 * one check is taken to cost at most, held on the ledger until the real figure is known.
 */
export const SCREEN_WORDS = { everySeconds: 1, mostStills: 92, maxTokens: 12_000, timeoutMs: 150_000, holdCents: 55, mostShown: 20, lineChars: 200 } as const;

/**
 * Posting a finished video. A post approved for later goes out within `daysAhead`; one that could
 * not go within `lateHours` of its time is not sent at all, so nothing goes out as a surprise
 * after a fault. `sendMs` is how long one send may work before its last step. A send with no
 * answer after `cutOffMinutes` was cut off, and a person has to look. A posted video's file is
 * kept `keepDays` from then. `weeklyMost` is the highest weekly limit the founder may set.
 */
export const POSTING = { daysAhead: 28, lateHours: 6, sendMs: 190_000, startWithinMs: 45_000, perRun: 5, cutOffMinutes: 15, keepDays: 90, weeklyMost: 14 } as const;
