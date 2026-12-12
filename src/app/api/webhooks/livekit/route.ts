import { liveKitConfig, readWebhook } from "@/lib/meet/livekit";
import { meetService } from "@/lib/meet/server";

/**
 * LiveKit telling us who joined and left (docs/thrivmeet.md).
 *
 * Open to the internet by necessity, so the signature is everything: it covers
 * the whole message and is made with our own API secret. Fails closed.
 */
export async function POST(request: Request) {
  const config = liveKitConfig();
  if (!config) return new Response("Not set up", { status: 503 });
  const body = await request.text();
  if (body.length > 200_000) return new Response("Too large", { status: 413 });

  let event;
  try {
    event = await readWebhook(config, body, request.headers.get("authorization"));
  } catch {
    console.error("[meet] refused a webhook with a bad signature");
    return new Response("Invalid signature", { status: 401 });
  }
  if (!event.id) return new Response("Missing event id", { status: 400 });

  try {
    const p = event.participant;
    const result = await meetService().webhook({
      id: event.id,
      event: event.event,
      createdAt: new Date(Number(event.createdAt) * 1000),
      room: event.room?.name,
      participant: p ? { identity: p.identity, sid: p.sid, joinedAt: p.joinedAt ? new Date(Number(p.joinedAt) * 1000) : null } : undefined,
    });
    return new Response(result);
  } catch (err) {
    // LiveKit tries again after an error, and every step is safe to repeat.
    console.error("[meet] webhook failed", err instanceof Error ? err.name : "error");
    return new Response("Failed", { status: 500 });
  }
}
