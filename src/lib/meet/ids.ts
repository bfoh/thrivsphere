import crypto from "node:crypto";

/** 144 random bits: the meeting's address can't be guessed or counted through. */
export const newPublicId = () => crypto.randomBytes(18).toString("base64url");
export const isPublicId = (s: string) => /^[A-Za-z0-9_-]{24}$/.test(s);

/** LiveKit's name for the room. Unrelated to the address, so one never reveals the other. */
export const newRoomName = () => `r_${crypto.randomBytes(18).toString("base64url")}`;

/** The key that encrypts sound, picture and chat in the browsers themselves. */
export const newMediaKey = () => crypto.randomBytes(32).toString("base64");

/** For guest links and the cookie that replaces them. Only the hash is stored. */
export const newSecret = () => crypto.randomBytes(32).toString("base64url");
export const hashSecret = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** The same inputs always give the same id, so a retried save can't make a second record. */
export function stableUuid(...parts: string[]): string {
  const h = crypto.createHash("sha256").update(parts.join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
