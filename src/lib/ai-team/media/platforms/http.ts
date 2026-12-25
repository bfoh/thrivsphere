import { PostError, type Http, type SendTools } from "./types";

/** How long one request may take: a small one, and one that carries the video. */
export const WAIT = { askMs: 30_000, uploadMs: 120_000 } as const;

export type Answer = { status: number; ok: boolean; body: Record<string, unknown>; headers: Headers };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const object = (v: unknown): Record<string, unknown> => (isObject(v) ? v : {});
export const text = (v: unknown): string | null => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : null);

/** One request. Null when there was no answer: it timed out, or the line dropped. Never follows a redirect, because each request carries a sign-in, and YouTube answers 308 to say an upload is part done. */
export async function ask(http: Http, url: string, init: RequestInit, ms: number = WAIT.askMs): Promise<Answer | null> {
  try {
    const res = await http(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(ms) });
    const raw = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(raw);
    } catch {
      // Some answers have no body, or one that is not JSON. The status is what counts.
    }
    return { status: res.status, ok: res.ok, body: object(body), headers: res.headers };
  } catch {
    // What went wrong can name the address asked, so it is not kept.
    return null;
  }
}

/** The platform's own reason, as one short line of plain text. Every sign-in given is taken out, in case the platform repeats one. */
export function reason(answer: Answer | null, secrets: string[]): string {
  if (!answer) return "it did not answer";
  const error = answer.body.error;
  const said = isObject(error) ? (text(error.error_user_msg) ?? text(error.message)) : (text(answer.body.error_description) ?? text(error) ?? text(answer.body.message));
  let line = (said ?? "").replace(/[\p{C}\s]+/gu, " ").trim();
  for (const secret of secrets) if (secret) line = line.replaceAll(secret, "[hidden]");
  return line ? `it said: “${line.slice(0, 240)}”` : `it answered with error ${answer.status}`;
}

/** An address the platform hands back is used only if it is the platform's own: what is sent there carries a sign-in. */
export function sameHost(url: string | null, host: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.host === host ? url : null;
  } catch {
    return null;
  }
}

/** The last look before the step that cannot be taken back. */
export async function beforePublishing(tools: SendTools, name: string): Promise<void> {
  if (tools.clock() > tools.until) throw new PostError("not_posted", `${name} took too long to take the video in. Nothing was posted.`);
  if (!(await tools.goOn())) throw new PostError("stopped", "It was stopped before it went out. Nothing was posted.");
}

/** The video as a request carries it: the same bytes, not a second copy of them. */
export const carried = (bytes: Buffer) => new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.length);

/** Whether a "no" is a clear one: the platform read the request and refused it. A fault on its side (500 and up) or no answer is not. */
export const clearNo = (answer: Answer | null) => !!answer && answer.status >= 400 && answer.status < 500 && answer.status !== 408;
