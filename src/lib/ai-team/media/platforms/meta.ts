import { ask, sameHost, type Answer, WAIT } from "./http";
import type { Http } from "./types";

/**
 * What Facebook and Instagram share. Read from Meta's own pages on 25 December 2026:
 * developers.facebook.com/docs/video-api/guides/reels-publishing and
 * developers.facebook.com/docs/instagram-platform/content-publishing (with /resumable-uploads).
 * The video goes straight from here to Meta, so it never needs a public address.
 */
export const GRAPH = "https://graph.facebook.com/v27.0";
export const UPLOAD_HOST = "rupload.facebook.com";
/** How often a video being taken in is looked at. */
export const LOOK_MS = 15_000;

export type Graph = {
  get: (path: string) => Promise<Answer | null>;
  post: (path: string, body: Record<string, unknown>) => Promise<Answer | null>;
  upload: (address: string | null, bytes: Buffer) => Promise<Answer | null>;
};

/** Requests with the Page's sign-in in a header, never in an address: addresses end up in logs. */
export function graph(http: Http, token: string): Graph {
  const authorization = `OAuth ${token}`;
  return {
    get: (path) => ask(http, `${GRAPH}/${path}`, { method: "GET", headers: { authorization } }),
    post: (path, body) => ask(http, `${GRAPH}/${path}`, { method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body) }),
    upload: async (address, bytes) => {
      const to = sameHost(address, UPLOAD_HOST);
      if (!to) return null;
      return ask(http, to, { method: "POST", headers: { authorization, offset: "0", file_size: String(bytes.length), "content-type": "application/octet-stream" }, body: new Uint8Array(bytes) }, WAIT.uploadMs);
    },
  };
}
