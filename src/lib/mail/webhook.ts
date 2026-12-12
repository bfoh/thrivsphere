import crypto from "node:crypto";

/**
 * Checking and reading what Lark sends to our webhook.
 *
 * With an Encrypt Key set, Lark encrypts each body (AES-256-CBC, key =
 * SHA-256 of the Encrypt Key, the first 16 bytes are the IV) and signs it:
 * SHA-256 of timestamp + nonce + Encrypt Key + raw body. Both are required
 * here, and the Verification Token inside as well.
 */
export type WebhookResult =
  | { kind: "refused"; reason: string }
  | { kind: "challenge"; challenge: string }
  | { kind: "new_mail"; address: string }
  | { kind: "ignored" };

export const NEW_MAIL_EVENT = "mail.user_mailbox.event.message_received_v1";
const TOLERANCE_SECONDS = 10 * 60;

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export function larkSignature(input: { timestamp: string; nonce: string; encryptKey: string; body: string }): string {
  return crypto.createHash("sha256").update(input.timestamp + input.nonce + input.encryptKey + input.body, "utf8").digest("hex");
}

export function decryptEvent(encrypted: string, encryptKey: string): string | null {
  try {
    const data = Buffer.from(encrypted, "base64");
    const decipher = crypto.createDecipheriv("aes-256-cbc", crypto.createHash("sha256").update(encryptKey).digest(), data.subarray(0, 16));
    return Buffer.concat([decipher.update(data.subarray(16)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

type Payload = {
  type?: string;
  challenge?: string;
  token?: string;
  header?: { event_type?: string; token?: string };
  event?: { mail_address?: string };
};

export function readWebhook(
  body: string,
  headers: { signature: string | null; timestamp: string | null; nonce: string | null },
  config: { verificationToken: string; encryptKey: string },
  now: number = Date.now()
): WebhookResult {
  let envelope: { encrypt?: string };
  try {
    envelope = JSON.parse(body) as { encrypt?: string };
  } catch {
    return { kind: "refused", reason: "not JSON" };
  }
  if (typeof envelope?.encrypt !== "string") return { kind: "refused", reason: "not encrypted" };
  const text = decryptEvent(envelope.encrypt, config.encryptKey);
  let payload: Payload;
  try {
    payload = JSON.parse(text ?? "") as Payload;
  } catch {
    return { kind: "refused", reason: "could not be decrypted" };
  }
  const token = payload.header?.token ?? payload.token;
  if (typeof token !== "string" || !same(token, config.verificationToken)) return { kind: "refused", reason: "wrong verification token" };

  // Saving the address in Lark's console sends this once, and it may carry no signature.
  if (payload.type === "url_verification") return typeof payload.challenge === "string" ? { kind: "challenge", challenge: payload.challenge } : { kind: "refused", reason: "no challenge" };

  const { signature, timestamp, nonce } = headers;
  if (!signature || !timestamp || !nonce) return { kind: "refused", reason: "unsigned" };
  if (!same(signature, larkSignature({ timestamp, nonce, encryptKey: config.encryptKey, body }))) return { kind: "refused", reason: "wrong signature" };
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SECONDS || !Number.isFinite(Number(timestamp))) return { kind: "refused", reason: "too old" };

  const address = payload.event?.mail_address?.trim().toLowerCase();
  return payload.header?.event_type === NEW_MAIL_EVENT && address ? { kind: "new_mail", address } : { kind: "ignored" };
}
