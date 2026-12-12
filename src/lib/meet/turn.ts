/**
 * The only file that speaks to Cloudflare, for its relay (TURN).
 *
 * Two browsers that can't reach each other, or mustn't learn each other's
 * internet address, send through the relay instead. What passes is already
 * encrypted between them, so Cloudflare can't see or hear it.
 *
 * Browsers get a pass that expires, never the key here.
 * https://developers.cloudflare.com/realtime/turn/generate-credentials/
 */

export type TurnConfig = { keyId: string; token: string };
export type IceServer = { urls: string[]; username?: string; credential?: string };

const API = "https://rtc.live.cloudflare.com/v1/turn/keys";

export function turnConfig(env: Record<string, string | undefined> = process.env): TurnConfig | null {
  const keyId = env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const token = env.CLOUDFLARE_TURN_KEY_API_TOKEN?.trim();
  if (!keyId || !token || !/^[\w-]+$/.test(keyId)) return null;
  return { keyId, token };
}

/** What the service needs from a relay. Tests use a pretend one. */
export interface Relay {
  /** A pass lasting this many seconds. `user` is the name on it, for cancelling. */
  pass(seconds: number): Promise<{ servers: IceServer[]; user: string | null }>;
  cancel(user: string): Promise<void>;
}

/** Browsers refuse a whole list for one address they don't like, so only what we understand goes through. */
export function readIceServers(body: unknown): IceServer[] {
  const list = (body as { iceServers?: unknown } | null)?.iceServers;
  const out: IceServer[] = [];
  for (const entry of Array.isArray(list) ? list : list ? [list] : []) {
    const e = entry as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = (Array.isArray(e.urls) ? e.urls : [e.urls])
      .filter((u): u is string => typeof u === "string" && /^(stun|turns?):[\w.:[\]-]+(\?transport=(udp|tcp))?$/.test(u))
      // Browsers block port 53, and trying it only wastes time.
      .filter((u) => !/:53(\?|$)/.test(u));
    const relay = urls.filter((u) => u.startsWith("turn"));
    const plain = urls.filter((u) => u.startsWith("stun"));
    if (plain.length) out.push({ urls: plain });
    if (relay.length && typeof e.username === "string" && typeof e.credential === "string") out.push({ urls: relay, username: e.username, credential: e.credential });
  }
  return out;
}

export function cloudflareRelay(config: TurnConfig): Relay {
  const call = (path: string, body?: object) =>
    fetch(`${API}/${config.keyId}/credentials/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  return {
    async pass(seconds) {
      // Nothing is said about who or what it is for.
      const res = await call("generate-ice-servers", { ttl: seconds });
      if (!res.ok) throw new Error(`relay ${res.status}`);
      const servers = readIceServers(await res.json());
      const relay = servers.find((s) => s.username);
      if (!relay) throw new Error("relay gave no pass");
      return { servers, user: relay.username ?? null };
    },
    async cancel(user) {
      const res = await call(`${encodeURIComponent(user)}/revoke`);
      if (!res.ok && res.status !== 404) throw new Error(`relay ${res.status}`);
    },
  };
}

/**
 * How long a pass should last: past the end of the meeting, so it needn't be
 * renewed in the middle of one, but no longer than that.
 */
export function passSeconds(closesAt: Date, now: Date): number {
  const left = (closesAt.getTime() - now.getTime()) / 1000;
  return Math.round(Math.min(6 * 3600, Math.max(1800, left + 1800)));
}
