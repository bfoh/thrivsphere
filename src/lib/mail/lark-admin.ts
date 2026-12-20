import type { LarkConfig } from "./config";
import { MailError, type MailErrorCode } from "./errors";
import { LarkCaller } from "./lark-client";

/**
 * Looking after addresses in Lark: shared ("public") mailboxes, and members
 * of staff. The only part of mail that acts as the app itself rather than as a
 * person, so it is used only from the founder's actions. Its permissions can't
 * read a word of anyone's email, but contact:contact could change or remove
 * anyone in the business's Lark. So the only things here that write to the
 * staff list add a person, or an address to someone without one.
 */
export const ADMIN_SCOPE = "mail:public_mailbox";
/** Names, addresses and departments: Lark shows each only with its own permission. */
const STAFF_READ_SCOPES = ["contact:user.base:readonly", "contact:user.employee:readonly", "contact:department.organize:readonly"];
export const STAFF_SCOPES = ["contact:contact", ...STAFF_READ_SCOPES];
const CONTACT_BASE = "https://open.larksuite.com/open-apis/contact/v3";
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

const IN_USE = "That address is already used in Lark. Choose a different one.";
const RANGE = "The Lark app can't see the whole staff list. In the Lark Developer Console, set its contacts range to all members, then release a new version.";
const STAFF_CODES: Record<number, [MailErrorCode, string]> = {
  99991672: ["not_configured", `The Lark app needs these tenant permissions to do this: ${STAFF_SCOPES.join(", ")}. Add the missing ones in the Lark Developer Console and release a new version.`],
  40004: ["not_configured", RANGE],
  41050: ["not_configured", RANGE],
  41002: ["duplicate", "Someone in Lark already uses that personal email. If they need a business address, give them one from the list instead."],
  41053: ["duplicate", "That person is already in Lark. If they need a business address, give them one from the list instead."],
  41003: ["rejected", "That personal email belongs to a different Lark account. Ask them for another one."],
  41005: ["invalid", "Lark doesn't accept that personal email. Please check it."],
  41014: ["invalid", "Lark doesn't accept that name. Please change it."],
  41034: ["duplicate", IN_USE],
  44024: ["duplicate", IN_USE],
  41035: ["invalid", "Lark doesn't allow that address. Please change it and try again."],
  // Seen 20 Dec 2026: a deleted person keeps their address until both of their records go.
  41069: ["duplicate", "Lark is still keeping that address for someone who was deleted. In the Lark Admin Console, remove them from Member and Department › Deleted Members, and delete their mailbox in Mail › Email Recycle Bin. Then try again, or choose a different address."],
  41007: ["rejected", "Your Lark plan's limit for people has been reached."],
  41008: ["rejected", "Your Lark plan's limit for people has been reached."],
  44023: ["rejected", "Your Lark plan's limit for people has been reached."],
  41068: ["rejected", "Your Lark plan's limit for email addresses has been reached."],
  44001: ["not_configured", "Business email for this domain isn't switched on in Lark."],
  44004: ["rejected", "They've joined too many Lark teams lately. Try again in 24 hours."],
  44009: ["rejected", "Too many people have been added to Lark lately. Please try again tomorrow."],
  44012: ["rejected", "Lark stopped this person being added. Add them in the Lark Admin Console, or contact Lark support."],
};

/** `address` is their business address; `joined` is whether they've accepted Lark's invitation. */
export type LarkPerson = { id: string; name: string; address: string | null; joined: boolean };
type RawPerson = { open_id?: string; name?: string; enterprise_email?: string; status?: { is_unjoin?: boolean; is_resigned?: boolean; is_exited?: boolean } };

type Options = { fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void>; onCall?: () => void };

export class LarkAdmin extends LarkCaller {
  constructor(config: LarkConfig, options: Options = {}) {
    let token: Promise<string> | null = null;
    super({ ...options, token: (refused) => (refused || !token ? (token = appToken(config, options.fetcher)) : token) });
  }

  private async ask<T>(path: string, o: Parameters<LarkCaller["call"]>[1] = {}): Promise<T> {
    try {
      return await this.call<T>(o.base ? path : `/public_mailboxes${path}`, o);
    } catch (err) {
      if (!(err instanceof MailError)) throw err;
      const known = err.larkCode === undefined ? undefined : (o.base ? STAFF_CODES : CODES)[err.larkCode];
      if (known) throw new MailError(known[0], known[1], { larkCode: err.larkCode });
      // This isn't anyone's own sign-in, so nobody can mend it by reconnecting.
      if (err.code === "reconnect") throw new MailError("not_configured", "Lark didn't accept the app. Check it in the Lark Developer Console.", { larkCode: err.larkCode });
      throw err;
    }
  }

  private async all<T>(path: string, o: { base?: string; query?: Record<string, string | number | boolean> } = {}): Promise<T[]> {
    const found: T[] = [];
    let page: string | undefined;
    for (let i = 0; i < 10; i++) {
      const d = await this.ask<{ items?: T[]; has_more?: boolean; page_token?: string }>(path, { base: o.base, query: { page_size: 200, user_id_type: path ? "open_id" : undefined, ...o.query, page_token: page } });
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

  // ── Members of staff ─────────────────────────────────────────────────────

  /** Everyone in the business's Lark. It lists one department at a time; "0" is the top. */
  async people(): Promise<LarkPerson[]> {
    const base = CONTACT_BASE;
    const below = await this.all<{ open_department_id?: string }>("/departments/0/children", { base, query: { page_size: 50, fetch_child: true } });
    const found = new Map<string, LarkPerson>();
    let told = false;
    for (const id of ["0", ...below.flatMap((d) => d.open_department_id ?? [])]) {
      for (const p of await this.all<RawPerson>("/users/find_by_department", { base, query: { page_size: 50, department_id: id } })) {
        told ||= p.status !== undefined || Boolean(p.enterprise_email);
        if (!p.open_id || p.status?.is_resigned || p.status?.is_exited) continue;
        found.set(p.open_id, { id: p.open_id, name: p.name?.trim() ?? "", address: p.enterprise_email?.trim().toLowerCase() || null, joined: !p.status?.is_unjoin });
      }
    }
    // Lark leaves both out, without an error, when the app may see who is there but not
    // their details. Everyone would look as if they had no address, and could be given a second.
    if (found.size > 0 && !told) throw new MailError("not_configured", `Lark didn't say who already has an address. The Lark app also needs these tenant permissions: ${STAFF_READ_SCOPES.join(", ")}. Add the missing ones in the Lark Developer Console and release a new version.`);
    return [...found.values()];
  }

  /** `once` lets Lark recognise a repeat, so a lost answer can't add someone twice. */
  async addPerson(p: { name: string; email: string; address: string; once: string }): Promise<void> {
    await this.ask("/users", {
      base: CONTACT_BASE,
      method: "POST",
      query: { user_id_type: "open_id", client_token: p.once },
      body: { name: p.name, email: p.email, enterprise_email: p.address, department_ids: ["0"], employee_type: 1 },
      repeatable: true,
    });
  }

  async giveAddress(id: string, address: string): Promise<void> {
    await this.ask(`/users/${encodeURIComponent(id)}`, { base: CONTACT_BASE, method: "PATCH", query: { user_id_type: "open_id" }, body: { enterprise_email: address }, repeatable: true });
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
