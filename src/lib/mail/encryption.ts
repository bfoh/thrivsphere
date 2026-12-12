import crypto from "node:crypto";

/**
 * Encryption for Lark sign-in tokens, with their own key (MAIL_ENCRYPTION_KEY)
 * so that changing it disconnects mailboxes and touches nothing else.
 *
 * AES-256-GCM. Each value is tied to a context, such as the owner's user id:
 * a token copied onto another person's row does not decrypt.
 *
 * No `server-only` here so tests can import it; only `./server` is used by the
 * app, and that has the guard.
 */
const VERSION = "m1";

function key(): Buffer {
  const raw = process.env.MAIL_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("MAIL_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32");
  const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("MAIL_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  return k;
}

export function seal(plaintext: string, context: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** Null when the value is missing, changed, or sealed for someone or something else. */
export function open(value: string | null | undefined, context: string): string | null {
  if (!value) return null;
  const [version, iv, tag, data] = value.split(".");
  if (version !== VERSION || !iv || !tag || !data) return null;
  const k = key();
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** A short signature, for links only this server may have made. */
export function sign(value: string, purpose: string): string {
  const k = crypto.createHmac("sha256", key()).update(`thrivesphere-mail:${purpose}`).digest();
  return crypto.createHmac("sha256", k).update(value).digest("base64url");
}

export function verifySignature(value: string, purpose: string, signature: string): boolean {
  const a = Buffer.from(sign(value, purpose));
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
