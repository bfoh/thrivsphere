import { getDb } from "@/db";
import { webhookConfig } from "@/lib/mail/config";
import { noteNewMail } from "@/lib/mail/state";
import { readWebhook } from "@/lib/mail/webhook";

/**
 * Lark tells us here that a message arrived
 * (https://thrivsphere.org/api/lark/webhook in the Developer Console).
 *
 * It only moves a counter and a time, so open pages know to look. Nothing
 * about the message is kept. The same event twice does no harm: the total is
 * read from Lark again when someone looks.
 */
const MAX_BYTES = 200_000;

export async function POST(request: Request) {
  const config = webhookConfig();
  if (!config) return new Response("Not set up", { status: 503 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return new Response("Too large", { status: 413 });
  const body = await request.text();
  if (body.length > MAX_BYTES) return new Response("Too large", { status: 413 });

  const result = readWebhook(
    body,
    { signature: request.headers.get("x-lark-signature"), timestamp: request.headers.get("x-lark-request-timestamp"), nonce: request.headers.get("x-lark-request-nonce") },
    config
  );
  if (result.kind === "refused") {
    console.warn("[lark] webhook refused:", result.reason);
    return new Response("Refused", { status: 401 });
  }
  if (result.kind === "challenge") return Response.json({ challenge: result.challenge });
  if (result.kind === "new_mail") await noteNewMail(getDb(), result.address, new Date());
  return Response.json({ ok: true });
}
