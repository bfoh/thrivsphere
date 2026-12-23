import { after } from "next/server";
import { advanceTask } from "@/lib/ai-team/advance";
import { aiTeamContext, webhookVerifier } from "@/lib/ai-team/server";
import { receiveWebhook } from "@/lib/ai-team/webhook";
import { recordAudit } from "@/lib/audit";

/**
 * The AI team's webhook: the provider saying "this session has something new".
 *
 * Unauthenticated by necessity, so the signature is the only thing between this and anyone
 * poking at tasks. It is checked on the raw body and fails closed. The answer goes back at once
 * and the work happens after it, in the time this route is allowed.
 *
 * It never answers with a redirect: the provider switches an endpoint off when it gets one.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  const ctx = aiTeamContext();
  const verify = webhookVerifier();
  // Switched off, or not set up: there is no such endpoint.
  if (!ctx || !verify) return new Response(null, { status: 404 });

  const body = await request.text();
  const received = await receiveWebhook(ctx, verify, body, Object.fromEntries(request.headers));

  if (received.note === "bad_signature") {
    await recordAudit({ actorId: null, action: "permission_denied", entity: "ai_webhook_events", detail: "rejected AI team webhook: signature did not verify" });
  }
  const { taskId } = received;
  if (taskId) {
    after(() => advanceTask(ctx, taskId).catch((err) => console.error("[ai-team] could not move a task forward after a webhook", { taskId, err })));
  }
  return new Response(null, { status: received.status });
}
