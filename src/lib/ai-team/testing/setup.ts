import { asc, eq, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Actor, Role } from "@/lib/authz";
import { testDb } from "@/lib/mail/testing/setup";
import { advanceTask } from "../advance";
import type { AiAuditEntry } from "../audit";
import { DEFAULT_EFFORT, DEFAULT_MODEL } from "../config";
import type { AiTeamCtx, Db, Notice } from "../context";
import type { Voice } from "../media/narration";
import { memoryStore } from "../media/store";
import { RATE } from "../media/wav";
import { answerRequest, type Answer } from "../requests";
import type { ResearchOutcome } from "../research";
import { configHash, type ToolSettings } from "../rules";
import { TOOLS } from "../tools/registry";
import type { FetchedPage, ToolDef } from "../tools/types";
import { ScriptedRuntime } from "./scripted-runtime";

/**
 * A whole AI team in memory: the project's own migrations in a real Postgres, a runtime that
 * follows a script, and a clock the test moves. Used only by the tests.
 */
/** A voice for tests: a tenth of a second of steady tone for every word, with quiet before and after, as a provider's speech comes. It keeps what it was asked to say. */
export function testVoice(): Voice & { said: string[]; failNext: boolean } {
  const voice = {
    source: "scripted",
    name: "test-voice",
    said: [] as string[],
    failNext: false,
    async speak(text: string) {
      if (voice.failNext) {
        voice.failNext = false;
        throw new Error("the voice provider did not answer");
      }
      voice.said.push(text);
      const quiet = Math.round(0.2 * RATE);
      const body = Math.round((text.split(/\s+/).length / 10) * RATE);
      const samples = new Int16Array(quiet + body + quiet);
      for (let i = 0; i < body; i++) samples[quiet + i] = Math.round(Math.sin((i * 2 * Math.PI * 220) / RATE) * 8000);
      return { samples, sampleRate: RATE };
    },
  };
  return voice;
}

export async function aiWorld(options: { tools?: ToolDef[]; verify?: (ref: string) => Promise<string | null> } = {}) {
  const db = (await testDb()) as Db;
  await db.execute(sql`truncate table ai_media_outputs, ai_media_assets, ai_media_files, ai_media_posts, ai_reports, ai_duties, ai_notes, ai_test_runs, ai_test_cases, ai_lesson_versions, ai_lessons, ai_webhook_events, ai_settings, ai_requests, ai_task_content, ai_task_steps, ai_tasks, ai_employee_versions, ai_employees, ai_usage, audit_log, blog_posts, brand_kit_approvals, brand_kit_versions cascade`);

  const clock = { now: new Date("2026-12-23T10:00:00Z") };
  const switches = { enabled: true };
  const runtime = new ScriptedRuntime(() => clock.now);
  const audits: AiAuditEntry[] = [];
  const notices: Notice[] = [];
  /** How long each pause between looks at a running session would have been. Nothing really waits. */
  const sleeps: number[] = [];
  const tools = options.tools ?? TOOLS;
  /** Where videos and voice takes are kept, in memory, and the voice that reads a script. */
  const store = memoryStore();
  const voice = testVoice();
  /** What the research step answers, in order. With nothing lined up it finds nothing. */
  const researchAnswers: Partial<ResearchOutcome>[] = [];
  const questions: string[] = [];
  /** What the website answers for each page, by its path. A page that is not here is not found. Nothing is fetched. */
  const pages = new Map<string, string | FetchedPage>();
  const fetched: string[] = [];

  const ctx: AiTeamCtx = {
    db,
    now: () => clock.now,
    enabled: () => switches.enabled,
    runtime,
    tools,
    audit: async (entry) => void audits.push(entry),
    research: async (question) => {
      questions.push(question);
      return { outcome: "ok", findings: [], notFound: [], usage: { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 }, searches: 1, unanswered: 0, model: DEFAULT_MODEL, requestId: null, ...researchAnswers.shift() };
    },
    fetchPage: async (path) => {
      fetched.push(path);
      const page = pages.get(path);
      return page === undefined ? { ok: false, why: "not_found" } : typeof page === "string" ? { ok: true, html: page } : page;
    },
    verify: options.verify ?? (async () => null),
    media: { store, voice },
    notify: async (notice) => void notices.push(notice),
    sleep: async (ms) => void sleeps.push(ms),
    // A session still running is looked at a few times, without waiting: the test decides when it moves.
    pace: { pollMs: 1, pollMaxMs: 4, maxPolls: 5, budgetMs: 60_000, routeMs: 600_000 },
  };

  const staff = async (name: string, role: Role = "founder"): Promise<Actor> => {
    const [row] = await db.insert(schema.users).values({ authId: `auth-${name}`, email: `${name}@elsewhere.test`, displayName: name, role, status: "active" }).returning();
    return { userId: row.id, role, status: "active" };
  };

  let hired = 0;
  /** An AI employee with one live version. By default it may use every tool this world has, except one that needs a computer of its own. */
  const hire = async (o: { name?: string; tools?: ToolSettings; status?: "draft" | "on" | "paused" | "off"; monthlyBudgetCents?: number; taskBudgetCents?: number } = {}) => {
    const grants = o.tools ?? Object.fromEntries(tools.filter((t) => !t.computer).map((t) => [t.key, "auto" as const]));
    const [employee] = await db
      .insert(schema.aiEmployees)
      // No two AI employees share a name, so a second one hired without a name is given a number.
      .values({ name: o.name ?? (hired++ ? `Content assistant ${hired}` : "Content assistant"), status: o.status ?? "on", monthlyBudgetCents: o.monthlyBudgetCents ?? 2500 })
      .returning();
    const settings = { role: "Drafts blog posts.", duties: ["Draft posts"], instructions: "You draft blog posts.", tools: grants, knowledge: [], model: DEFAULT_MODEL, effort: DEFAULT_EFFORT, taskBudgetCents: o.taskBudgetCents ?? 500 };
    const [version] = await db
      .insert(schema.aiEmployeeVersions)
      .values({ employeeId: employee.id, number: 1, ...settings, configHash: configHash(settings), state: "live" })
      .returning();
    await db.update(schema.aiEmployees).set({ currentVersionId: version.id }).where(eq(schema.aiEmployees.id, employee.id));
    return { employee, version };
  };

  const give = async (to: Awaited<ReturnType<typeof hire>>, o: { title?: string; brief?: Record<string, unknown>; budgetCents?: number; setBy?: string } = {}) => {
    const [task] = await db
      .insert(schema.aiTasks)
      .values({
        employeeId: to.employee.id,
        versionId: to.version.id,
        setBy: o.setBy ?? null,
        title: o.title ?? "Blog draft: sleep and stress",
        brief: o.brief ?? { audience: "adults in work" },
        budgetCents: o.budgetCents ?? to.version.taskBudgetCents,
        runtime: "scripted",
        createdAt: clock.now,
        updatedAt: clock.now,
      })
      .returning();
    return task;
  };

  const task = async (id: string) => (await db.select().from(schema.aiTasks).where(eq(schema.aiTasks.id, id)))[0];
  const steps = (id: string) => db.select().from(schema.aiTaskSteps).where(eq(schema.aiTaskSteps.taskId, id)).orderBy(asc(schema.aiTaskSteps.seq));
  const requests = (id: string) => db.select().from(schema.aiRequests).where(eq(schema.aiRequests.taskId, id)).orderBy(asc(schema.aiRequests.createdAt));
  const content = (id: string) => db.select().from(schema.aiTaskContent).where(eq(schema.aiTaskContent.taskId, id));
  const usage = () => db.select().from(schema.aiUsage);
  const settings = async () => (await db.select().from(schema.aiSettings))[0] ?? null;
  const advance = (id: string) => advanceTask(ctx, id);
  /** Move the clock on. */
  const pass = (minutes: number) => (clock.now = new Date(clock.now.getTime() + minutes * 60_000));
  /** A person answers a request, as the inbox will. */
  const answer = (requestId: string, given: Answer, by?: string) => answerRequest(db, clock.now, requestId, given, by ?? null);

  return { db, ctx, clock, switches, runtime, store, voice, audits, notices, sleeps, researchAnswers, questions, pages, fetched, staff, hire, give, task, steps, requests, content, usage, settings, advance, pass, answer, schema };
}
