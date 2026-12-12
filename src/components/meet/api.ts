import type { Requests, RequestName } from "@/lib/meet/http";
import type { IceServer } from "@/lib/meet/turn";
import type { Checkin, Pass, Snapshot, Sync } from "@/lib/meet/service";

/** A refusal from our server, in words that can be shown. status 0 means we never reached it. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export type OkSnapshot = Extract<Snapshot, { access: "ok" }>;
export type { Pass, Sync };

type Replies = {
  claim: { ok: true };
  enter: Snapshot;
  pass: Pass;
  sync: Sync;
  ice: { ice: IceServer[]; lasts: number };
  move: Snapshot;
  trouble: { ok: true };
  backup: { link: string | null };
  leave: { ok: true };
  hand: { ok: true };
  checkin: { ok: true };
  feedback: { ok: true };
  report: { ok: true };
  notes: { version: number };
  file: { version: number };
  host: Snapshot & { id?: string; token?: string };
};

async function read<T>(res: Promise<Response>): Promise<T> {
  let r: Response;
  try {
    r = await res;
  } catch {
    throw new ApiError(0, "We can't reach ThriveSphere. Check your internet connection.");
  }
  const body = await r.json().catch(() => null);
  // Cut off half way through the answer.
  if (r.ok && body === null) throw new ApiError(0, "We can't reach ThriveSphere. Check your internet connection.");
  if (!r.ok) throw new ApiError(r.status, body?.error ?? "Something went wrong. Please try again.");
  return body as T;
}

export const getSnapshot = (id: string) => read<Snapshot>(fetch(`/api/meet/${id}`, { cache: "no-store" }));

export function post<K extends RequestName>(id: string, name: K, body: Requests[K], o: { keepalive?: boolean; ms?: number } = {}): Promise<Replies[K]> {
  // A request can hang for minutes when a phone changes networks.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), o.ms ?? 30_000);
  return read<Replies[K]>(
    fetch(`/api/meet/${id}/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: o.keepalive,
      signal: stop.signal,
    })
  ).finally(() => clearTimeout(timer));
}

export const getPanel = (id: string) => read<{ notes: string; version: number; filed: boolean; checkin: Checkin | null }>(fetch(`/api/meet/${id}/notes`, { cache: "no-store" }));
