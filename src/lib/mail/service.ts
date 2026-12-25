import { and, count, eq, gte, inArray, lt, or } from "drizzle-orm";
import type { Actor } from "@/lib/authz";
import { hide, readBook, remember, together, type Contact } from "./address-book";
import { mailDrafts, mailSends } from "@/db/schema/mail";
import { buildEmail, checkCompose, encodeEmail, quoteHtml, threadHeaders, type ComposeInput, type OutgoingFile } from "./compose";
import { webhookConfig, type LarkConfig } from "./config";
import { open, seal, sign } from "./encryption";
import { MailError } from "./errors";
import { MAX_TOTAL_BYTES, isRisky, previewType, safeFilename } from "./files";
import { LarkMail, decodeBody, decodePreview, type LarkAddress, type LarkFolder, type LarkMessage } from "./lark-client";
import { listMailboxes, resolveMailbox, type Mailbox } from "./mailboxes";
import { formatPerson, isAddress, parseRecipients, type Person } from "./recipients";
import { cleanComposedHtml, cleanEmailHtml, decodeCid, emailDocument, htmlToText, plainTextToHtml, safeHref } from "./sanitize";
import { addUsage, backgroundAllowed, claimSync, handlersFor, handlingOf, readStates, recordActivity, setUnread, shiftUnread, usageThisMonth, type ActivityAction } from "./state";
import { tokenSource, type Db } from "./token-manager";
import { STARRED, SYSTEM_FOLDERS, type DraftView, type FolderView, type ListPage, type MailAction, type MessageSummary, type MessageView, type StatusView, type ThreadView, type UploadView } from "./types";
import { loadUploads, removeUploads, storeWhole, type FileStore } from "./uploads";

/**
 * Everything a member of staff can do with mail. One service per request, for
 * one signed-in person; every method starts by resolving the mailbox from that
 * person's own permissions.
 */
export type ServiceDeps = {
  db: Db;
  config: LarkConfig;
  files: FileStore;
  fetcher?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** The access log. Given ids and actions only. */
  audit?: (entry: { action: "view" | "create" | "update" | "delete"; entityId: string | null; detail: string }) => Promise<void>;
};

/** How often the unread total is checked when nothing has told us of a change. */
const SYNC_LIVE_MS = 45 * 60_000;
const SYNC_QUIET_MS = 15 * 60_000;
/** How often Sent is read for people to suggest, and how far back the first time (20 emails a page). */
const PEOPLE_MS = 24 * 3_600_000;
const PEOPLE_PAGES = 15;
/** One answer from the server stays under the host's 4.5 MB limit. */
const THREAD_BUDGET = 3_000_000;
const BODY_LIMIT = 2_000_000;
const INLINE_LIMIT = 3_000_000;

export const SEND_LIMITS = { burst: 20, burstMs: 10 * 60_000, day: 200 };

export class MailService {
  private calls = 0;
  private readonly now: () => Date;
  constructor(
    private readonly deps: ServiceDeps,
    private readonly actor: Actor
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Writes down how many calls this request made. Call once, at the end. */
  async finish(): Promise<void> {
    const n = this.calls;
    this.calls = 0;
    await addUsage(this.deps.db, n, this.now()).catch((err) => console.error("[mail] usage not recorded", err));
  }

  private async box(key: string): Promise<{ box: Mailbox; lark: LarkMail }> {
    const { db, config, fetcher, now, sleep } = this.deps;
    const box = await resolveMailbox(db, this.actor, key);
    const lark = new LarkMail({ token: tokenSource(db, box.connection, { config, fetcher, now, sleep }), onCall: () => this.calls++, fetcher, sleep });
    return { box, lark };
  }

  private async audit(box: Mailbox, action: "view" | "create" | "update" | "delete", detail: string): Promise<void> {
    if (box.shared) await this.deps.audit?.({ action, entityId: box.key, detail });
  }

  private async activity(box: Mailbox, action: ActivityAction, threadId: string | null, messageId?: string | null): Promise<void> {
    if (!box.shared) return;
    await recordActivity(this.deps.db, { mailboxId: box.key, userId: this.actor.userId, action, threadId, messageId });
  }

  // ── Where things stand ───────────────────────────────────────────────────

  /** Cheap enough to ask every minute: our own database, and Lark only now and then. */
  async status(): Promise<StatusView> {
    const { db } = this.deps;
    const { connection, mailboxes } = await listMailboxes(db, this.actor);
    const live = webhookConfig() !== null;
    if (!connection || connection.status !== "active") return { mailboxes: [], live };
    const now = this.now();
    if (backgroundAllowed(await usageThisMonth(db, now))) {
      for (const m of mailboxes) {
        if (!(await claimSync(db, m.address, now, live ? SYNC_LIVE_MS : SYNC_QUIET_MS))) continue;
        try {
          await this.folders(m.key);
        } catch (err) {
          // The next check tries again; the last known total still shows.
          console.warn("[mail] background check failed", err instanceof MailError ? `${err.code} ${err.larkCode ?? ""}` : "error");
        }
      }
    }
    const states = await readStates(db, mailboxes.map((m) => m.address));
    return {
      live,
      mailboxes: mailboxes.map((m) => {
        const s = states.get(m.address);
        return { key: m.key, unread: s?.unread ?? 0, lastEventAt: s?.lastEventAt?.toISOString() ?? null };
      }),
    };
  }

  async folders(key: string): Promise<FolderView[]> {
    const { box, lark } = await this.box(key);
    const items = await lark.folders(box.larkId);
    const inbox = items.find((f) => f.id === "INBOX");
    if (inbox) await setUnread(this.deps.db, box.address, inbox.unread_message_count ?? 0, this.now());
    const system = new Set<string>(SYSTEM_FOLDERS);
    const parents = new Map(items.map((f) => [f.id, f.parent_folder_id ?? "0"]));
    const depth = (id: string) => {
      let d = 0;
      for (let p = parents.get(id); p && p !== "0" && parents.has(p) && d < 5; p = parents.get(p)) d++;
      return d;
    };
    return inTreeOrder(items).map((f) => ({ id: f.id, name: f.name, unread: f.unread_message_count ?? 0, system: system.has(f.id) || f.folder_type === 1, depth: depth(f.id) }));
  }

  // ── Lists ────────────────────────────────────────────────────────────────

  async list(key: string, q: { folder: string; unread: boolean; page?: string }): Promise<ListPage> {
    const { box, lark } = await this.box(key);
    const { items, pageToken } = await lark.messageIds(box.larkId, {
      ...(q.folder === STARRED ? { label: STARRED } : { folder: q.folder }),
      unread: q.unread,
      pageToken: q.page,
    });
    return this.page(box, lark, items, pageToken, null);
  }

  /** The newest emails in the inbox with their words, for the email assistant. Files and pictures are not opened. */
  async newest(key: string): Promise<{ messages: (MessageSummary & { text: string; hidden: string })[]; more: boolean }> {
    const { box, lark } = await this.box(key);
    const { items, pageToken } = await lark.messageIds(box.larkId, { folder: "INBOX" });
    const found = new Map((await lark.messages(box.larkId, items, "full")).map((m) => [m.message_id, m]));
    const messages = items.flatMap((id) => {
      const m = found.get(id);
      if (!m) return [];
      const plain = decodeBody(m.body_plain_text);
      // An email can say one thing in its plain half and another in the half people see.
      const seen = htmlToText(decodeBody(m.body_html).slice(0, BODY_LIMIT));
      return [{ ...toSummary(m), text: (seen || plain).slice(0, 200_000), hidden: seen ? plain.slice(0, 200_000) : "" }];
    });
    return { messages, more: pageToken !== null };
  }

  async search(key: string, q: SearchQuery): Promise<ListPage> {
    const { box, lark } = await this.box(key);
    if (q.person) return this.searchPerson(box, lark, { ...q, person: q.person });
    const r = await lark.search(box.larkId, searchBody(q, this.now()), q.page);
    return this.page(box, lark, r.ids, r.pageToken, r.notice);
  }

  /** Lark filters by one place at a time, so From, To and Cc are asked for separately and put together. */
  private async searchPerson(box: Mailbox, lark: LarkMail, q: SearchQuery & { person: string }): Promise<ListPage> {
    const places = ["from", "to", "cc"] as const;
    const from = q.page ? readPages(q.page, places.length) : places.map(() => "");
    const found = await Promise.all(
      places.map(async (place, i) => {
        const at = from[i];
        if (at === null) return { ids: [], pageToken: null, notice: null };
        return lark.search(box.larkId, searchBody({ ...q, text: "", from: undefined, to: undefined }, this.now(), { [place]: [q.person] }), at || undefined);
      })
    );
    const next = found.map((f) => f.pageToken);
    const ids = [...new Set(found.flatMap((f) => f.ids))];
    return this.page(box, lark, ids, next.some(Boolean) ? Buffer.from(JSON.stringify(next)).toString("base64url") : null, found.find((f) => f.notice)?.notice ?? null);
  }

  // ── People to suggest ────────────────────────────────────────────────────

  /** Everyone written to from the mailboxes this person can open. */
  async people(): Promise<{ people: Person[] }> {
    const { db } = this.deps;
    const { connection, mailboxes } = await listMailboxes(db, this.actor);
    if (connection?.status !== "active") return { people: [] };
    const mayAsk = backgroundAllowed(await usageThisMonth(db, this.now()));
    const books = await Promise.all(mailboxes.map((m) => this.contacts(m.key, m.address, mayAsk)));
    return { people: together(books, new Set(mailboxes.map((m) => m.address))) };
  }

  /** Sending from here adds people as it goes. Once a day Sent is read too, for email sent from the Lark app. */
  private async contacts(key: string, address: string, mayAsk: boolean): Promise<Contact[]> {
    const { db } = this.deps;
    const now = this.now();
    const book = await readBook(db, address);
    if (!mayAsk || (book.loadedAt && now.getTime() - book.loadedAt.getTime() < PEOPLE_MS)) return book.contacts;
    try {
      const { box, lark } = await this.box(key);
      const since = book.loadedAt ? book.loadedAt.getTime() - 3_600_000 : 0;
      const written: Contact[] = [];
      let page: string | null = null;
      for (let i = 0; i < PEOPLE_PAGES; i++) {
        const ids = await lark.messageIds(box.larkId, { folder: "SENT", pageToken: page ?? undefined });
        const sent = await lark.messages(box.larkId, ids.items);
        for (const m of sent) for (const p of [...people(m.to), ...people(m.cc), ...people(m.bcc)]) written.push({ ...p, at: dateOf(m)?.getTime() ?? 0 });
        page = ids.pageToken;
        if (!page || sent.some((m) => (dateOf(m)?.getTime() ?? since) < since)) break;
      }
      return (await remember(db, address, written, now)).contacts;
    } catch (err) {
      console.warn("[mail] suggestions not refreshed", err instanceof MailError ? `${err.code} ${err.larkCode ?? ""}` : "error");
      return book.contacts;
    }
  }

  async forgetPerson(person: string): Promise<void> {
    const { mailboxes } = await listMailboxes(this.deps.db, this.actor);
    for (const m of mailboxes) await hide(this.deps.db, m.address, person, this.now().getTime());
  }

  private async page(box: Mailbox, lark: LarkMail, ids: string[], nextPage: string | null, notice: string | null): Promise<ListPage> {
    const found = new Map((await lark.messages(box.larkId, ids)).map((m) => [m.message_id, m]));
    const messages = ids.flatMap((id) => {
      const m = found.get(id);
      return m ? [toSummary(m)] : [];
    });
    const handlers = box.shared ? await handlersFor(this.deps.db, box.key, messages.map((m) => m.threadId)) : {};
    return { messages, nextPage, notice, handlers };
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  async thread(key: string, q: { threadId: string; messageId: string; folder: string }): Promise<ThreadView> {
    const { box, lark } = await this.box(key);
    const hidden = q.folder === "SPAM" || q.folder === "TRASH";
    let raw: LarkMessage[] = [];
    try {
      raw = await lark.thread(box.larkId, q.threadId, hidden);
    } catch (err) {
      // If the conversation can't be fetched, the message itself still can.
      if (!(err instanceof MailError) || !["not_found", "invalid"].includes(err.code)) throw err;
    }
    if (!raw.some((m) => m.message_id === q.messageId)) raw = [...raw, await lark.message(box.larkId, q.messageId)];
    const seen = new Set<string>();
    raw = raw.filter((m) => m.message_id && m.message_state !== 3 && !seen.has(m.message_id) && seen.add(m.message_id));
    raw.sort((a, b) => Number(a.internal_date ?? 0) - Number(b.internal_date ?? 0));

    // The one asked for first, then newest to oldest, until the answer is full.
    const order = [...raw].sort((a, b) => Number(b.message_id === q.messageId) - Number(a.message_id === q.messageId) || Number(b.internal_date ?? 0) - Number(a.internal_date ?? 0));
    const views = new Map<string, MessageView>();
    let used = 0;
    for (const m of order) {
      const view = toView(m, used > THREAD_BUDGET);
      used += view.document.length + view.text.length;
      views.set(view.id, view);
    }
    await this.audit(box, "view", "opened a conversation in a shared mailbox");
    return {
      messages: raw.map((m) => views.get(m.message_id!)!),
      handling: box.shared ? await handlingOf(this.deps.db, box.key, q.threadId, this.actor.userId) : null,
    };
  }

  async message(key: string, id: string): Promise<MessageView> {
    const { box, lark } = await this.box(key);
    const view = toView(await lark.message(box.larkId, id), false);
    await this.audit(box, "view", "opened a message in a shared mailbox");
    return view;
  }

  /** The pictures sent inside one email, as data the reading frame may show. */
  async inlineImages(key: string, messageId: string, attachmentIds: string[]): Promise<Record<string, string>> {
    const { box, lark } = await this.box(key);
    const links = await lark.attachmentLinks(box.larkId, messageId, attachmentIds.slice(0, 20));
    const out: Record<string, string> = {};
    let room = INLINE_LIMIT;
    for (const [id, link] of links) {
      const bytes = await this.download(link, room).catch(() => null);
      const type = bytes && imageType(bytes);
      if (!bytes || !type) continue;
      room -= bytes.length;
      out[id] = `data:${type};base64,${bytes.toString("base64")}`;
    }
    return out;
  }

  async attachment(key: string, messageId: string, attachmentId: string, token: string): Promise<{ filename: string; body: ReadableStream<Uint8Array>; length: string | null }> {
    const filename = open(token, `attachment:${messageId}:${attachmentId}`);
    if (!filename) throw new MailError("not_found", "That attachment link is no longer valid. Please open the email again.");
    const { box, lark } = await this.box(key);
    const link = (await lark.attachmentLinks(box.larkId, messageId, [attachmentId])).get(attachmentId);
    if (!link) throw new MailError("not_found", "Lark couldn't find that attachment.");
    const response = await this.fetchFile(link, 120_000);
    await this.audit(box, "view", "opened an attachment in a shared mailbox");
    return { filename, body: response.body!, length: response.headers.get("content-length") };
  }

  private async fetchFile(link: string, timeoutMs: number): Promise<Response> {
    if (!link.startsWith("https://")) throw new MailError("unavailable", "Lark didn't give a safe link to that attachment.");
    try {
      // No token goes with it: the link itself is the permission, and it may leave Lark's API.
      const response = await (this.deps.fetcher ?? fetch)(link, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok && response.body) return response;
    } catch {}
    throw new MailError("unavailable", "The attachment couldn't be fetched from Lark. Please try again.");
  }

  private async download(link: string, limit: number): Promise<Buffer> {
    const response = await this.fetchFile(link, 45_000);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new MailError("invalid", "That attachment is too large.");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  // ── Changing ─────────────────────────────────────────────────────────────

  async modify(key: string, q: { ids: string[]; threadIds: string[]; action: MailAction; folder?: string; inboxUnread: number }): Promise<void> {
    const { box, lark } = await this.box(key);
    const change = {
      read: { remove: ["UNREAD"] },
      unread: { add: ["UNREAD"] },
      star: { add: [STARRED] },
      unstar: { remove: [STARRED] },
      archive: { folder: "ARCHIVED" },
      inbox: { folder: "INBOX" },
      spam: { folder: "SPAM" },
      move: { folder: q.folder },
      trash: null,
    }[q.action];
    if (q.action === "move" && (!q.folder || ["TRASH", "DRAFT", "SCHEDULED"].includes(q.folder))) throw new MailError("invalid", "Choose a folder to move this to.");
    for (let i = 0; i < q.ids.length; i += 20) {
      const ids = q.ids.slice(i, i + 20);
      if (change) await lark.modify(box.larkId, ids, change);
      else await lark.trash(box.larkId, ids);
    }
    const moved = Math.min(q.inboxUnread, q.ids.length);
    await shiftUnread(this.deps.db, box.address, q.action === "unread" ? moved : ["star", "unstar", "inbox"].includes(q.action) ? 0 : -moved);

    const history = ({ archive: "archived", spam: "spam", move: "moved", trash: "trashed" } as Partial<Record<MailAction, ActivityAction>>)[q.action];
    if (history) {
      for (const threadId of new Set(q.threadIds)) await this.activity(box, history, threadId);
      await this.audit(box, history === "trashed" ? "delete" : "update", `${history === "trashed" ? "moved to Trash" : history} ${q.ids.length} message${q.ids.length === 1 ? "" : "s"} in a shared mailbox`);
    }
  }

  async claim(key: string, threadId: string, claimed: boolean): Promise<ThreadView["handling"]> {
    const { box } = await this.box(key);
    if (!box.shared) throw new MailError("invalid", "Only enquiries in a shared mailbox can be taken on.");
    await this.activity(box, claimed ? "claimed" : "released", threadId);
    await this.audit(box, "update", claimed ? "took on an enquiry in a shared mailbox" : "let go of an enquiry in a shared mailbox");
    return handlingOf(this.deps.db, box.key, threadId, this.actor.userId);
  }

  // ── Writing ──────────────────────────────────────────────────────────────

  private async compile(box: Mailbox, lark: LarkMail, input: ComposeInput, sending: boolean, messageId?: string): Promise<{ raw: string; recipients: number; threadId: string | null }> {
    const { db, files } = this.deps;
    const checked = checkCompose(input, sending);
    const attached = await loadUploads(db, files, this.actor.userId, input.uploads);

    let html = checked.html;
    let threading: ReturnType<typeof threadHeaders> = {};
    let threadId: string | null = null;
    const inline: OutgoingFile[] = [];
    if (input.kind !== "new" && input.sourceMessageId) {
      const source = await lark.message(box.larkId, input.sourceMessageId);
      if (input.kind !== "forward") {
        threading = threadHeaders({ smtpId: source.smtp_message_id, references: refs(source) });
        threadId = source.thread_id ?? null;
      } else threadId = source.thread_id ?? null;
      // A saved draft leaves the original out, so opening it again doesn't double it.
      if (sending && input.includeOriginal) {
        const quoted = await this.quotable(box, lark, source, MAX_TOTAL_BYTES - attached.reduce((n, f) => n + f.content.length, 0));
        inline.push(...quoted.inline);
        html += quoteHtml(input.kind, {
          from: person(source.head_from),
          to: people(source.to),
          cc: people(source.cc),
          subject: source.subject ?? "",
          date: dateOf(source),
          html: quoted.html,
        });
      }
    }
    const eml = await buildEmail({
      from: { name: box.name === box.address ? "" : box.name, address: box.address },
      to: checked.to,
      cc: checked.cc,
      bcc: checked.bcc,
      subject: checked.subject,
      html,
      messageId,
      ...threading,
      files: [...inline, ...attached],
      date: this.now(),
    });
    return { raw: encodeEmail(eml), recipients: checked.to.length + checked.cc.length + checked.bcc.length, threadId };
  }

  /** The original, cleaned, with the pictures that were inside it. */
  private async quotable(box: Mailbox, lark: LarkMail, source: LarkMessage, room: number): Promise<{ html: string; inline: OutgoingFile[] }> {
    const body = decodeBody(source.body_html);
    if (!body.trim()) return { html: plainTextToHtml(decodeBody(source.body_plain_text)), inline: [] };
    const wanted = new Map((source.attachments ?? []).filter((a) => a.id && a.cid && a.is_inline).map((a) => [decodeCid(a.cid!), a]));
    const used = cleanEmailHtml(body, { remote: () => null, inline: () => null }).cids.filter((c) => wanted.has(c)).slice(0, 20);
    const inline: OutgoingFile[] = [];
    if (used.length > 0) {
      const links = await lark.attachmentLinks(box.larkId, source.message_id!, used.map((c) => wanted.get(c)!.id!)).catch(() => new Map<string, string>());
      for (const cid of used) {
        const link = links.get(wanted.get(cid)!.id!);
        const content = link ? await this.download(link, Math.min(room, 5_000_000)).catch(() => null) : null;
        const type = content && imageType(content);
        if (!content || !type) continue;
        room -= content.length;
        inline.push({ filename: safeFilename(wanted.get(cid)!.filename || "image"), contentType: type, content, cid: `q${inline.length}-${box.address}` });
        wanted.get(cid)!.cid = inline[inline.length - 1].cid;
      }
    }
    const ready = new Set(inline.map((f) => f.cid));
    const { html } = cleanEmailHtml(body, {
      remote: (url) => {
        const href = safeHref(url);
        return href ? { use: href } : null;
      },
      inline: (cid) => {
        const renamed = wanted.get(cid)?.cid;
        return renamed && ready.has(renamed) ? `cid:${renamed}` : null;
      },
    });
    return { html: html.replace(/<img\b[^>]*data-blocked="[^"]*"[^>]*>/g, ""), inline };
  }

  async saveDraft(key: string, input: ComposeInput): Promise<{ draftId: string }> {
    const { db } = this.deps;
    const { box, lark } = await this.box(key);
    const { raw } = await this.compile(box, lark, input, false);
    let draftId = input.draftId ?? null;
    if (draftId) {
      try {
        await lark.updateDraft(box.larkId, draftId, raw);
      } catch (err) {
        // Sent or deleted somewhere else: keep the person's words in a new one.
        if (!(err instanceof MailError) || err.code !== "not_found") throw err;
        draftId = null;
      }
    }
    draftId ??= await lark.createDraft(box.larkId, raw);
    const meta = { kind: input.kind, sourceMessageId: input.sourceMessageId ?? null, includeOriginal: input.includeOriginal, userId: this.actor.userId, updatedAt: this.now() };
    await db.insert(mailDrafts).values({ address: box.address, draftId, ...meta }).onConflictDoUpdate({ target: [mailDrafts.address, mailDrafts.draftId], set: meta });
    return { draftId };
  }

  async openDraft(key: string, draftId: string): Promise<DraftView> {
    const { db } = this.deps;
    const { box, lark } = await this.box(key);
    const m = await lark.draft(box.larkId, draftId);
    const [meta] = await db.select().from(mailDrafts).where(and(eq(mailDrafts.address, box.address), eq(mailDrafts.draftId, draftId))).limit(1);
    const body = decodeBody(m.body_html);
    const attachments = (m.attachments ?? []).filter((a) => a.id);
    const copied = await this.copy(box, lark, m.message_id ?? draftId, attachments.filter((a) => !a.is_inline).map((a) => ({ id: a.id!, filename: a.filename })));
    const notices = [
      attachments.some((a) => a.is_inline) && "This draft has pictures in its text, which can only be edited in the Lark app. Saving it here leaves them out.",
      copied.skipped.length > 0 && `Couldn't bring back: ${copied.skipped.join(", ")}. Saving or sending from here leaves ${copied.skipped.length === 1 ? "it" : "them"} out.`,
    ].filter(Boolean);
    const line = (list: LarkAddress[] | undefined) => people(list).map(formatPerson).join(", ");
    return {
      draftId,
      kind: meta?.kind ?? "new",
      sourceMessageId: meta?.sourceMessageId ?? null,
      includeOriginal: meta?.includeOriginal ?? false,
      to: line(m.to),
      cc: line(m.cc),
      bcc: line(m.bcc),
      subject: m.subject ?? "",
      html: cleanComposedHtml(body.trim() ? body : plainTextToHtml(decodeBody(m.body_plain_text))),
      uploads: copied.uploads,
      notice: notices.join(" ") || null,
    };
  }

  async deleteDraft(key: string, draftId: string): Promise<void> {
    const { box, lark } = await this.box(key);
    await lark.deleteDraft(box.larkId, draftId).catch((err) => {
      if (!(err instanceof MailError) || err.code !== "not_found") throw err;
    });
    await this.deps.db.delete(mailDrafts).where(and(eq(mailDrafts.address, box.address), eq(mailDrafts.draftId, draftId)));
    await this.audit(box, "delete", "deleted a draft in a shared mailbox");
  }

  /** Bring a message's files across so they can go out with a forwarded email. */
  async copyAttachments(key: string, messageId: string): Promise<{ uploads: UploadView[]; skipped: string[] }> {
    const { box, lark } = await this.box(key);
    const m = await lark.message(box.larkId, messageId);
    const shown = new Set(cleanEmailHtml(decodeBody(m.body_html), { remote: () => null, inline: () => null }).cids);
    const files = (m.attachments ?? []).filter((a) => a.id && !(a.is_inline && a.cid && shown.has(decodeCid(a.cid))));
    return this.copy(box, lark, messageId, files.map((a) => ({ id: a.id!, filename: a.filename })));
  }

  private async copy(box: Mailbox, lark: LarkMail, messageId: string, files: { id: string; filename: string }[]): Promise<{ uploads: UploadView[]; skipped: string[] }> {
    const uploads: UploadView[] = [];
    const skipped: string[] = [];
    let room = MAX_TOTAL_BYTES;
    for (let i = 0; i < files.length; i += 20) {
      const batch = files.slice(i, i + 20);
      const links = await lark.attachmentLinks(box.larkId, messageId, batch.map((f) => f.id)).catch(() => new Map<string, string>());
      for (const f of batch) {
        const filename = safeFilename(f.filename);
        const link = links.get(f.id);
        const content = link ? await this.download(link, room).catch(() => null) : null;
        if (!content || content.length === 0) {
          skipped.push(filename);
          continue;
        }
        room -= content.length;
        const contentType = imageType(content) ?? previewType(filename) ?? "application/octet-stream";
        uploads.push(await storeWhole(this.deps.db, this.deps.files, this.actor.userId, { filename, contentType: contentType.split(";")[0], content }));
      }
    }
    return { uploads, skipped };
  }

  /**
   * Send once. The composer's id is the email's identity all the way through:
   * our row stops a second press, and the Message-ID made from it makes Lark
   * refuse a copy if our first answer was lost on the way back.
   */
  async send(key: string, input: ComposeInput & { sendId: string }): Promise<{ alreadySent: boolean }> {
    const { db, files, config } = this.deps;
    const { box, lark } = await this.box(key);
    const checked = checkCompose(input, true);
    const now = this.now();
    const me = this.actor.userId;

    const fresh = { userId: me, sharedMailboxId: box.shared ? box.key : null, kind: input.kind, recipients: 0, status: "sending" as const, createdAt: now, updatedAt: now };
    const [existing] = await db.select().from(mailSends).where(eq(mailSends.id, input.sendId)).limit(1);
    if (existing) {
      if (existing.userId !== me) throw new MailError("no_access", "That email can't be sent. Please start a new one.");
      if (existing.status === "sent") return { alreadySent: true };
      const [taken] = await db
        .update(mailSends)
        .set({ status: "sending", errorCode: null, updatedAt: now })
        .where(and(eq(mailSends.id, input.sendId), or(inArray(mailSends.status, ["failed", "unknown"]), lt(mailSends.updatedAt, new Date(now.getTime() - 3 * 60_000)))))
        .returning({ id: mailSends.id });
      if (!taken) throw new MailError("rate_limited", "This email is already being sent.");
    } else {
      await this.checkSendLimit(now);
      const [added] = await db.insert(mailSends).values({ id: input.sendId, ...fresh }).onConflictDoNothing().returning({ id: mailSends.id });
      if (!added) throw new MailError("rate_limited", "This email is already being sent.");
    }
    const settle = (set: Partial<typeof mailSends.$inferInsert>) => db.update(mailSends).set({ ...set, updatedAt: this.now() }).where(eq(mailSends.id, input.sendId));

    let threadId: string | null = null;
    let messageId: string | null = null;
    let alreadySent = false;
    try {
      const built = await this.compile(box, lark, input, true, `<${input.sendId}@${config.mailDomain}>`);
      threadId = built.threadId;
      await settle({ recipients: built.recipients });
      const sent = await lark.send(box.larkId, built.raw).catch(async (err) => {
        // No answer: ask again with the same Message-ID. If the first got through, Lark says so.
        if (err instanceof MailError && err.uncertain) return lark.send(box.larkId, built.raw);
        throw err;
      });
      messageId = sent.messageId;
      threadId = threadId ?? sent.threadId;
    } catch (err) {
      const known = err instanceof MailError ? err : null;
      if (known?.code === "duplicate") alreadySent = true;
      else {
        await settle({ status: known?.uncertain ? "unknown" : "failed", errorCode: known ? `${known.code}${known.larkCode ? `:${known.larkCode}` : ""}` : "error" });
        if (known?.uncertain) {
          throw new MailError("unavailable", "Lark didn't confirm this email. Look in Sent, or press Send again: it won't go out twice.", { uncertain: true, larkCode: known.larkCode });
        }
        throw err;
      }
    }

    // It has gone. Nothing after this may make it look as if it hadn't.
    await settle({ status: "sent", messageId }).catch((err) => console.error("[mail] sent email not marked", err));
    const tidy = [
      input.draftId ? lark.deleteDraft(box.larkId, input.draftId).then(() => db.delete(mailDrafts).where(and(eq(mailDrafts.address, box.address), eq(mailDrafts.draftId, input.draftId!)))) : null,
      removeUploads(db, files, me, input.uploads),
      remember(db, box.address, [...checked.to, ...checked.cc, ...checked.bcc].map((p) => ({ ...p, at: now.getTime() }))),
      this.activity(box, input.kind === "new" ? "sent" : input.kind === "forward" ? "forwarded" : "replied", threadId, messageId),
      this.audit(box, "create", `${input.kind === "new" ? "sent an email" : input.kind === "forward" ? "forwarded an email" : "replied"} from a shared mailbox`),
    ];
    for (const r of await Promise.allSettled(tidy)) if (r.status === "rejected") console.error("[mail] after sending", r.reason instanceof MailError ? r.reason.code : r.reason);
    return { alreadySent };
  }

  private async checkSendLimit(now: Date): Promise<void> {
    const since = (ms: number) =>
      this.deps.db
        .select({ n: count() })
        .from(mailSends)
        .where(and(eq(mailSends.userId, this.actor.userId), gte(mailSends.createdAt, new Date(now.getTime() - ms))))
        .then((rows) => rows[0].n);
    const [burst, day] = await Promise.all([since(SEND_LIMITS.burstMs), since(86_400_000)]);
    if (burst >= SEND_LIMITS.burst) throw new MailError("rate_limited", "You've sent a lot of emails in a short time. Please wait a few minutes.");
    if (day >= SEND_LIMITS.day) throw new MailError("rate_limited", "You've reached today's limit for sending from here. The Lark app still works.");
  }
}

// ── Lark's shapes into ours ──────────────────────────────────────────────────

const person = (a: LarkAddress | undefined): Person | null => {
  const address = a?.mail_address?.trim().toLowerCase();
  return address ? { address, name: (a!.name ?? "").trim() } : null;
};
const people = (list: LarkAddress[] | undefined): Person[] => (list ?? []).flatMap((a) => person(a) ?? []);
const refs = (m: LarkMessage) => (Array.isArray(m.references) ? m.references.join(" ") : (m.references ?? ""));

function dateOf(m: LarkMessage): Date | null {
  const ms = Number(m.internal_date);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
}

/** Each folder followed by the ones inside it. Lark lists them in no such order. */
function inTreeOrder(items: LarkFolder[]): LarkFolder[] {
  const known = new Set(items.map((f) => f.id));
  const inside = Map.groupBy(items, (f) => (f.parent_folder_id && known.has(f.parent_folder_id) ? f.parent_folder_id : "0"));
  const out = new Set<LarkFolder>();
  const visit = (id: string) => {
    for (const f of inside.get(id) ?? []) {
      if (out.has(f)) continue;
      out.add(f);
      visit(f.id);
    }
  };
  visit("0");
  // A loop of folders has no top; still show them.
  items.forEach((f) => out.add(f));
  return [...out];
}

export function toSummary(m: LarkMessage): MessageSummary {
  const labels = m.label_ids ?? [];
  const attachments = m.attachments;
  const id = m.message_id ?? "";
  return {
    id,
    threadId: m.thread_id || id,
    subject: m.subject ?? "",
    from: person(m.head_from),
    to: people(m.to),
    // Lark cuts the preview by length, which can leave half a character.
    preview: decodePreview(m.body_preview).replace(/\ufffd+$/, "").replace(/\s+/g, " ").trim(),
    date: dateOf(m)?.toISOString() ?? null,
    unread: labels.includes("UNREAD"),
    starred: labels.includes(STARRED),
    hasAttachments: attachments ? attachments.some((a) => !a.is_inline) : null,
    folder: m.folder_id ?? "",
    state: m.message_state === 3 ? "draft" : m.message_state === 2 ? "sent" : "received",
    draftId: m.message_state === 3 ? (m.draft_id ?? id) : null,
  };
}

export const IMAGE_PATH = "/api/admin/mail/image";
export const proxiedImage = (url: string) => `${IMAGE_PATH}?u=${Buffer.from(url).toString("base64url")}&s=${sign(url, "image")}`;

export function toView(m: LarkMessage, partial: boolean): MessageView {
  const summary = toSummary(m);
  let text = decodeBody(m.body_plain_text);
  let html = decodeBody(m.body_html);
  const tooLong = html.length > BODY_LIMIT;
  if (tooLong) html = "";
  const cleaned = partial
    ? { html: "", remoteImages: 0, cids: [] as string[] }
    : html.trim()
      ? cleanEmailHtml(html, {
          remote: (raw) => {
            const url = safeHref(raw.replace(/^http:/i, "https:"));
            return url ? { hold: proxiedImage(url) } : null;
          },
          inline: () => null,
        })
      : { html: plainTextToHtml(text.slice(0, BODY_LIMIT)), remoteImages: 0, cids: [] as string[] };
  if (!text.trim() && html) text = htmlToText(html);

  const placed = new Set(cleaned.cids);
  const attachments = (m.attachments ?? []).filter((a) => a.id);
  const inline = attachments.filter((a) => a.is_inline && a.cid && placed.has(decodeCid(a.cid)));
  const listed = attachments.filter((a) => !inline.includes(a));
  const risk = m.security_level;
  return {
    ...summary,
    hasAttachments: listed.length > 0,
    cc: people(m.cc),
    bcc: people(m.bcc),
    replyTo: parseRecipients(m.reply_to ?? "").people.filter((p) => isAddress(p.address)),
    document: partial ? "" : emailDocument(cleaned.html),
    text: partial ? "" : text.slice(0, 200_000),
    remoteImages: cleaned.remoteImages,
    inlineImages: inline.map((a) => ({ cid: decodeCid(a.cid!), attachmentId: a.id! })),
    partial,
    attachments: listed.map((a) => {
      const filename = safeFilename(a.filename || "attachment");
      return { id: a.id!, filename, token: seal(filename, `attachment:${summary.id}:${a.id}`), risky: isRisky(filename), preview: previewType(filename) !== null };
    }),
    warning: tooLong
      ? "This email is too long to show with its formatting. The plain text is below; open it in the Lark app to see all of it."
      : risk?.is_risk || risk?.risk_banner_level === "DANGER" || risk?.risk_banner_level === "WARNING"
        ? "Lark thinks this email may be unsafe. Don't open links or attachments unless you're sure who sent it."
        : null,
  };
}

const SIGNATURES: [string, (b: Uint8Array) => boolean][] = [
  ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38],
  ["image/webp", (b) => Buffer.from(b.subarray(0, 4)).toString("latin1") === "RIFF" && Buffer.from(b.subarray(8, 12)).toString("latin1") === "WEBP"],
];
/** What an image really is, from its first bytes. Null for anything else, SVG included. */
export const imageType = (b: Uint8Array): string | null => SIGNATURES.find(([, test]) => test(b))?.[0] ?? null;

// ── Search ───────────────────────────────────────────────────────────────────

export type SearchQuery = {
  /** Every email to, from or copied to this address. Used instead of `text`, `from` and `to`. */
  person?: string;
  text: string;
  from?: string;
  to?: string;
  subject?: string;
  folder?: string;
  hasAttachment?: boolean;
  unread?: boolean;
  after?: string;
  before?: string;
  page?: string;
};

const SEARCH_FOLDERS: Record<string, string> = { INBOX: "inbox", SENT: "sent", DRAFT: "draft", TRASH: "trash", SPAM: "spam", ARCHIVED: "archive", SCHEDULED: "scheduled", [STARRED]: "flagged" };

/** Where each part of a search for one person had got to. Null: that part is finished. */
function readPages(token: string, parts: number): (string | null)[] {
  try {
    const at: unknown = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (Array.isArray(at) && at.length === parts && at.every((t) => t === null || typeof t === "string")) return at as (string | null)[];
  } catch {}
  throw new MailError("invalid", "That search has changed. Please search again.");
}

export function searchBody(q: SearchQuery, now: Date, also: Record<string, string[]> = {}) {
  const filter: Record<string, unknown> = { ...also };
  if (q.from) filter.from = [q.from];
  if (q.to) filter.to = [q.to];
  if (q.subject) filter.subject = q.subject;
  if (q.folder) filter.folder = [SEARCH_FOLDERS[q.folder] ?? q.folder];
  if (q.hasAttachment) filter.has_attachment = true;
  if (q.unread) filter.is_unread = true;
  if (q.after || q.before) {
    // Lark wants both ends, no more than a year apart.
    const year = 365 * 86_400_000;
    const end = q.before ? new Date(`${q.before}T23:59:59Z`) : new Date(Math.min(now.getTime(), new Date(`${q.after}T00:00:00Z`).getTime() + year));
    const start = q.after ? new Date(`${q.after}T00:00:00Z`) : new Date(end.getTime() - year);
    if (start > end) throw new MailError("invalid", "The first date needs to be before the second.");
    if (end.getTime() - start.getTime() > year + 86_400_000) throw new MailError("invalid", "Lark can search up to a year at a time. Choose closer dates.");
    const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");
    filter.create_time = { start_time: iso(start), end_time: iso(end) };
  }
  return { ...(q.text ? { query: q.text.slice(0, 50) } : {}), ...(Object.keys(filter).length > 0 ? { filter } : {}) };
}
