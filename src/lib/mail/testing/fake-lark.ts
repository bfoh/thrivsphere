import { createHash } from "node:crypto";
import { AUTHORIZE_URL, REVOKE_URL, TOKEN_URL } from "../lark-oauth";
import { APP_TOKEN_URL } from "../lark-admin";
import { LARK_BASE, PERSON_BASE, type LarkAddress, type LarkMessage } from "../lark-client";

/**
 * A stand-in for Lark, for automated tests only. It follows Lark's published
 * shapes and the rules the app depends on: refresh tokens work once, the same
 * Message-ID can't be sent twice, and a shared mailbox is refused to anyone
 * who isn't a member.
 */
export type FakeMailbox = { folders: { id: string; name: string; type: number; parent?: string }[]; messages: LarkMessage[]; drafts: Map<string, string>; sent: string[] };
type Person = { address: string; member: string[] };

export const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

const APP = "t-app";
const SYSTEM = ["INBOX", "SENT", "DRAFT", "ARCHIVED", "SPAM", "TRASH", "SCHEDULED"];

export class FakeLark {
  people = new Map<string, Person>();
  /** Public mailboxes in the organisation. */
  shared = new Set<string>();
  /** Whether the app has been given mail:public_mailbox. */
  /** Everyone in the business's Lark. */
  staff: { id: string; name: string; email: string; address?: string; department?: string; invited?: boolean; left?: boolean; once?: string }[] = [];
  mayManageStaff = true;
  /** Without contact:contact:readonly_as_app, Lark says who is there but not their address or status. */
  maySeeStaffDetails = true;
  mayManage = true;
  boxes = new Map<string, FakeMailbox>();
  /** access token -> who */
  access = new Map<string, string>();
  refresh = new Map<string, { who: string; used: boolean }>();
  codes = new Map<string, { who: string; challenge: string; used: boolean }>();
  files = new Map<string, Buffer>();
  calls: { method: string; path: string; body: unknown }[] = [];
  refreshes = 0;
  revoked: string[] = [];
  subscriptions: string[] = [];
  /** Answers to give instead of working, in order: match, then reply. */
  faults: { match: (method: string, path: string) => boolean; reply: () => Response | Promise<Response>; after?: boolean }[] = [];
  private n = 0;

  box(address: string): FakeMailbox {
    let b = this.boxes.get(address);
    if (!b) this.boxes.set(address, (b = { folders: SYSTEM.map((id) => ({ id, name: id, type: 1 })), messages: [], drafts: new Map(), sent: [] }));
    return b;
  }
  addPerson(address: string, member: string[] = []) {
    this.people.set(address, { address, member });
    member.forEach((a) => this.shared.add(a));
    [address, ...member].forEach((a) => this.box(a));
  }
  addMessage(address: string, m: Partial<LarkMessage> & { html?: string; text?: string }): LarkMessage {
    const id = m.message_id ?? `m${++this.n}`;
    const { html, text, ...rest } = m;
    const full: LarkMessage = {
      message_id: id,
      thread_id: `t-${id}`,
      subject: "Hello",
      head_from: { mail_address: "ann@example.org", name: "Ann Example" },
      to: [{ mail_address: address }],
      internal_date: String(Date.UTC(2026, 11, 1, 9, this.n)),
      message_state: 1,
      smtp_message_id: `${id}@example.org`,
      label_ids: ["UNREAD"],
      folder_id: "INBOX",
      attachments: [],
      body_html: html === undefined ? undefined : b64(html),
      body_plain_text: b64(text ?? "Hello there"),
      // Plain words, unlike the bodies.
      body_preview: (text ?? "Hello there").slice(0, 100),
      ...rest,
    };
    this.box(address).messages.push(full);
    return full;
  }
  code(who: string, challenge: string): string {
    const code = `code-${++this.n}`;
    this.codes.set(code, { who, challenge, used: false });
    return code;
  }
  issue(who: string) {
    const access_token = `u-access-${++this.n}`;
    const refresh_token = `ur-refresh-${++this.n}`;
    this.access.set(access_token, who);
    this.refresh.set(refresh_token, { who, used: false });
    return { code: 0, access_token, expires_in: 7200, refresh_token, refresh_token_expires_in: 604_800, scope: "mail:user_mailbox:readonly offline_access", token_type: "Bearer" };
  }

  fetch: typeof fetch = async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    const url = new URL(request.url);
    if (url.href.startsWith(AUTHORIZE_URL)) throw new Error("the browser goes there, not the server");
    if (url.href === TOKEN_URL) return this.token(await request.json());
    if (url.href === REVOKE_URL) {
      const token = new URLSearchParams(await request.text()).get("token")!;
      this.revoked.push(token);
      this.refresh.delete(token);
      return new Response("");
    }
    if (url.hostname === "files.larksuite.test") {
      const file = this.files.get(url.pathname.slice(1));
      if (request.headers.has("authorization")) throw new Error("a token was sent with a file download");
      return file ? new Response(new Uint8Array(file)) : new Response("gone", { status: 404 });
    }
    if (url.href === APP_TOKEN_URL) {
      const b = await request.json();
      const right = b.app_id === "cli_test" && b.app_secret === "secret_test";
      return Response.json(right ? { code: 0, msg: "ok", tenant_access_token: APP, expire: 7200 } : { code: 10014, msg: "app secret invalid" });
    }
    if (url.href === `${PERSON_BASE}/user_info`) {
      const who = this.access.get((request.headers.get("authorization") ?? "").replace("Bearer ", ""));
      return who ? Response.json({ code: 0, data: { name: who, open_id: `ou_${who}` } }) : Response.json({ code: 99991668 }, { status: 400 });
    }
    if (url.pathname.startsWith("/open-apis/contact/v3/")) {
      this.calls.push({ method: request.method, path: url.pathname.split("/contact/v3")[1], body: null });
      const fault = this.faults.findIndex((f) => f.match(request.method, url.pathname.split("/contact/v3")[1]));
      const [f] = fault >= 0 ? this.faults.splice(fault, 1) : [];
      if (f && !f.after) return f.reply();
      const reply = await this.contacts(request, url);
      return f ? f.reply() : reply;
    }
    if (!url.href.startsWith(LARK_BASE)) throw new Error(`unexpected request to ${url.hostname}`);
    const path = url.pathname.slice(new URL(LARK_BASE).pathname.length);
    const body = request.method === "GET" || request.method === "DELETE" ? null : await request.json().catch(() => null);
    this.calls.push({ method: request.method, path, body });
    const fault = this.faults.findIndex((f) => f.match(request.method, path));
    if (fault >= 0) {
      const [f] = this.faults.splice(fault, 1);
      // "after": Lark did the work, but its answer was lost.
      if (f.after) await this.api(request, url, path, body);
      return f.reply();
    }
    return this.api(request, url, path, body);
  };

  private token(b: Record<string, string>): Response {
    const fail = (code: number) => Response.json({ code, error: "invalid_grant", error_description: "no" }, { status: 400 });
    if (b.client_id !== "cli_test" || b.client_secret !== "secret_test") return fail(20002);
    if (b.grant_type === "authorization_code") {
      const c = this.codes.get(b.code);
      if (!c) return fail(20003);
      if (c.used) return fail(20065);
      if (createHash("sha256").update(b.code_verifier ?? "").digest("base64url") !== c.challenge) return fail(20049);
      c.used = true;
      return Response.json(this.issue(c.who));
    }
    this.refreshes++;
    const r = this.refresh.get(b.refresh_token);
    if (!r) return fail(20026);
    if (r.used) return fail(20073);
    r.used = true;
    return Response.json(this.issue(r.who));
  }

  /** The staff list, as the app. */
  private contacts(request: Request, url: URL): Promise<Response> | Response {
    const fail = (status: number, code: number) => Response.json({ code, msg: "no" }, { status });
    const ok = (data: unknown = {}) => Response.json({ code: 0, msg: "success", data });
    if (request.headers.get("authorization") !== `Bearer ${APP}`) return fail(400, 99991663);
    if (!this.mayManageStaff) return fail(400, 99991672);
    const path = url.pathname.split("/contact/v3")[1];
    if (path === "/departments/0/children") return ok({ items: [{ open_department_id: "od-team" }], has_more: false });
    if (path === "/users/find_by_department") {
      const dept = url.searchParams.get("department_id");
      const from = Number(url.searchParams.get("page_token") ?? 0);
      const all = this.staff.filter((s) => (s.department ?? "0") === dept);
      // Two at a time, so paging is always exercised.
      return ok({ items: all.slice(from, from + 2).map((s) => !this.maySeeStaffDetails ? { open_id: s.id, name: s.name } : ({ open_id: s.id, name: s.name, enterprise_email: s.address, status: { is_unjoin: s.invited ?? false, is_resigned: s.left ?? false } })), has_more: from + 2 < all.length, page_token: String(from + 2) });
    }
    return (async () => {
      const b = (await request.json()) as Record<string, string>;
      const taken = this.staff.some((s) => s.address === b.enterprise_email) || this.shared.has(b.enterprise_email);
      if (request.method === "PATCH") {
        const person = this.staff.find((s) => path === `/users/${s.id}`);
        if (!person) return fail(400, 41012);
        if (taken && person.address !== b.enterprise_email) return fail(400, 44024);
        person.address = b.enterprise_email;
        return ok();
      }
      const once = url.searchParams.get("client_token")!;
      if (this.staff.some((s) => s.once === once)) return ok();
      if (this.staff.some((s) => s.email === b.email)) return fail(400, 41002);
      if (taken) return fail(400, 44024);
      this.staff.push({ id: `ou_${b.enterprise_email}`, name: b.name, email: b.email, address: b.enterprise_email, invited: true, once });
      return ok();
    })();
  }

  /** Shared mailboxes, as the app. Off until the app has the permission, as in Lark. */
  private admin(request: Request, path: string, body: unknown, ok: (data?: unknown) => Response, fail: (status: number, code: number) => Response): Response {
    // Only the app's own pass works here, never a person's.
    if (request.headers.get("authorization") !== `Bearer ${APP}`) return fail(400, 99991663);
    if (!this.mayManage) return fail(400, 99991672);
    const [, , mailbox, part, memberId] = path.split("/").map(decodeURIComponent);
    const b = (body ?? {}) as Record<string, string>;
    if (!mailbox) {
      if (request.method === "GET") return ok({ items: [...this.shared].map((email) => ({ public_mailbox_id: `pm-${email}`, email })), has_more: false });
      if (this.shared.has(b.email) || this.people.has(b.email)) return fail(409, 1234006);
      this.shared.add(b.email);
      this.box(b.email);
      return ok({ public_mailbox_id: `pm-${b.email}`, email: b.email, name: b.name });
    }
    if (!this.shared.has(mailbox)) return fail(404, 1234016);
    if (!part) return ok({ email: mailbox });
    const members = [...this.people.values()].filter((p) => p.member.includes(mailbox));
    if (request.method === "GET") return ok({ items: members.map((p) => ({ member_id: `m-${p.address}`, user_id: `ou_${p.address}`, type: "USER" })), has_more: false });
    if (request.method === "POST") {
      const p = [...this.people.values()].find((x) => `ou_${x.address}` === b.user_id);
      if (!p) return fail(400, 1234008);
      if (!p.member.includes(mailbox)) p.member.push(mailbox);
      return ok({ member_id: `m-${p.address}`, user_id: b.user_id, type: "USER" });
    }
    const gone = members.find((p) => `m-${p.address}` === memberId);
    if (!gone) return fail(404, 1234040);
    gone.member = gone.member.filter((a) => a !== mailbox);
    return ok();
  }

  private api(request: Request, url: URL, path: string, body: unknown): Response {
    const fail = (status: number, code: number) => Response.json({ code, msg: "no" }, { status });
    const ok = (data: unknown = {}) => Response.json({ code: 0, msg: "success", data });
    if (path.startsWith("/public_mailboxes")) return this.admin(request, path, body, ok, fail);
    const who = this.access.get((request.headers.get("authorization") ?? "").replace("Bearer ", ""));
    const person = who && this.people.get(who);
    if (!person) return fail(400, 99991668);
    const m = /^\/user_mailboxes\/([^/]+)(\/.*)$/.exec(path);
    if (!m) return fail(404, 1);
    const asked = decodeURIComponent(m[1]);
    const address = asked === "me" ? person.address : asked;
    const rest = m[2].split("/").map(decodeURIComponent).join("/");
    if (rest === "/profile") return ok({ primary_email_address: person.address });
    if (rest === "/accessible_mailboxes") {
      return ok({ accessible_mailboxes: [{ email_address: person.address, email_type: "USER_PRIMARY" }, ...person.member.map((a) => ({ email_address: a, email_type: "PUBLIC_MAILBOX" }))] });
    }
    if (address !== person.address && !person.member.includes(address)) return fail(403, 1234017);
    const box = this.boxes.get(address)!;
    const q = url.searchParams;
    const b = (body ?? {}) as Record<string, never>;
    const find = (id: string) => box.messages.find((x) => x.message_id === id);
    const lite = (x: LarkMessage) => ({ ...x, body_html: undefined, body_plain_text: undefined });

    if (rest === "/folders") {
      return ok({
        items: box.folders.map((f) => ({
          id: f.id,
          name: f.name,
          folder_type: f.type,
          parent_folder_id: f.parent ?? "0",
          unread_message_count: box.messages.filter((x) => x.folder_id === f.id && x.label_ids?.includes("UNREAD")).length,
        })),
      });
    }
    if (rest === "/messages" && request.method === "GET") {
      const list = box.messages
        .filter((x) => (q.get("folder_id") ? x.folder_id === q.get("folder_id") : x.label_ids?.includes(q.get("label_id") ?? "")))
        .filter((x) => q.get("only_unread") !== "true" || x.label_ids?.includes("UNREAD"))
        .sort((x, y) => Number(y.internal_date) - Number(x.internal_date));
      const start = Number(q.get("page_token") ?? 0);
      const size = Number(q.get("page_size"));
      if (!(size >= 1 && size <= 20)) return fail(400, 1234008);
      const more = start + size < list.length;
      return ok({ items: list.slice(start, start + size).map((x) => x.message_id), has_more: more, page_token: more ? String(start + size) : "" });
    }
    if (rest === "/messages/batch_get") return ok({ messages: [...(b.message_ids as string[])].reverse().flatMap((id) => (find(id) ? [(b.format as string) === "metadata" ? lite(find(id)!) : find(id)] : [])) });
    if (rest === "/messages/batch_modify" || rest === "/messages/batch_trash") {
      const ids = b.message_ids as string[];
      if (ids.length > 20) return fail(400, 1234008);
      for (const id of ids) {
        const x = find(id);
        if (!x) continue;
        const labels = new Set(x.label_ids);
        ((b.add_label_ids as string[] | undefined) ?? []).forEach((l) => labels.add(l));
        ((b.remove_label_ids as string[] | undefined) ?? []).forEach((l) => labels.delete(l));
        x.label_ids = [...labels];
        if (rest.endsWith("trash")) x.folder_id = "TRASH";
        else if (b.add_folder) {
          if (!box.folders.some((f) => f.id === (b.add_folder as string))) return fail(400, 1236008);
          x.folder_id = b.add_folder;
        }
      }
      return ok();
    }
    if (rest === "/messages/send") {
      const eml = Buffer.from(b.raw as string, "base64url").toString("utf8");
      const id = /^Message-ID: <([^>]+)>/im.exec(eml)?.[1] ?? `auto-${++this.n}`;
      if (box.sent.some((s) => s.includes(`Message-ID: <${id}>`))) return fail(409, 1236005);
      box.sent.push(eml);
      const sent = this.addMessage(address, { smtp_message_id: id, folder_id: "SENT", message_state: 2, label_ids: [], head_from: { mail_address: address } });
      return ok({ message_id: sent.message_id, thread_id: sent.thread_id });
    }
    if (rest === "/search") {
      const text = ((b.query as string | undefined) ?? "").toLowerCase();
      const filter = (b.filter ?? {}) as { from?: string[]; to?: string[]; cc?: string[] };
      const named = (list: (LarkAddress | undefined)[] | undefined, want: string[] | undefined) => !want || (list ?? []).some((a) => a && want.some((w) => `${a.name ?? ""} ${a.mail_address}`.toLowerCase().includes(w.toLowerCase())));
      const hits = box.messages.filter((x) => (x.subject ?? "").toLowerCase().includes(text) && named([x.head_from], filter.from) && named(x.to, filter.to) && named(x.cc, filter.cc));
      return ok({ items: hits.map((x) => ({ id: `card-${x.message_id}`, meta_data: { message_biz_id: x.message_id, title: x.subject } })), total: hits.length, has_more: false });
    }
    if (rest === "/drafts" && request.method === "POST") {
      const id = `d${++this.n}`;
      box.drafts.set(id, b.raw);
      return ok({ draft: { id } });
    }
    const draft = /^\/drafts\/([^/]+)$/.exec(rest);
    if (draft) {
      if (!box.drafts.has(draft[1])) return fail(404, 1234050);
      if (request.method === "PUT") box.drafts.set(draft[1], b.raw);
      if (request.method === "DELETE") box.drafts.delete(draft[1]);
      if (request.method !== "GET") return ok({ draft: { id: draft[1] } });
      const eml = Buffer.from(box.drafts.get(draft[1])!, "base64url").toString("utf8");
      const attachments = [...eml.matchAll(/Content-Disposition: attachment; filename="?([^"\r\n]+)"?[\s\S]*?\r\n\r\n([A-Za-z0-9+/=\r\n]*)/g)].map((a, i) => {
        const id = `${draft[1]}-file${i}`;
        this.files.set(id, Buffer.from(a[2], "base64"));
        return { id, filename: a[1], is_inline: false };
      });
      const html = /Content-Type: text\/html[\s\S]*?\r\n\r\n([\s\S]*?)(?:\r\n--|$)/.exec(eml)?.[1] ?? "";
      return ok({ draft: { id: draft[1], message: { message_id: draft[1], subject: /^Subject: (.*)$/m.exec(eml)?.[1]?.trim(), to: [...(/^To: (.*)$/m.exec(eml)?.[1] ?? "").matchAll(/[\w.+-]+@[\w.-]+/g)].map((x) => ({ mail_address: x[0] })), body_html: b64(html), message_state: 3, attachments } } });
    }
    const thread = /^\/threads\/([^/]+)$/.exec(rest);
    if (thread) {
      const hidden = q.get("include_spam_trash") === "true";
      const messages = box.messages.filter((x) => x.thread_id === thread[1] && (hidden || !["SPAM", "TRASH"].includes(x.folder_id!)));
      return messages.length > 0 ? ok({ thread: { id: thread[1], messages } }) : fail(404, 1234034);
    }
    const links = /^\/messages\/([^/]+)\/attachments\/download_url$/.exec(rest);
    if (links) {
      const x = find(links[1]);
      const ids = q.getAll("attachment_ids").filter((id) => x?.attachments?.some((a) => a.id === id) || (box.drafts.has(links[1]) && id.startsWith(`${links[1]}-file`)));
      return ok({ download_urls: ids.map((id) => ({ attachment_id: id, download_url: `https://files.larksuite.test/${id}` })) });
    }
    const message = /^\/messages\/([^/]+)$/.exec(rest);
    if (message) return find(message[1]) ? ok({ message: find(message[1]) }) : fail(404, 1234034);
    if (rest === "/event/subscribe") {
      this.subscriptions.push(address);
      return ok();
    }
    if (rest === "/event/unsubscribe") return ok();
    return fail(404, 1);
  }
}
