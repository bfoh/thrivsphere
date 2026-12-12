import { MailError, fromLark } from "./errors";

/**
 * Lark's Mail API, as published at open.larksuite.com (mail-v1). One client
 * per signed-in person: it can only ever carry that person's own token.
 *
 * `mailbox` is "me" or a shared mailbox's address, and is chosen by
 * `mailboxes.ts` from the person's permissions, never from the browser.
 */
export const LARK_BASE = "https://open.larksuite.com/open-apis/mail/v1";

export const PERSON_BASE = "https://open.larksuite.com/open-apis/authen/v1";

export type LarkAddress = { mail_address: string; name?: string };

export type LarkAttachment = { id?: string; filename: string; attachment_type?: number; is_inline?: boolean; cid?: string };

export type LarkMessage = {
  message_id?: string;
  thread_id?: string;
  subject?: string;
  head_from?: LarkAddress;
  to?: LarkAddress[];
  cc?: LarkAddress[];
  bcc?: LarkAddress[];
  reply_to?: string;
  /** base64url */
  body_html?: string;
  body_plain_text?: string;
  body_preview?: string;
  /** Milliseconds, as text. */
  internal_date?: string;
  /** 1 received, 2 sent, 3 draft. */
  message_state?: number;
  smtp_message_id?: string;
  in_reply_to?: string;
  references?: string | string[];
  attachments?: LarkAttachment[];
  label_ids?: string[];
  folder_id?: string;
  draft_id?: string;
  security_level?: { is_risk?: boolean; risk_banner_level?: string; risk_banner_reason?: string; is_header_from_external?: boolean; via_domain?: string };
};

export type LarkFolder = {
  id: string;
  name: string;
  parent_folder_id?: string;
  folder_type?: number;
  unread_message_count?: number;
  unread_thread_count?: number;
};

export type AccessibleMailbox = { email_address: string; email_type: string };
export type Page<T> = { items: T[]; pageToken: string | null };

export type LarkClientOptions = {
  /** A working token. `true` means the last one was refused. */
  token: (refused: boolean) => Promise<string>;
  /** Told about every call Lark counts. */
  onCall?: () => void;
  fetcher?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const TOKEN_REFUSED = new Set([99991661, 99991663, 99991668, 99991671, 99991677]);
const BUSY = new Set([99991400, 1236006]);
const ATTEMPTS = 3;

type CallOptions = {
  base?: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, string | number | boolean | null | undefined | string[]>;
  body?: unknown;
  /** Safe to repeat after a dropped connection. */
  repeatable?: boolean;
  modifying?: boolean;
  timeoutMs?: number;
};

/** One careful request to Lark: retries, limits and errors in one place. */
export class LarkCaller {
  private readonly fetcher: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(private readonly options: LarkClientOptions) {
    this.fetcher = options.fetcher ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  protected async call<T>(path: string, o: CallOptions = {}): Promise<T> {
    const method = o.method ?? "GET";
    const repeatable = o.repeatable ?? method === "GET";
    const url = new URL(`${o.base ?? LARK_BASE}${path}`);
    for (const [k, v] of Object.entries(o.query ?? {})) {
      if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x));
      else if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
    let refused = false;
    for (let attempt = 1; ; attempt++) {
      const token = await this.options.token(refused);
      let response: Response;
      try {
        response = await this.fetcher(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(o.body === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" }) },
          body: o.body === undefined ? undefined : JSON.stringify(o.body),
          cache: "no-store",
          signal: AbortSignal.timeout(o.timeoutMs ?? 20_000),
        });
      } catch {
        if (repeatable && attempt < ATTEMPTS) {
          await this.sleep(300 * 2 ** attempt);
          continue;
        }
        throw new MailError("unavailable", "Lark isn't answering at the moment. Please try again.", { uncertain: true });
      }
      const reply = (await response.json().catch(() => null)) as { code?: number; data?: T } | null;
      const code = Number(reply?.code ?? (response.ok ? (reply ? 0 : -1) : -1));
      if (response.ok && code === 0) {
        this.options.onCall?.();
        return (reply?.data ?? {}) as T;
      }
      if ((TOKEN_REFUSED.has(code) || (response.status === 401 && code <= 0)) && !refused) {
        refused = true;
        continue;
      }
      if (attempt < ATTEMPTS && (BUSY.has(code) || (response.status === 429 && code < 1236000 && code !== 99991403) || (repeatable && response.status >= 500))) {
        await this.sleep(waitFor(response, attempt));
        continue;
      }
      throw fromLark(code, response.status, { modifying: o.modifying });
    }
  }

}

export class LarkMail extends LarkCaller {
  // ── The person and their mailboxes ───────────────────────────────────────

  /** This person's id within our app. Lark gives it with their own sign-in and no further permission. */
  async openId(): Promise<string> {
    const d = await this.call<{ open_id?: string }>("/user_info", { base: PERSON_BASE });
    if (!d.open_id) throw new MailError("unavailable", "Lark didn't say who this is. Please try again.");
    return d.open_id;
  }

  async profileAddress(): Promise<string | null> {
    const d = await this.call<{ primary_email_address?: string }>("/user_mailboxes/me/profile");
    return d.primary_email_address?.trim().toLowerCase() || null;
  }

  async accessibleMailboxes(): Promise<AccessibleMailbox[]> {
    const d = await this.call<{ accessible_mailboxes?: AccessibleMailbox[] }>("/user_mailboxes/me/accessible_mailboxes");
    return d.accessible_mailboxes ?? [];
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  async folders(mailbox: string): Promise<LarkFolder[]> {
    const d = await this.call<{ items?: LarkFolder[] }>(`${box(mailbox)}/folders`);
    return d.items ?? [];
  }

  async messageIds(mailbox: string, q: { folder?: string; label?: string; unread?: boolean; pageToken?: string; size?: number }): Promise<Page<string>> {
    const d = await this.call<{ items?: string[]; page_token?: string; has_more?: boolean }>(`${box(mailbox)}/messages`, {
      query: { page_size: q.size ?? 20, page_token: q.pageToken, folder_id: q.folder, label_id: q.label, only_unread: q.unread || undefined },
    });
    return { items: d.items ?? [], pageToken: d.has_more && d.page_token ? d.page_token : null };
  }

  async messages(mailbox: string, ids: string[], format: "metadata" | "full" = "metadata"): Promise<LarkMessage[]> {
    if (ids.length === 0) return [];
    const d = await this.call<{ messages?: LarkMessage[]; items?: LarkMessage[] }>(`${box(mailbox)}/messages/batch_get`, {
      method: "POST",
      body: { message_ids: ids, format },
      repeatable: true,
    });
    return d.messages ?? d.items ?? [];
  }

  async message(mailbox: string, id: string, format: "metadata" | "full" = "full"): Promise<LarkMessage> {
    const d = await this.call<{ message?: LarkMessage }>(`${box(mailbox)}/messages/${enc(id)}`, { query: { format } });
    if (!d.message) throw new MailError("not_found", "That message is no longer there. It may have been moved or deleted.");
    return d.message;
  }

  async thread(mailbox: string, id: string, includeSpamTrash: boolean): Promise<LarkMessage[]> {
    const d = await this.call<{ thread?: { messages?: LarkMessage[] } }>(`${box(mailbox)}/threads/${enc(id)}`, {
      query: { format: "full", include_spam_trash: includeSpamTrash || undefined },
    });
    return d.thread?.messages ?? [];
  }

  async search(mailbox: string, body: unknown, pageToken?: string): Promise<{ ids: string[]; pageToken: string | null; notice: string | null }> {
    const d = await this.call<{
      items?: { id?: string; meta_data?: { message_biz_id?: string } }[];
      has_more?: boolean;
      page_token?: string;
      notice?: string;
    }>(`${box(mailbox)}/search`, { method: "POST", query: { page_size: 15, page_token: pageToken }, body, repeatable: true });
    const ids = (d.items ?? []).map((i) => i.meta_data?.message_biz_id || i.id || "").filter(Boolean);
    return { ids: [...new Set(ids)], pageToken: d.has_more && d.page_token ? d.page_token : null, notice: d.notice || null };
  }

  /** A link to each file, good for two downloads within two hours. Only ever used from the server. */
  async attachmentLinks(mailbox: string, messageId: string, attachmentIds: string[]): Promise<Map<string, string>> {
    const d = await this.call<{ download_urls?: { attachment_id?: string; download_url?: string }[] }>(
      `${box(mailbox)}/messages/${enc(messageId)}/attachments/download_url`,
      { query: { attachment_ids: attachmentIds } }
    );
    return new Map((d.download_urls ?? []).flatMap((u) => (u.attachment_id && u.download_url ? [[u.attachment_id, u.download_url] as const] : [])));
  }

  // ── Changing ─────────────────────────────────────────────────────────────

  async modify(mailbox: string, ids: string[], change: { add?: string[]; remove?: string[]; folder?: string }): Promise<void> {
    await this.call(`${box(mailbox)}/messages/batch_modify`, {
      method: "POST",
      body: { message_ids: ids, add_label_ids: change.add, remove_label_ids: change.remove, add_folder: change.folder },
      repeatable: true,
      modifying: true,
    });
  }

  async trash(mailbox: string, ids: string[]): Promise<void> {
    await this.call(`${box(mailbox)}/messages/batch_trash`, { method: "POST", body: { message_ids: ids }, repeatable: true, modifying: true });
  }

  // ── Writing ──────────────────────────────────────────────────────────────

  async createDraft(mailbox: string, raw: string): Promise<string> {
    const d = await this.call<{ draft?: { id?: string }; draft_id?: string }>(`${box(mailbox)}/drafts`, { method: "POST", body: { raw }, timeoutMs: 60_000 });
    const id = d.draft?.id ?? d.draft_id;
    if (!id) throw new MailError("unavailable", "Lark didn't confirm the draft. Please try again.");
    return id;
  }

  async updateDraft(mailbox: string, draftId: string, raw: string): Promise<void> {
    await this.call(`${box(mailbox)}/drafts/${enc(draftId)}`, { method: "PUT", body: { raw }, repeatable: true, timeoutMs: 60_000 });
  }

  async draft(mailbox: string, draftId: string): Promise<LarkMessage> {
    const d = await this.call<{ draft?: { id?: string; message?: LarkMessage } }>(`${box(mailbox)}/drafts/${enc(draftId)}`, { query: { format: "full" } });
    if (!d.draft?.message) throw new MailError("not_found", "That draft is no longer there. It may have been sent or deleted.");
    return d.draft.message;
  }

  async deleteDraft(mailbox: string, draftId: string): Promise<void> {
    await this.call(`${box(mailbox)}/drafts/${enc(draftId)}`, { method: "DELETE", repeatable: true });
  }

  /** Not repeated here: the caller decides, knowing Lark refuses a second email with the same Message-ID. */
  async send(mailbox: string, raw: string): Promise<{ messageId: string | null; threadId: string | null }> {
    const d = await this.call<{ message_id?: string; thread_id?: string }>(`${box(mailbox)}/messages/send`, { method: "POST", body: { raw }, timeoutMs: 90_000 });
    return { messageId: d.message_id ?? null, threadId: d.thread_id ?? null };
  }

  // ── Events ───────────────────────────────────────────────────────────────

  async subscribe(mailbox: string): Promise<void> {
    await this.call(`${box(mailbox)}/event/subscribe`, { method: "POST", body: { event_type: 1 }, repeatable: true });
  }

  async unsubscribe(mailbox: string): Promise<void> {
    await this.call(`${box(mailbox)}/event/unsubscribe`, { method: "POST", body: { event_type: 1 }, repeatable: true });
  }
}

const enc = encodeURIComponent;
const box = (mailbox: string) => `/user_mailboxes/${enc(mailbox)}`;

/** What Lark asks for, or a growing pause of our own. Never more than eight seconds. */
function waitFor(response: Response, attempt: number): number {
  const asked = Number(response.headers.get("x-ogw-ratelimit-reset") ?? response.headers.get("retry-after"));
  const ms = Number.isFinite(asked) && asked > 0 ? asked * 1000 : 400 * 2 ** attempt;
  return Math.min(ms, 8_000);
}

/** Lark sends bodies as base64url. */
/**
 * The line shown under a subject. Lark's documentation says it is encoded like
 * the bodies, but the live service sends it as plain words (seen 12 December
 * 2026), and decoding those turns them into nonsense. Encoded ones are still
 * read, if they can't be mistaken for words: no spaces, and proper text inside.
 */
export function decodePreview(value: string | undefined): string {
  const raw = value ?? "";
  if (!/^[\w+/-]{4,}={0,2}$/.test(raw) || (raw.length < 12 && !raw.endsWith("="))) return raw;
  try {
    const bytes = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return /[\u0000-\u0008\u000e-\u001f\u007f]/.test(text) ? raw : text;
  } catch {
    return raw;
  }
}

export function decodeBody(value: string | undefined): string {
  if (!value) return "";
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}
