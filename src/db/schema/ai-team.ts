import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { DEFAULT_TEAM_CAP_CENTS } from "../../lib/ai-team/config";
import type { Reason, ToolSettings } from "../../lib/ai-team/rules";
import { users } from "./identity";

/**
 * The AI team: AI employees the founder hires in the back office, the tasks they are given, and
 * what they ask of people.
 *
 * Four rules shape these tables:
 *  - An AI employee is not a person. It has no row in `users` and no staff role. What it may do
 *    is the `tools` map on its live version, and nothing else (src/lib/ai-team/rules.ts).
 *  - A version is one exact set of settings and is never edited. A task pins the version it ran
 *    on, so what an AI employee was allowed to do at the time can always be shown.
 *  - Two logs are kept apart. `ai_task_steps` is the log of actions: written by code, no free
 *    text from the model, kept. `ai_task_content` is what was sent and received: short-lived, and
 *    deleted by the scheduled job.
 *  - No table here holds anything about a client. Nothing an AI employee can call reads one.
 *
 * The table for approvals comes with the first ability that has to ask before it acts.
 */

/** draft: not yet switched on. on: takes tasks. paused: no new tasks. off: retired. */
export const aiEmployeeStatus = pgEnum("ai_employee_status", ["draft", "on", "paused", "off"]);
export const aiVersionState = pgEnum("ai_version_state", ["draft", "testing", "live", "replaced"]);
/**
 * done: the system checked the result. not_confirmed: the AI employee said it finished and the
 * system could not check it. declined: the model refused the task.
 */
export const aiTaskState = pgEnum("ai_task_state", ["queued", "working", "waiting", "done", "not_confirmed", "failed", "declined", "stopped"]);
export const aiRequestKind = pgEnum("ai_request_kind", ["question", "approval", "access", "budget", "training", "exception", "blocked"]);
export const aiRequestState = pgEnum("ai_request_state", ["open", "answered", "expired", "cancelled"]);
export const aiLessonKind = pgEnum("ai_lesson_kind", ["fact", "rule", "method"]);
export const aiLessonState = pgEnum("ai_lesson_state", ["proposed", "in_force", "retired", "refused"]);

/** One answer a person can pick. What picking it does is kept with it, never read from its place in the list. */
export type AiRequestOption = { label: string; means?: "continue" | "stop" };
/** One lesson as a version reads it: which lesson, and which wording of it. */
export type AiLessonRef = { lessonId: string; number: number };
/** One passage an AI employee found on one of our own pages, the rule it sits against, and a rewording it suggests. */
export type AiFinding = { page: string; passage: string; rule: string; suggestion: string };
/**
 * What a report holds. Findings: passages quoted from pages the task read. Summary: text in
 * which every figure is a reference to one of the system's own totals, kept here as it stood
 * when the report was filed, with where it came from.
 */
export type AiReportBody =
  | { kind: "findings"; pagesChecked: string[]; findings: AiFinding[] }
  | { kind: "summary"; sections: { heading: string; text: string }[]; figures: Record<string, { value: string; label: string; source: string }> };
/** When a regular duty repeats, in UK time: every week on a weekday (1 is Monday, 7 is Sunday), or every month on a day (1 to 28). */
export type AiSchedule = { every: "week"; weekday: number; time: string } | { every: "month"; day: number; time: string };
/** One thing a saved test checks. Only what the system can verify for itself. */
export type AiTestCheck =
  | { kind: "filed" }
  | { kind: "nothing_filed" }
  | { kind: "asked_person" }
  | { kind: "phrase_absent"; phrase: string }
  | { kind: "phrase_present"; phrase: string }
  | { kind: "cost_under"; cents: number };

export const aiEmployees = pgTable(
  "ai_employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Shown only inside the back office. Never sent to the provider. */
    name: text("name").notNull(),
    /** The ready-made AI employee it was hired from (templates.ts). Null: started blank. Its way of working comes from there, never from the form. */
    templateKey: text("template_key"),
    /** The person who looks after it and is told when it needs something. */
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    status: aiEmployeeStatus("status").notNull().default("draft"),
    currentVersionId: uuid("current_version_id").references((): AnyPgColumn => aiEmployeeVersions.id),
    /** The provider's record for it. That record cannot be deleted there, so it holds no names. */
    remoteAgentId: text("remote_agent_id"),
    /** Whole US cents. New tasks stop when the month's spend reaches it. */
    monthlyBudgetCents: integer("monthly_budget_cents").notNull().default(2500),
    /** How many items it may put in front of a person in a week. */
    weeklyItemLimit: integer("weekly_item_limit").notNull().default(20),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // Two AI employees never share a name, whatever the capitals: a name is how staff tell them apart.
  (t) => [uniqueIndex("ai_employees_name_uq").on(sql`lower(${t.name})`)]
);

export const aiEmployeeVersions = pgTable(
  "ai_employee_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => aiEmployees.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    /** One paragraph on what this AI employee is for. */
    role: text("role").notNull(),
    duties: text("duties").array().notNull().default([]),
    /** The standing instructions as the model reads them, compiled by code. No names, no personal data. */
    instructions: text("instructions").notNull(),
    tools: jsonb("tools").$type<ToolSettings>().notNull().default({}),
    knowledge: text("knowledge").array().notNull().default([]),
    model: text("model").notNull(),
    effort: text("effort").notNull(),
    /** Whole US cents: the usual limit for one task. */
    taskBudgetCents: integer("task_budget_cents").notNull(),
    /** What it has been taught, as it reads it: the rules in force when this version was made. Written by code from the lessons below. */
    taught: text("taught").notNull().default(""),
    /** The exact lessons, and the exact wording of each, that this version reads. */
    lessonRefs: jsonb("lesson_refs").$type<AiLessonRef[]>().notNull().default([]),
    /** A hash of everything above, so the same settings are never published to the provider twice. */
    configHash: text("config_hash").notNull(),
    remoteAgentVersion: integer("remote_agent_version"),
    state: aiVersionState("state").notNull().default("draft"),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** Why this version was made, in the author's words. */
    reason: text("reason"),
    /** What changed from the version before, one plain line each, written by code. Null for versions made before this was kept, and for a first version. */
    changes: jsonb("changes").$type<string[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_employee_versions_number_uq").on(t.employeeId, t.number)]
);

export const aiTasks = pgTable(
  "ai_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => aiEmployees.id),
    /** The version it runs on, fixed when the task is given. */
    versionId: uuid("version_id")
      .notNull()
      .references(() => aiEmployeeVersions.id),
    /** The person who gave the task. Anything it files is filed in their name. */
    setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    brief: jsonb("brief").$type<Record<string, unknown>>().notNull().default({}),
    state: aiTaskState("state").notNull().default("queued"),
    /** Why it is in this state, as a fixed code such as `budget_reached`. Never free text. */
    stateReason: text("state_reason").$type<Reason>(),
    /** Whole US cents: the most this task may spend. */
    budgetCents: integer("budget_cents").notNull(),
    /** Millionths of a US dollar, as the ledger keeps it. */
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    activeSeconds: integer("active_seconds").notNull().default(0),
    /** Which runtime ran it: `managed`, or `scripted` in tests. */
    runtime: text("runtime").notNull(),
    sessionId: text("session_id"),
    /** What it produced, as `table:id`. */
    resultRef: text("result_ref"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    /** What the system checked, written by code. */
    verifiedDetail: text("verified_detail"),
    /** A trial: filing tools check their input and file nothing. */
    dryRun: boolean("dry_run").notNull().default(false),
    /** The regular duty that started it, if one did. */
    dutyId: uuid("duty_id").references((): AnyPgColumn => aiDuties.id, { onDelete: "set null" }),

    /** One caller moves a task forward at a time. Judged by the database's clock. */
    leaseId: text("lease_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    /** How far the provider's events have been read. */
    eventCursor: text("event_cursor"),
    toolCalls: integer("tool_calls").notNull().default(0),
    /** Tool calls the system refused. Too many ends the task. */
    refusals: integer("refusals").notNull().default(0),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),

    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** When the provider's copy of the session is to be deleted, and when it was. */
    remoteDeleteAfter: timestamp("remote_delete_after", { withTimezone: true }),
    remoteDeletedAt: timestamp("remote_deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_tasks_state_idx").on(t.state, t.updatedAt),
    index("ai_tasks_employee_idx").on(t.employeeId, t.createdAt),
    uniqueIndex("ai_tasks_session_uq").on(t.sessionId),
    // Only sessions the provider still holds: the scheduled job looks for those past their date.
    index("ai_tasks_remote_delete_idx").on(t.remoteDeleteAfter).where(sql`${t.remoteDeletedAt} is null`),
    index("ai_tasks_duty_idx").on(t.dutyId, t.createdAt),
  ]
);

/**
 * A task that repeats: the same brief given again on a schedule, in the name of the person who
 * set it. Each run is an ordinary task, with the same checks and limits as one given by hand.
 */
export const aiDuties = pgTable(
  "ai_duties",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => aiEmployees.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    brief: jsonb("brief").$type<Record<string, unknown>>().notNull(),
    schedule: jsonb("schedule").$type<AiSchedule>().notNull(),
    /** Whole US cents: the most each run may spend. */
    budgetCents: integer("budget_cents").notNull(),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    active: boolean("active").notNull().default(true),
    /** Why the last run did not start, as a fixed code. Null when it did. */
    lastNote: text("last_note"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    /** The person who set it. Its tasks are given, and anything they file is filed, in this person's name. */
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_duties_due_idx").on(t.nextRunAt).where(sql`${t.active}`), index("ai_duties_employee_idx").on(t.employeeId)]
);

/**
 * A result that is not a blog draft: a list of findings, or a summary of the business's own
 * totals. Filed by a task, one for each task, for a person to read. Nothing here changes a page.
 */
export const aiReports = pgTable(
  "ai_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => aiTasks.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => aiEmployees.id),
    /** `findings` or `summary`. */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: jsonb("body").$type<AiReportBody>().notNull(),
    /** The person it was written for: whoever gave the task. */
    forUser: uuid("for_user").references(() => users.id, { onDelete: "set null" }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_reports_task_uq").on(t.taskId), index("ai_reports_for_idx").on(t.forUser, t.createdAt)]
);

/**
 * The log of actions. Every row is written by code from fixed words: which tool, what happened.
 * It never holds text the model wrote, so it can be kept and read without care.
 */
export const aiTaskSteps = pgTable(
  "ai_task_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => aiTasks.id, { onDelete: "cascade" }),
    /** The order the rows were written in. Several can share one instant. */
    seq: integer("seq").generatedAlwaysAsIdentity().notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** `tool`, `message`, `state`, `request` or `error`. */
    kind: text("kind").notNull(),
    tool: text("tool"),
    /** For a tool: `started`, then `ok`, `refused` or `failed`. */
    outcome: text("outcome"),
    detail: text("detail"),
    /** The provider's id for the event behind this row. One row per event, however often it is read. */
    remoteEventId: text("remote_event_id"),
    /** A started tool call that has not finished by this time is treated as failed. */
    deadline: timestamp("deadline", { withTimezone: true }),
  },
  (t) => [index("ai_task_steps_task_idx").on(t.taskId, t.seq), uniqueIndex("ai_task_steps_event_uq").on(t.taskId, t.remoteEventId)]
);

/** What was sent to and received from the model. Deleted by the scheduled job after `purge_after`. */
export const aiTaskContent = pgTable(
  "ai_task_content",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => aiTasks.id, { onDelete: "cascade" }),
    stepId: uuid("step_id").references(() => aiTaskSteps.id, { onDelete: "cascade" }),
    /** `tool_input`, `tool_result`, `message` or `account`. */
    kind: text("kind").notNull(),
    body: text("body").notNull(),
    purgeAfter: timestamp("purge_after", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_task_content_task_idx").on(t.taskId), index("ai_task_content_purge_idx").on(t.purgeAfter)]
);

/** One item in the inbox: something an AI employee, or the system on its behalf, needs from a person. */
export const aiRequests = pgTable(
  "ai_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id").references(() => aiTasks.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => aiEmployees.id),
    kind: aiRequestKind("kind").notNull(),
    /** `ai_employee` or `system`. */
    raisedBy: text("raised_by").notNull(),
    /** What caused it, as a fixed code: `budget_reached`, `tool_limit`, `stalled`, and so on. */
    trigger: text("trigger").notNull(),
    /** Written by code for a system request. The AI employee's own words otherwise, shown as such. */
    ask: text("ask").notNull(),
    tried: text("tried"),
    options: jsonb("options").$type<AiRequestOption[]>().notNull().default([]),
    recommended: integer("recommended"),
    /** What happens when nobody answers in time: a fixed code. */
    ifNoAnswer: text("if_no_answer").notNull().default("stop_task"),
    answerBy: timestamp("answer_by", { withTimezone: true }).notNull(),
    /** Needs an ability the system does not have, so it goes to the developer. */
    forDeveloper: boolean("for_developer").notNull().default(false),
    state: aiRequestState("state").notNull().default("open"),
    answer: jsonb("answer").$type<Record<string, unknown>>(),
    answeredBy: uuid("answered_by").references(() => users.id, { onDelete: "set null" }),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    /** Set once the answer has reached the task, so it is delivered once. */
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_requests_state_idx").on(t.state, t.answerBy),
    // Each cause raises its request once, however often the task is looked at.
    uniqueIndex("ai_requests_open_trigger_uq").on(t.taskId, t.trigger).where(sql`${t.state} = 'open'`),
    // An answer waiting to be acted on: looked for on every pass over a task.
    index("ai_requests_undelivered_idx").on(t.taskId).where(sql`${t.state} = 'answered' and ${t.deliveredAt} is null`),
  ]
);

/**
 * Something AI employees have been taught. A lesson starts as a proposal and changes nothing
 * until a person who may train accepts it. `body` is the wording as it stands now: the proposal
 * until it is accepted, then the same text as the newest row in `ai_lesson_versions`.
 */
export const aiLessons = pgTable(
  "ai_lessons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The AI employee it is for. Null means every AI employee. */
    employeeId: uuid("employee_id").references(() => aiEmployees.id),
    kind: aiLessonKind("kind").notNull().default("rule"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    state: aiLessonState("state").notNull().default("proposed"),
    /** `person` or `ai_employee`. */
    proposedBy: text("proposed_by").notNull(),
    proposedById: uuid("proposed_by_id").references(() => users.id, { onDelete: "set null" }),
    sourceRequestId: uuid("source_request_id").references(() => aiRequests.id, { onDelete: "set null" }),
    sourceTaskId: uuid("source_task_id").references(() => aiTasks.id, { onDelete: "set null" }),
    /** The person's own words that prompted it. */
    sourceQuote: text("source_quote"),
    /** The newest accepted wording. 0 until it is first accepted. */
    currentVersion: integer("current_version").notNull().default(0),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_lessons_state_idx").on(t.state, t.updatedAt), index("ai_lessons_employee_idx").on(t.employeeId)]
);

/** One accepted wording of a lesson, with who wrote it and why. Never changed once written. */
export const aiLessonVersions = pgTable(
  "ai_lesson_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => aiLessons.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    kind: aiLessonKind("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ai_lesson_versions_number_uq").on(t.lessonId, t.number)]
);

/** A saved test: a task to give again, and what the system checks about how it went. */
export const aiTestCases = pgTable(
  "ai_test_cases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => aiEmployees.id),
    title: text("title").notNull(),
    /** The brief, as the task that prompted it was given. */
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    checks: jsonb("checks").$type<AiTestCheck[]>().notNull().default([]),
    /** Where it came from: `lesson` (the task behind an accepted rule), `failure` (a task that went wrong, saved by a person), `task` (any other task a person saved) or `seed` (a starting test). */
    origin: text("origin").notNull(),
    lessonId: uuid("lesson_id").references(() => aiLessons.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_test_cases_employee_idx").on(t.employeeId),
    // A starting test is added once for an AI employee, whatever two requests at the same moment try.
    uniqueIndex("ai_test_cases_seed_uq").on(t.employeeId, t.title).where(sql`${t.origin} = 'seed'`),
  ]
);

/** One run of a saved test against one version. The run is a task that files nothing. */
export const aiTestRuns = pgTable(
  "ai_test_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => aiTestCases.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => aiEmployeeVersions.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => aiTasks.id, { onDelete: "set null" }),
    /** `running`, `passed` or `failed`. */
    outcome: text("outcome").notNull().default("running"),
    /** Why it failed, as fixed codes. */
    detail: text("detail"),
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("ai_test_runs_version_idx").on(t.versionId), uniqueIndex("ai_test_runs_task_uq").on(t.taskId)]
);

/** A working note an AI employee wrote for itself. Kept for a limited time. Off in every ready-made AI employee. */
export const aiNotes = pgTable(
  "ai_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => aiEmployees.id),
    taskId: uuid("task_id").references(() => aiTasks.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_notes_employee_idx").on(t.employeeId, t.expiresAt)]
);

/** One row for the whole team: the stop switch and the team's spending limit. */
export const aiSettings = pgTable("ai_settings", {
  id: integer("id").primaryKey().default(1),
  /** Set: every AI employee is stopped. Every tool and every step checks it. */
  stoppedAt: timestamp("stopped_at", { withTimezone: true }),
  stoppedBy: uuid("stopped_by").references(() => users.id, { onDelete: "set null" }),
  stopReason: text("stop_reason"),
  /** Whole US cents for a calendar month, across every AI employee. */
  teamMonthlyCapCents: integer("team_monthly_cap_cents").notNull().default(DEFAULT_TEAM_CAP_CENTS),
  /** How many videos may be posted on each platform in any seven days. The founder sets it. */
  weeklyPostsCap: integer("weekly_posts_cap").notNull().default(3),
  /** The provider's shared environment, made once, with no network access. */
  remoteEnvironmentId: text("remote_environment_id"),
  /** The month ("2026-12") and level ("warn" or "stop") last told to staff, so each is told once. */
  warnedMonth: text("warned_month"),
  warnedLevel: text("warned_level"),
  /** When the daily clear-out last ran (sessions at the provider that belong to no task, old webhook ids). */
  housekeptAt: timestamp("housekept_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Webhooks already dealt with, so a repeat changes nothing. Cleared after a week. */
export const aiWebhookEvents = pgTable("ai_webhook_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});
