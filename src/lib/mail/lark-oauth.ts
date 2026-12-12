import crypto from "node:crypto";
import { LARK_SCOPES, type LarkConfig } from "./config";
import { MailError } from "./errors";

/**
 * Signing a staff member in to Lark: OAuth 2.0 authorisation code with PKCE.
 * Endpoints as published for Lark (larksuite.com), not Feishu.
 */
export const AUTHORIZE_URL = "https://accounts.larksuite.com/open-apis/authen/v1/authorize";
export const TOKEN_URL = "https://open.larksuite.com/open-apis/authen/v2/oauth/token";
export const REVOKE_URL = "https://accounts.larksuite.com/oauth/v1/revoke";

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  scopes: string;
};

/** Codes that mean the sign-in itself is over, as opposed to a bad minute at Lark. */
const SIGN_IN_OVER = new Set([20008, 20010, 20024, 20026, 20037, 20064, 20066, 20073]);
/** Codes that mean the app in Lark's console needs attention, not the person. */
const APP_PROBLEM = new Set([20002, 20009, 20027, 20048, 20069, 20071, 20074]);

export function newPkce(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(48).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
}

export function authorizeUrl(config: LarkConfig, input: { state: string; challenge: string }): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", config.appId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", LARK_SCOPES.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

type TokenReply = {
  code?: number | string;
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

async function requestTokens(body: Record<string, string>, fetcher: typeof fetch, now: Date): Promise<TokenSet> {
  let response: Response;
  try {
    response = await fetcher(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new MailError("unavailable", "Lark isn't answering at the moment. Please try again.", { uncertain: true });
  }
  const reply = (await response.json().catch(() => ({}))) as TokenReply;
  const code = Number(reply.code ?? 0);
  if (!response.ok || code !== 0 || !reply.access_token) {
    if (SIGN_IN_OVER.has(code)) throw new MailError("reconnect", "Your Lark sign-in has ended. Please reconnect.", { larkCode: code });
    if (APP_PROBLEM.has(code)) {
      throw new MailError("not_configured", `The Lark app needs attention in the Developer Console (Lark code ${code}).`, { larkCode: code });
    }
    if (response.status >= 500 || code === 20050 || code === 20072) {
      throw new MailError("unavailable", "Lark isn't answering at the moment. Please try again.", { larkCode: code, uncertain: true });
    }
    throw new MailError("invalid", "Lark didn't accept that sign-in. Please try connecting again.", { larkCode: code });
  }
  // Without one the connection would end in two hours.
  if (!reply.refresh_token) {
    throw new MailError("not_configured", "Lark didn't allow the app to stay connected. Turn on offline_access and user_access_token refresh for the app in the Lark Developer Console.");
  }
  const seconds = (n: number | undefined, fallback: number) => (typeof n === "number" && n > 0 ? n : fallback) * 1000;
  return {
    accessToken: reply.access_token,
    refreshToken: reply.refresh_token,
    accessExpiresAt: new Date(now.getTime() + seconds(reply.expires_in, 7200)),
    refreshExpiresAt: new Date(now.getTime() + seconds(reply.refresh_token_expires_in, 604_800)),
    scopes: reply.scope ?? "",
  };
}

export function exchangeCode(config: LarkConfig, input: { code: string; verifier: string }, fetcher: typeof fetch = fetch, now = new Date()): Promise<TokenSet> {
  return requestTokens(
    {
      grant_type: "authorization_code",
      client_id: config.appId,
      client_secret: config.appSecret,
      code: input.code,
      redirect_uri: config.redirectUri,
      code_verifier: input.verifier,
    },
    fetcher,
    now
  );
}

export function refreshTokens(config: LarkConfig, refreshToken: string, fetcher: typeof fetch = fetch, now = new Date()): Promise<TokenSet> {
  return requestTokens({ grant_type: "refresh_token", client_id: config.appId, client_secret: config.appSecret, refresh_token: refreshToken }, fetcher, now);
}

/** Ends the sign-in at Lark too. Best effort: ours is deleted either way. */
export async function revokeToken(config: LarkConfig, token: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher(REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: config.appId, client_secret: config.appSecret, token, token_type_hint: "refresh_token" }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// ── The trip to Lark and back ────────────────────────────────────────────────

export const STATE_COOKIE = "ts_lark_connect";
export const STATE_MINUTES = 10;

export type PendingConnect = { state: string; verifier: string; userId: string; expires: number };

/** Read what we left in the sealed cookie. Anything odd is simply "no". */
export function checkCallback(
  cookie: string | null,
  input: { state: string | null; userId: string; now?: number }
): { ok: true; verifier: string } | { ok: false } {
  if (!cookie || !input.state) return { ok: false };
  let pending: PendingConnect;
  try {
    pending = JSON.parse(cookie) as PendingConnect;
  } catch {
    return { ok: false };
  }
  if (typeof pending.state !== "string" || typeof pending.verifier !== "string" || typeof pending.expires !== "number") return { ok: false };
  const a = Buffer.from(pending.state);
  const b = Buffer.from(input.state);
  const same = a.length === b.length && crypto.timingSafeEqual(a, b);
  // The person who comes back must be the person who left.
  if (!same || pending.userId !== input.userId || pending.expires < (input.now ?? Date.now())) return { ok: false };
  return { ok: true, verifier: pending.verifier };
}
