import type Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { aiTasks, aiWebhookEvents } from "@/db/schema";
import type { AiTeamCtx } from "./context";
import { isFinished } from "./rules";

/** What the application needs from a webhook: which event, of what kind, about which session. */
export type WebhookEvent = { id: string; type: string; sessionId: string | null };

/** Checks the signature on the raw body and reads the event. Throws when the signature is wrong. */
export type Verify = (body: string, headers: Record<string, string>) => WebhookEvent;

/** The events that mean a task has something new to act on. */
const ADVANCE_ON = new Set(["session.status_idled", "session.budget_reached", "session.status_terminated"]);

export type Received = {
  status: 204 | 400 | 404;
  /** For the logs and tests: what was decided. */
  note: "off" | "bad_signature" | "repeat" | "ignored" | "unknown_session" | "advance";
  /** The task to move forward, when there is one. */
  taskId?: string;
};

/**
 * Take in one webhook from the provider.
 *
 * The endpoint is public by necessity, so the signature is the only thing that says the caller
 * is the provider. It fails closed. A webhook carries no content we use: it only says "look at
 * this session", and what happened is then read from the provider directly.
 *
 * Webhooks can arrive twice and in any order. Each id is acted on once.
 */
export async function receiveWebhook(ctx: Pick<AiTeamCtx, "db" | "now" | "enabled">, verify: Verify, body: string, headers: Record<string, string>): Promise<Received> {
  if (!ctx.enabled()) return { status: 404, note: "off" };

  let event: WebhookEvent;
  try {
    event = verify(body, headers);
  } catch {
    return { status: 400, note: "bad_signature" };
  }

  const first = await ctx.db
    .insert(aiWebhookEvents)
    .values({ id: event.id, type: event.type.slice(0, 80), receivedAt: ctx.now() })
    .onConflictDoNothing()
    .returning({ id: aiWebhookEvents.id });
  if (!first.length) return { status: 204, note: "repeat" };

  if (!event.sessionId || !ADVANCE_ON.has(event.type)) return { status: 204, note: "ignored" };
  const [task] = await ctx.db.select({ id: aiTasks.id, state: aiTasks.state }).from(aiTasks).where(eq(aiTasks.sessionId, event.sessionId)).limit(1);
  if (!task) return { status: 204, note: "unknown_session" };
  // A task that has ended never changes again, so there is nothing to look at.
  if (isFinished(task.state)) return { status: 204, note: "ignored" };
  return { status: 204, note: "advance", taskId: task.id };
}

/**
 * The real check: the SDK verifies the signature with the endpoint's signing secret.
 *
 * Which session an event is about is read from either of two fields. The provider's guide shows
 * it as `data.id`; the SDK's types name it `data.session_id` and call `id` the older field. Only
 * a session event's `id` is a session, so the older field is used for those alone.
 */
export function anthropicVerifier(client: Anthropic, signingKey: string): Verify {
  return (body, headers) => {
    const event = client.beta.webhooks.unwrap(body, { headers, key: signingKey });
    const data = event.data as { type: string; id?: unknown; session_id?: unknown };
    const named = typeof data.session_id === "string" ? data.session_id : null;
    const older = data.type.startsWith("session.") && typeof data.id === "string" ? data.id : null;
    return { id: event.id, type: data.type, sessionId: named ?? older };
  };
}
