import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { getDb } from "@/db";
import { advanceTask } from "./advance";
import { recordAiAudit } from "./audit";
import { DEFAULT_MODEL, ENV, PACE, PROVIDER, aiTeamEnabled } from "./config";
import type { AiTeamCtx } from "./context";
import { voiceFromEnv } from "./media/narration";
import { platformsFromEnv } from "./media/platforms";
import type { PostingDeps } from "./media/posting";
import { tellStaffOfPost } from "./media/posted-email";
import { anthropicScreenReader } from "./media/screen-words";
import { blobStore } from "./media/store";
import { anthropicResearcher } from "./research";
import { verifyResult } from "./results";
import { ManagedRuntime } from "./runtime/managed";
import { readSettings, saveSettings } from "./settings";
import { sitePageFetcher } from "./tools/public-pages";
import { TOOLS } from "./tools/registry";
import { anthropicVerifier, type Verify } from "./webhook";

/**
 * The AI team wired to the real database and the real provider.
 *
 * The AI team has its own API key, from its own Console workspace, so the spend limit set at the
 * provider for the AI team is separate from the one for the rest of the app's AI use. In our own
 * ledger the two are added together (spend.ts).
 */

let client: Anthropic | null = null;

function anthropic(): Anthropic | null {
  const apiKey = process.env[ENV.apiKey];
  if (!apiKey) return null;
  return (client ??= new Anthropic({ apiKey, timeout: PROVIDER.timeoutMs, maxRetries: PROVIDER.maxRetries }));
}

/** Null when the feature is switched off or not set up: callers then do nothing. */
export function aiTeamContext(): AiTeamCtx | null {
  if (!aiTeamEnabled()) return null;
  const api = anthropic();
  if (!api) return null;
  const db = getDb();
  const media = mediaDeps();
  return {
    db,
    now: () => new Date(),
    enabled: aiTeamEnabled,
    media,
    runtime: new ManagedRuntime(api, {
      read: async () => (await readSettings(db)).remoteEnvironmentId,
      save: (id) => saveSettings(db, { remoteEnvironmentId: id }, new Date()),
    }),
    tools: TOOLS,
    audit: (entry) => recordAiAudit(db, entry),
    research: anthropicResearcher(api, DEFAULT_MODEL),
    fetchPage: sitePageFetcher(),
    verify: (ref) => verifyResult(db, ref, media.store),
    // The team page shows the same notice from the live figures. Emails to staff come with the full inbox.
    notify: async (notice) => console.warn("[ai-team] spending notice", { level: notice.level }),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    pace: PACE,
  };
}

/** What making videos needs: private file storage, and the voice, which is null until its key is set. */
export function mediaDeps() {
  return { store: blobStore(), voice: voiceFromEnv() };
}

/** What the Videos page's actions need. They write to our own database and storage; the voice is asked only when a script is approved. */
export function videoDeps() {
  return { db: getDb(), now: () => new Date(), runtimeName: "managed", ...mediaDeps() };
}

/** What the check of the words on screen needs. The reader is null until the provider is set up. */
export function screenWordsDeps() {
  const api = aiTeamEnabled() ? anthropic() : null;
  return { db: getDb(), now: () => new Date(), store: blobStore(), reader: api ? anthropicScreenReader(api) : null };
}

/** What posting a finished video needs. With MEDIA_POSTING empty no platform is on, and nothing can be approved or sent. */
export function postingDeps(): PostingDeps {
  const db = getDb();
  return {
    db,
    now: () => new Date(),
    store: blobStore(),
    platforms: platformsFromEnv(),
    http: (url, init) => fetch(url, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    notify: (notice) => tellStaffOfPost(db, notice),
  };
}

/** The webhook's signature check, or null when it is not set up. */
export function webhookVerifier(): Verify | null {
  const api = anthropic();
  const key = process.env[ENV.webhookKey];
  return api && key ? anthropicVerifier(api, key) : null;
}

/**
 * What the stop switch needs. The switch itself is one row in our own database and works whether
 * or not the provider is set up; without a provider key nothing can be running to interrupt.
 */
export function stopDeps() {
  const ctx = aiTeamContext();
  return {
    db: getDb(),
    now: () => new Date(),
    advance: async (taskId: string) => {
      if (ctx) await advanceTask(ctx, taskId, { poll: false });
    },
  };
}

/**
 * What hiring and giving a task need. Both only write to our own database, so they work without
 * the provider; whether a task can then start is the caller's to check (`aiTeamContext`).
 */
export function teamDeps() {
  return { db: getDb(), now: () => new Date(), tools: TOOLS, runtimeName: "managed" };
}
