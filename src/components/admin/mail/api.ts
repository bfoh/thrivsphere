"use client";

import { PART_BYTES } from "@/lib/mail/files";
import type { UploadView } from "@/lib/mail/types";

/** Talking to our own mail endpoints. The browser never speaks to Lark. */
export class MailProblem extends Error {
  readonly code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export async function mailApi<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? "GET",
      headers: init.body === undefined || init.body instanceof Blob ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : init.body instanceof Blob ? init.body : JSON.stringify(init.body),
      cache: "no-store",
      signal: init.signal,
      // A sign-in page instead of an answer means the session has ended.
      redirect: "error",
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new MailProblem(navigator.onLine ? "That didn't go through. If it keeps happening, refresh the page and sign in again." : "You're offline. This will work again when you're connected.", "offline");
  }
  const reply = (await response.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
  if (!response.ok || !reply) throw new MailProblem(reply?.error ?? "Something went wrong. Please try again.", reply?.code ?? "unavailable");
  return reply;
}

export const problemText = (err: unknown) => (err instanceof MailProblem ? err.message : "Something went wrong. Please try again.");
export const needsReconnect = (err: unknown) => err instanceof MailProblem && (err.code === "reconnect" || err.code === "not_connected");

const BASE = "/api/admin/mail";
export const boxPath = (box: string, rest: string) => `${BASE}/${encodeURIComponent(box)}/${rest}`;
export const peoplePath = `${BASE}/people`;
export const statusPath = `${BASE}/status`;

export const attachmentPath = (box: string, messageId: string, a: { id: string; token: string }, view: boolean) =>
  boxPath(box, `messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(a.id)}?n=${encodeURIComponent(a.token)}${view ? "&view=1" : ""}`);

export async function uploadFile(file: File, onProgress: (share: number) => void, signal: AbortSignal): Promise<UploadView> {
  const started = await mailApi<UploadView & { parts: number }>(`${BASE}/uploads`, { method: "POST", body: { filename: file.name, contentType: file.type, bytes: file.size }, signal });
  for (let part = 0; part < started.parts; part++) {
    const piece = file.slice(part * PART_BYTES, (part + 1) * PART_BYTES);
    await mailApi(`${BASE}/uploads/${started.id}?part=${part}`, { method: "PUT", body: piece, signal });
    onProgress((part + 1) / started.parts);
  }
  return { id: started.id, filename: started.filename, bytes: started.bytes };
}

export const removeUpload = (id: string) => mailApi(`${BASE}/uploads/${id}`, { method: "DELETE" }).catch(() => {});
