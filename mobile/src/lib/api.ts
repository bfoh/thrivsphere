import * as React from "react";
import { API } from "./config";
import { useSession } from "./session";

/** A refusal from our server, in words that can be shown. Status 0: we never reached it. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const UNREACHED = "We can't reach ThriveSphere. Check your internet connection.";

/** Gives up waiting after `ms`. Clerk goes on trying for minutes when there is no internet. */
export function within<T>(going: Promise<T>, ms: number): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error("Too slow")), ms);
    going.then(ok, no).finally(() => clearTimeout(t));
  });
}
const PASS_MS = 15_000;

async function once(path: string, token: string | null, body: unknown, ms: number): Promise<unknown> {
  // A request can hang for minutes when a phone changes networks.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(`${API}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: stop.signal,
      // Never a cookie: the pass above is the only thing that says who this is.
      credentials: "omit",
    });
    const answer = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, answer?.code ?? "failed", answer?.error ?? "Something went wrong. Please try again.");
    if (answer === null) throw new ApiError(0, "unreached", UNREACHED);
    return answer;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, "unreached", UNREACHED);
  } finally {
    clearTimeout(timer);
  }
}

export type Api = {
  get: <T>(path: string) => Promise<T>;
  post: <T>(path: string, body: object, ms?: number) => Promise<T>;
};

export function useApi(): Api {
  const { token } = useSession();
  return React.useMemo(() => {
    const ask = async <T,>(path: string, body: unknown, ms = 20_000): Promise<T> => {
      // Clerk throws when it can't be reached for a new pass.
      const pass = async (fresh?: boolean) => {
        try {
          return await within(token(fresh), Math.min(ms, PASS_MS));
        } catch {
          // Without a pass nothing left the phone, so there is no doubt about it.
          throw new ApiError(0, "unsent", UNREACHED);
        }
      };
      try {
        return (await once(path, await pass(), body, ms)) as T;
      } catch (err) {
        // A pass can run out on its way there. A new one settles it.
        if (!(err instanceof ApiError && err.status === 401)) throw err;
        return (await once(path, await pass(true), body, ms)) as T;
      }
    };
    return { get: (path) => ask(path, undefined), post: (path, body, ms) => ask(path, body, ms) };
  }, [token]);
}
