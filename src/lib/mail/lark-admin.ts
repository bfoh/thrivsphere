import type { LarkConfig } from "./config";
import { MailError, type MailErrorCode } from "./errors";
import { LarkCaller } from "./lark-client";

/**
 * Looking after shared ("public") mailboxes in Lark. The only part of mail
 * that acts as the app itself rather than as a person, so it is used only
 * from the founder's actions and can't read a word of anyone's email: the
 * app has one permission of its own, mail:public_mailbox.
 */
export const ADMIN_SCOPE = "mail:public_mailbox";
export const APP_TOKEN_URL = "https://open.larksuite.com/open-apis/auth/v3/tenant_access_token/internal";

/** From the error tables on these pages. Some numbers mean something else on the reading and sending ones. */
const CODES: Record<number, [MailErrorCode, string]> = {
  99991672: ["not_configured", `The Lark app needs one more permission to do this: ${ADMIN_SCOPE}, as a tenant permission. Add it in the Lark Developer Console and release a new version.`],
  1234006: ["duplicate", "That address is already used in Lark. If it's a shared mailbox, choose “Add one that's already in Lark” instead."],
  1234033: ["duplicate", "Someone signs in to Lark with that address. Choose a different one."],
  1234008: ["invalid", "Lark doesn't allow that address or name. Please change it and try again."],
  1234026: ["rejected", "Your Lark plan's limit for shared mailboxes has been reached."],
  1234027: ["rejected", "They're already in as many shared mailboxes as Lark allows."],
  1234016: ["not_found", "Lark no longer has that shared mailbox."],
};

type Options = { fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void>; onCall?: () => void };

export class LarkAdmin extends LarkCaller {
  constructor(config: LarkConfig, options: Options = {}) {
    let token: Promise<string> | null = null;
    super({ ...options, token: (refused) => (refused || !token ? (token = appToken(config, options.fetcher)) : token) });
  }

  private async ask<T>(path: string, o: Parameters<LarkCaller["call"]>[1] = {}): Promise<T> {
    try {
      return await this.call<T>(`/public_mailboxes${path}`, o);
    } catch (err) {
      if (!(err instanceof MailError)) throw err;
      const known = err.larkCode === undefined ? undefined : CODES[err.larkCode];
      if (known) throw new MailError(known[0], known[1], { larkCode: err.larkCode });
      // This isn't anyone's own sign-in, so nobody can mend it by reconnecting.
      if (err.code === "reconnect") throw new MailError("not_configured", "Lark didn't accept the app. Check it in the Lark Developer Console.", { larkCode: err.larkCode });
      throw err;
    }
  }

  private async all<T>(path: string): Promise<T[]> {
    const found: T[] = [];
    let page: string | undefined;
    for (let i = 0; i < 10; i++) {
      const d = await this.ask<{ items?: T[]; has_more?: boolean; page_token?: string }>(path, { query: { page_size: 200, page_token: page, user_id_type: path ? "open_id" : undefined } });
      found.push(...(d.items ?? []));
      if (!d.has_more || !d.page_token) break;
      page = d.page_token;
    }
    return found;
  }

  async mailboxes(): Promise<string[]> {
    return (await this.all<{ email?: string }>("")).flatMap((m) => (m.email ? [m.email.trim().toLowerCase()] : []));
  }

  async exists(address: string): Promise<boolean> {
    try {
      await this.ask(`/${encodeURIComponent(address)}`);
      return true;
    } catch (err) {
      if (err instanceof MailError && err.code === "not_found") return false;
      throw err;
    }
  }

  async create(address: string, name: string): Promise<void> {
    await this.ask("", { method: "POST", body: { email: address, name } });
  }

  async addMember(address: string, openId: string): Promise<void> {
    await this.ask(`/${encodeURIComponent(address)}/members`, { method: "POST", query: { user_id_type: "open_id" }, body: { user_id: openId, type: "USER" }, repeatable: true });
  }

  async removeMember(address: string, openId: string): Promise<void> {
    const path = `/${encodeURIComponent(address)}/members`;
    const member = (await this.all<{ member_id?: string; user_id?: string }>(path)).find((m) => m.user_id === openId);
    if (member?.member_id) await this.ask(`${path}/${encodeURIComponent(member.member_id)}`, { method: "DELETE" });
  }
}

/** The app's own pass, good for two hours. Asked for when needed and never stored. */
async function appToken(config: LarkConfig, fetcher: typeof fetch = fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(APP_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new MailError("unavailable", "Lark isn't answering at the moment. Please try again.");
  }
  const reply = (await response.json().catch(() => null)) as { code?: number; tenant_access_token?: string } | null;
  if (reply?.code === 0 && reply.tenant_access_token) return reply.tenant_access_token;
  if (response.status >= 500 || !reply) throw new MailError("unavailable", "Lark isn't answering at the moment. Please try again.");
  throw new MailError("not_configured", "Lark didn't accept the app. Check it in the Lark Developer Console.", { larkCode: reply.code });
}
