"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { Panes } from "@/lib/admin-panes";
import { applyAction, inboxUnread, sortRows, toRows, type Row, type SortOrder } from "@/lib/mail/list-rules";
import type { MailboxSummary } from "@/lib/mail/mailboxes";
import { formatPerson, forwardSubject, replyRecipients, replySubject } from "@/lib/mail/recipients";
import { STARRED, type DraftView, type FolderView, type ListPage, type MailAction, type MailKind, type MessageSummary, type MessageView, type StatusView, type ThreadView } from "@/lib/mail/types";
import { NavIcon } from "../NavIcon";
import { PaneHandle } from "../PaneHandle";
import { Notice } from "../ui";
import { MailProblem, boxPath, mailApi, needsReconnect, problemText, statusPath } from "./api";
import { Composer, type Compose, type Identity } from "./Composer";
import type { DraftedReply, InboxSummary } from "@/lib/mail/assistant/types";
import { SummaryPane } from "./Assistant";
import { ConfirmDialog } from "./ConfirmDialog";
import { MailIcon } from "./MailIcon";
import { ListSkeleton, ListToolbar, MailRows, SORTS, rowKey } from "./MailList";
import { MailReader, ReaderSkeleton } from "./MailReader";
import { PeopleInput, usePeople } from "./PeopleInput";
import { MailSidebar, customFolders, folderLabel } from "./MailSidebar";
import { announceUnread } from "./useUnreadMail";

const POLL_MS = 45_000;
const MAX_WINDOWS = 3;
const ASK_OVER = 10;

type Search = { text: string; /** Someone chosen from the suggestions; `text` then only shows who. */ person: string; from: string; to: string; subject: string; folder: string; after: string; before: string; hasAttachment: boolean; unread: boolean };
const NO_SEARCH: Search = { text: "", person: "", from: "", to: "", subject: "", folder: "", after: "", before: "", hasAttachment: false, unread: false };
const searchBody = (s: Search, page?: string) => ({
  ...Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== "" && v !== false && !(k === "text" && s.person))),
  ...(page ? { page } : {}),
});

function fetchPage(at: { box: string; folder: string; onlyUnread: boolean; search: Search | null }, page?: string, signal?: AbortSignal): Promise<ListPage> {
  if (at.search) return mailApi(boxPath(at.box, "search"), { method: "POST", body: searchBody(at.search, page), signal });
  const query = new URLSearchParams({ folder: at.folder });
  if (at.onlyUnread) query.set("unread", "1");
  if (page) query.set("page", page);
  return mailApi(boxPath(at.box, `messages?${query}`), { signal });
}

type List = { key: string; messages: MessageSummary[]; nextPage: string | null; notice: string | null; handlers: Record<string, string>; problem: unknown };
type Opened = { key: string; thread: ThreadView | null; problem: unknown };
type Toast = { id: number; text: string; tone?: "danger"; undo?: () => void };

/**
 * The mail pages. Which mailbox, folder and conversation are open lives in the
 * address, so Back works and a refresh keeps your place. Everything shown
 * comes from our own endpoints, which decide again each time what this person
 * may see; the mailbox list here only decides what is offered.
 */
export function MailApp({ mailboxes, identities, initialUnread, panes, assistant }: { /** Whether the email assistant is switched on for this person. */ assistant: boolean; mailboxes: MailboxSummary[]; identities: Identity[]; initialUnread: Record<string, number>; panes: Panes }) {
  const params = useSearchParams();
  const box = mailboxes.find((m) => m.key === params.get("box"))?.key ?? mailboxes[0].key;
  const mailbox = mailboxes.find((m) => m.key === box)!;
  const folder = params.get("folder") || "INBOX";
  const openThread = params.get("thread");
  const openMessage = params.get("message");

  const [foldersWidth, setFoldersWidth] = React.useState(panes.folders);
  const [listWidth, setListWidth] = React.useState(panes.list);
  const people = usePeople();
  const [unread, setUnread] = React.useState(initialUnread);
  const [folders, setFolders] = React.useState<Record<string, FolderView[]>>({});
  const [onlyUnread, setOnlyUnread] = React.useState(false);
  const [sort, setSort] = React.useState<SortOrder>("newest");
  const [search, setSearch] = React.useState<Search | null>(null);
  const [draftSearch, setDraftSearch] = React.useState<Search>(NO_SEARCH);
  const [filters, setFilters] = React.useState(false);
  const [side, setSide] = React.useState(false);
  const [turn, setTurn] = React.useState(0);
  const [list, setList] = React.useState<List | null>(null);
  const [more, setMore] = React.useState(false);
  const [picked, setPicked] = React.useState<{ key: string; rows: Set<string> }>({ key: "", rows: new Set() });
  const [opened, setOpened] = React.useState<Opened | null>(null);
  const [retry, setRetry] = React.useState(0);
  const [windows, setWindows] = React.useState<{ compose: Compose; minimised: boolean }[]>([]);
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const [asking, setAsking] = React.useState<{ text: string; title: string; confirm: string; act: () => void } | null>(null);
  const [lost, setLost] = React.useState(false);
  const [now, setNow] = React.useState(() => new Date());
  const [summary, setSummary] = React.useState<{ open: boolean; busy: boolean; result: InboxSummary | null; at: Date | null; problem: string }>({ open: false, busy: false, result: null, at: null, problem: "" });

  const draftIds = React.useRef(new Map<string, string>());
  const lastPicked = React.useRef<string | null>(null);
  const toastId = React.useRef(0);

  const place = `${box}|${search ? JSON.stringify(search) : `${folder}|${onlyUnread}`}`;
  const loading = list?.key !== place;
  const current = loading ? null : list;
  const messages = React.useMemo(() => current?.messages ?? [], [current]);
  const rows = React.useMemo(() => sortRows(toRows(messages), sort), [messages, sort]);
  const selected = picked.key === place ? picked.rows : NONE;
  const threadKey = openThread && openMessage ? `${box}|${openThread}` : null;
  const reading = opened?.key === threadKey ? opened : null;

  // ── Small helpers ────────────────────────────────────────────────────────

  const go = (next: { box?: string; folder?: string; thread?: string; message?: string }, replace = false) => {
    const q = new URLSearchParams();
    const to = { box, folder, ...next };
    if (to.box !== mailboxes[0].key) q.set("box", to.box);
    if (to.folder !== "INBOX") q.set("folder", to.folder);
    if (next.thread && next.message) {
      q.set("thread", next.thread);
      q.set("message", next.message);
    }
    const url = `/admin/mail${q.size ? `?${q}` : ""}`;
    window.history[replace ? "replaceState" : "pushState"](null, "", url);
  };

  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));
  const say = (text: string, tone?: "danger", undo?: () => void) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone, undo }]);
    window.setTimeout(() => dismiss(id), tone === "danger" ? 9_000 : 6_000);
  };
  const fail = (err: unknown) => {
    if (needsReconnect(err)) setLost(true);
    say(problemText(err), "danger");
  };
  const refresh = () => setTurn((n) => n + 1);
  const shiftBadge = (key: string, by: number) => by !== 0 && setUnread((u) => ({ ...u, [key]: Math.max(0, (u[key] ?? 0) + by) }));

  // ── Loading ──────────────────────────────────────────────────────────────

  React.useEffect(() => {
    const abort = new AbortController();
    fetchPage({ box, folder, onlyUnread, search }, undefined, abort.signal).then(
      (p) => {
        setList({ key: place, ...p, problem: null });
        setNow(new Date());
      },
      (err) => {
        if (abort.signal.aborted) return;
        if (needsReconnect(err)) setLost(true);
        // A refresh that fails leaves the list that was there.
        setList((was) => (was?.key === place && !was.problem ? was : { key: place, messages: [], nextPage: null, notice: null, handlers: {}, problem: err }));
      }
    );
    return () => abort.abort();
  }, [box, folder, onlyUnread, search, place, turn]);

  React.useEffect(() => {
    const abort = new AbortController();
    mailApi<{ folders: FolderView[] }>(boxPath(box, "folders"), { signal: abort.signal }).then(
      (r) => {
        setFolders((f) => ({ ...f, [box]: r.folders }));
        const inbox = r.folders.find((f) => f.id === "INBOX");
        if (inbox) setUnread((u) => ({ ...u, [box]: inbox.unread }));
      },
      () => {}
    );
    return () => abort.abort();
  }, [box, turn]);

  const total = mailboxes.reduce((n, m) => n + (unread[m.key] ?? 0), 0);
  React.useEffect(() => announceUnread(total), [total]);

  // New mail: ask our own records often, and Lark only when something changed.
  const seen = React.useRef<Record<string, string | null>>({});
  const before = React.useRef(unread);
  React.useEffect(() => {
    before.current = unread;
  });
  React.useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      mailApi<StatusView>(statusPath).then((s) => {
        let arrived = false;
        for (const m of s.mailboxes) {
          const known = m.key in seen.current;
          const rose = !s.live && m.unread > (before.current[m.key] ?? 0);
          if (m.key === box && ((known && seen.current[m.key] !== m.lastEventAt) || rose)) arrived = true;
          seen.current[m.key] = m.lastEventAt;
        }
        setUnread((u) => ({ ...u, ...Object.fromEntries(s.mailboxes.map((m) => [m.key, m.unread])) }));
        setNow(new Date());
        if (arrived && folder === "INBOX" && !search) setTurn((n) => n + 1);
      }, () => {});
    };
    check();
    const timer = window.setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [box, folder, search]);

  // The open conversation.
  const markRead = React.useRef<(thread: ThreadView) => void>(() => {});
  React.useEffect(() => {
    if (!threadKey || !openThread || !openMessage) return;
    const abort = new AbortController();
    mailApi<ThreadView>(boxPath(box, `threads/${encodeURIComponent(openThread)}?${new URLSearchParams({ message: openMessage, folder })}`), { signal: abort.signal }).then(
      (thread) => {
        setOpened({ key: threadKey, thread, problem: null });
        markRead.current(thread);
      },
      (err) => {
        if (abort.signal.aborted) return;
        if (needsReconnect(err)) setLost(true);
        setOpened({ key: threadKey, thread: null, problem: err });
      }
    );
    return () => abort.abort();
  }, [threadKey, box, openThread, openMessage, folder, retry]);

  const loadMore = async () => {
    if (!current?.nextPage || more) return;
    setMore(true);
    const key = place;
    try {
      const p = await fetchPage({ box, folder, onlyUnread, search }, current.nextPage);
      setList((l) => (l?.key === key ? { ...l, messages: [...l.messages, ...p.messages], nextPage: p.nextPage, handlers: { ...l.handlers, ...p.handlers } } : l));
    } catch (err) {
      fail(err);
    } finally {
      setMore(false);
    }
  };

  // ── Changing messages ────────────────────────────────────────────────────

  const modify = async (targets: MessageSummary[], action: MailAction, options: { folder?: string; quiet?: boolean } = {}) => {
    if (targets.length === 0) return;
    const ids = new Set(targets.map((m) => m.id));
    const leavesInbox = action === "archive" || action === "spam" || action === "trash" || action === "move";
    const count = action === "unread" ? inboxUnread(targets, ids, false) : action === "read" || leavesInbox ? inboxUnread(targets, ids) : 0;
    const by = action === "unread" ? count : -count;
    const key = place;
    // In search results a moved message is still a result; only its folder has changed.
    const inResults = search !== null && (leavesInbox || action === "inbox") && action !== "trash";
    if (!inResults) setList((l) => (l?.key === key ? { ...l, messages: applyAction(l.messages, ids, action, folder) } : l));
    setOpened((o) => (o?.thread && !leavesInbox && action !== "inbox" ? { ...o, thread: { ...o.thread, messages: applyAction(o.thread.messages, ids, action, "") as MessageView[] } } : o));
    shiftBadge(box, by);
    try {
      for (let i = 0; i < targets.length; i += 100) {
        const part = targets.slice(i, i + 100);
        await mailApi(boxPath(box, "messages"), {
          method: "POST",
          body: { ids: part.map((m) => m.id), threadIds: [...new Set(part.map((m) => m.threadId))], action, ...(options.folder ? { folder: options.folder } : {}), inboxUnread: i === 0 ? Math.min(count, 100) : 0 },
        });
      }
    } catch (err) {
      fail(err);
      shiftBadge(box, -by);
      refresh();
      return;
    }
    if (options.quiet) return;
    const n = new Set(targets.map((m) => m.threadId)).size;
    const what = n === 1 ? "Email" : `${n} emails`;
    const done: Partial<Record<MailAction, string>> = {
      archive: `${what} archived.`,
      trash: `${what} moved to Trash.`,
      spam: `${what} moved to Spam.`,
      inbox: `${what} moved to the inbox.`,
      move: `${what} moved to ${folderLabel(options.folder ?? "", folders[box])}.`,
    };
    const text = done[action];
    if (!text) return;
    const back = search || action === "inbox" || [STARRED, "SENT", "DRAFT", "ARCHIVED", "TRASH", "SPAM"].includes(folder) ? null : folder;
    say(
      text,
      undefined,
      back
        ? () => {
            const undo = back === "INBOX" ? { action: "inbox" as const } : { action: "move" as const, folder: back };
            mailApi(boxPath(box, "messages"), { method: "POST", body: { ids: [...ids].slice(0, 100), threadIds: [], ...undo, inboxUnread: 0 } }).then(refresh, fail);
          }
        : undefined
    );
  };

  React.useEffect(() => {
    markRead.current = (thread) => void modify(thread.messages.filter((m) => m.unread), "read", { quiet: true });
  });

  const deleteDrafts = async (drafts: MessageSummary[]) => {
    const key = place;
    let gone = 0;
    for (const d of drafts) {
      if (!d.draftId) continue;
      try {
        await mailApi(boxPath(box, `drafts/${encodeURIComponent(d.draftId)}`), { method: "DELETE" });
        gone++;
        setList((l) => (l?.key === key ? { ...l, messages: l.messages.filter((m) => m.id !== d.id) } : l));
      } catch (err) {
        fail(err);
        break;
      }
    }
    if (gone > 0) say(gone === 1 ? "Draft deleted." : `${gone} drafts deleted.`);
  };

  const bulk = (action: MailAction, to?: string) => {
    const chosen = rows.filter((r) => selected.has(rowKey(r)));
    const targets = chosen.flatMap((r) => (action === "star" || action === "unread" ? [r.latest] : r.messages));
    const clear = () => setPicked({ key: place, rows: new Set() });
    const drafts = targets.filter((m) => m.state === "draft");
    const rest = targets.filter((m) => m.state !== "draft");
    if (action === "trash" && drafts.length > 0) {
      setAsking({
        title: drafts.length === 1 ? "Delete this draft?" : `Delete ${drafts.length} drafts?`,
        text: rest.length > 0 ? "Drafts can't be brought back. The other emails go to Trash." : "Drafts can't be brought back.",
        confirm: "Delete",
        act: () => {
          clear();
          void deleteDrafts(drafts);
          void modify(rest, "trash");
        },
      });
      return;
    }
    const act = () => {
      clear();
      void modify(rest, action, { folder: to });
      if (openThread && action !== "read" && action !== "star" && chosen.some((r) => r.threadId === openThread)) go({}, true);
    };
    if ((action === "trash" || action === "spam") && chosen.length > ASK_OVER) {
      setAsking({ title: `Move ${chosen.length} conversations to ${action === "trash" ? "Trash" : "Spam"}?`, text: mailbox.shared ? "Everyone who uses this mailbox will stop seeing them in the inbox." : "You can find them there afterwards.", confirm: "Move them", act });
      return;
    }
    act();
  };

  const readerAction = (action: MailAction, to?: string) => {
    const all = reading?.thread?.messages ?? [];
    const last = all[all.length - 1];
    if (!last) return;
    if (action === "star") return void modify([last], "star");
    if (action === "unstar") return void modify(all.filter((m) => m.starred), "unstar");
    if (action === "unread") {
      void modify([[...all].reverse().find((m) => m.state === "received") ?? last], "unread", { quiet: true });
      go({});
      return;
    }
    // Only the part of the conversation in this folder moves; what you sent stays in Sent.
    const here = all.filter((m) => m.folder === folder);
    const target = here.length > 0 && !search ? here : all.filter((m) => m.id === openMessage || m.state === "received");
    void modify(target.length > 0 ? target : [last], action, { folder: to });
    go({});
  };

  const toggleStar = (row: Row) => void modify(row.starred ? row.messages.filter((m) => m.starred) : [row.latest], row.starred ? "unstar" : "star");

  const pick = (row: Row, on: boolean, range: boolean) => {
    const keys = rows.map(rowKey);
    const next = new Set(selected);
    const from = range && lastPicked.current ? keys.indexOf(lastPicked.current) : -1;
    const at = keys.indexOf(rowKey(row));
    const span = from >= 0 ? keys.slice(Math.min(from, at), Math.max(from, at) + 1) : [rowKey(row)];
    span.forEach((k) => (on ? next.add(k) : next.delete(k)));
    lastPicked.current = rowKey(row);
    setPicked({ key: place, rows: next });
  };

  // ── Writing ──────────────────────────────────────────────────────────────

  const openWindow = (compose: Compose) => {
    if (windows.length >= MAX_WINDOWS) {
      say("Finish or close one of your open emails first.", "danger");
      return;
    }
    setWindows((w) => [...w.map((x) => ({ ...x, minimised: true })), { compose, minimised: false }]);
  };
  const blank = (over: Partial<Compose>): Compose => ({
    id: crypto.randomUUID(), box, kind: "new", sourceMessageId: null, includeOriginal: false, to: "", cc: "", bcc: "", subject: "", html: "", uploads: [], draftId: null, notice: null, copyFrom: null, addSignature: true, ...over,
  });
  const answer = (kind: Exclude<MailKind, "new">, m: MessageView, drafted?: DraftedReply) => {
    const people = kind === "forward" ? { to: [], cc: [] } : replyRecipients(m, [mailbox.address], kind === "reply_all");
    const list = (p: typeof people.to) => p.map(formatPerson).join(", ");
    openWindow(blank({ kind, sourceMessageId: m.id, includeOriginal: true, to: list(people.to), cc: list(people.cc), subject: kind === "forward" ? forwardSubject(m.subject) : replySubject(m.subject), copyFrom: kind === "forward" && m.attachments.length > 0 ? m.id : null, ...drafted }));
  };
  const openDraft = async (m: MessageSummary) => {
    if (!m.draftId) return;
    const already = windows.find((w) => (draftIds.current.get(w.compose.id) ?? w.compose.draftId) === m.draftId);
    if (already) {
      setWindows((w) => w.map((x) => ({ ...x, minimised: x !== already })));
      return;
    }
    try {
      const { draft } = await mailApi<{ draft: DraftView }>(boxPath(box, `drafts/${encodeURIComponent(m.draftId)}`));
      openWindow(blank({ ...draft, addSignature: false }));
    } catch (err) {
      fail(err);
    }
  };
  const closeWindow = (id: string) => {
    draftIds.current.delete(id);
    setWindows((w) => w.filter((x) => x.compose.id !== id));
  };
  const draftChanged = (id: string, where: string, draftId: string | null) => {
    if (draftId) draftIds.current.set(id, draftId);
    if (where === box && folder === "DRAFT" && !search) refresh();
  };
  const sent = (where: string, compose: Compose, alreadySent: boolean) => {
    closeWindow(compose.id);
    people.load(true);
    say(alreadySent ? "This email had already been sent." : "Email sent.");
    if (where !== box) return;
    if (folder === "SENT" || folder === "DRAFT") refresh();
    if (compose.sourceMessageId && reading?.thread?.messages.some((m) => m.id === compose.sourceMessageId)) setRetry((n) => n + 1);
  };

  // ── The assistant ────────────────────────────────────────────────────────

  const mayAssist = assistant && box === "personal";
  const showSummary = mayAssist && summary.open;
  const summarise = async () => {
    setSummary((s) => ({ ...s, open: true, busy: true, problem: "" }));
    if (openThread) go({}, true);
    try {
      const result = await mailApi<InboxSummary>(boxPath(box, "assistant/summary"), { method: "POST" });
      setSummary((s) => ({ ...s, busy: false, result, at: new Date() }));
    } catch (err) {
      if (needsReconnect(err)) setLost(true);
      setSummary((s) => ({ ...s, busy: false, problem: problemText(err) }));
    }
  };

  const openRow = (row: Row) => {
    if (row.latest.state === "draft") void openDraft(row.latest);
    else go({ thread: row.threadId, message: row.latest.id });
  };
  const openFolder = (nextBox: string, nextFolder: string) => {
    setSearch(null);
    setDraftSearch(NO_SEARCH);
    setFilters(false);
    setSide(false);
    if (nextBox === box && nextFolder === folder && !openThread) refresh();
    else go({ box: nextBox, folder: nextFolder });
  };
  const runSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const asked = Object.values(draftSearch).some((v) => v !== "" && v !== false && !(typeof v === "string" && !v.trim()));
    setFilters(false);
    if (openThread) go({}, true);
    setSearch(asked ? { ...draftSearch } : null);
  };
  const searchFor = (person: string) => {
    const next = { ...NO_SEARCH, text: person, person };
    setDraftSearch(next);
    setFilters(false);
    if (openThread) go({}, true);
    setSearch(next);
  };
  const clearSearch = () => {
    setSearch(null);
    setDraftSearch(NO_SEARCH);
  };

  const title = search ? "Results" : folderLabel(folder, folders[box]);
  const allPicked = rows.length > 0 && rows.every((r) => selected.has(rowKey(r)));
  const subject = reading?.thread?.messages[0]?.subject ?? "";
  const set = <K extends keyof Search>(k: K, v: Search[K]) => setDraftSearch((s) => ({ ...s, [k]: v }));

  return (
    <div className="mail" data-view={threadKey || showSummary ? "reader" : "list"} data-side={side} style={{ "--pane-folders": `${foldersWidth}px`, "--pane-list": `${listWidth}px` } as React.CSSProperties}>
      <button type="button" className="mail-side-scrim no-print" aria-hidden="true" tabIndex={-1} onClick={() => setSide(false)} />
      <div className="mail-side-wrap no-print" id="mail-folders" onKeyDown={(e) => e.key === "Escape" && setSide(false)}>
        <div className="mail-side-scroll">
        <MailSidebar
          mailboxes={mailboxes}
          unread={unread}
          box={box}
          folder={search ? null : folder}
          folders={folders[box]}
          onOpen={openFolder}
          onCompose={() => {
            setSide(false);
            openWindow(blank({}));
          }}
        />
        </div>
        <PaneHandle name="folders" label="Folders width" width={foldersWidth} onWidth={setFoldersWidth} />
      </div>

      <section className="mail-list no-print" aria-label={title}>
        <form className="mail-search" role="search" onSubmit={runSearch}>
          <button type="button" className="mail-icon-btn mail-side-btn" aria-label="Folders" aria-expanded={side} aria-controls="mail-folders" onClick={() => setSide(!side)}>
            <NavIcon name="menu" size={19} />
          </button>
          <span className="mail-search-box">
            <NavIcon name="search" size={16} />
            <PeopleInput people={people} onChoose={(p) => searchFor(p.address)} type="search" value={draftSearch.text} maxLength={200} placeholder={mailbox.shared ? `Search ${mailbox.address.split("@")[0]}@` : "Search mail"} aria-label="Search mail" onChange={(v) => setDraftSearch((s) => ({ ...s, text: v, person: "" }))} />
            <button type="button" className="mail-icon-btn" aria-label="Search options" title="Search options" aria-expanded={filters} onClick={() => setFilters(!filters)}>
              <MailIcon name="filter" size={16} />
            </button>
          </span>
          {filters && (
            <div className="mail-filters">
              {(["from", "to", "subject"] as const).map((k) => (
                <label key={k}>
                  {k[0].toUpperCase() + k.slice(1)}
                  {k === "subject" ? (
                    <input type="text" value={draftSearch[k]} maxLength={200} autoComplete="off" onChange={(e) => set(k, e.target.value)} />
                  ) : (
                    <PeopleInput people={people} type="text" value={draftSearch[k]} maxLength={200} onChange={(v) => set(k, v)} />
                  )}
                </label>
              ))}
              <label>
                Folder
                <select value={draftSearch.folder} onChange={(e) => set("folder", e.target.value)}>
                  <option value="">Everywhere</option>
                  {["INBOX", "SENT", "ARCHIVED", "SPAM", "TRASH"].map((f) => (
                    <option key={f} value={f}>
                      {folderLabel(f, undefined)}
                    </option>
                  ))}
                  {customFolders(folders[box]).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                From date
                <input type="date" value={draftSearch.after} onChange={(e) => set("after", e.target.value)} />
              </label>
              <label>
                To date
                <input type="date" value={draftSearch.before} onChange={(e) => set("before", e.target.value)} />
              </label>
              <label className="mail-check">
                <input type="checkbox" checked={draftSearch.hasAttachment} onChange={(e) => set("hasAttachment", e.target.checked)} /> Has an attachment
              </label>
              <label className="mail-check">
                <input type="checkbox" checked={draftSearch.unread} onChange={(e) => set("unread", e.target.checked)} /> Unread only
              </label>
              <div className="mail-filters-foot">
                <button type="button" className="mail-btn" onClick={() => setDraftSearch(NO_SEARCH)}>
                  Clear
                </button>
                <button className="mail-btn" data-kind="main">
                  Search
                </button>
              </div>
            </div>
          )}
        </form>

        <div className="mail-list-head">
          <input type="checkbox" aria-label="Select all shown" checked={allPicked} disabled={rows.length === 0} onChange={() => setPicked({ key: place, rows: allPicked ? new Set() : new Set(rows.map(rowKey)) })} />
          {selected.size > 0 ? (
            <>
              <span className="mail-picked" role="status">
                {selected.size} selected
              </span>
              <ListToolbar folder={search ? null : folder} folders={folders[box]} disabled={false} onAction={bulk} />
            </>
          ) : (
            <>
              <h1>{title}</h1>
              {search ? (
                <button type="button" className="mail-text-btn" onClick={clearSearch}>
                  Clear search
                </button>
              ) : (
                folder !== "DRAFT" &&
                folder !== "SENT" && (
                  <button type="button" className="mail-chip" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(!onlyUnread)}>
                    Unread
                  </button>
                )
              )}
              <select className="mail-sort" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as SortOrder)}>
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button type="button" className="mail-icon-btn" aria-label="Check for new email" title="Check for new email" onClick={refresh}>
                <MailIcon name="refresh" size={17} />
              </button>
            </>
          )}
        </div>

        <div className="mail-list-scroll">
          {mayAssist && folder === "INBOX" && !search && (
            <div className="mail-list-assist">
              <button type="button" className="mail-text-btn" onClick={() => (summary.result && !summary.open ? setSummary((s) => ({ ...s, open: true })) : void summarise())} disabled={summary.busy}>
                {summary.busy ? "Reading your newest emails…" : "Sum up my inbox"}
              </button>
            </div>
          )}
          {lost && (
            <div className="mail-list-notice">
              <Notice tone="warn">
                Your Lark sign-in has ended. <Link href="/admin/mail/settings">Reconnect in Mail settings</Link>
              </Notice>
            </div>
          )}
          {current?.notice && <p className="mail-list-note">{current.notice}</p>}
          {sort !== "newest" && current?.nextPage && <p className="mail-list-note">Sorting the emails loaded so far.</p>}
          {loading ? (
            <ListSkeleton />
          ) : current?.problem ? (
            !lost && (
              <div className="mail-empty" role="alert">
                <strong>{current.problem instanceof MailProblem && current.problem.code === "no_access" ? "You can't open this mailbox" : "Your email couldn't be loaded"}</strong>
                <p>{problemText(current.problem)}</p>
                <button type="button" className="mail-btn" onClick={refresh}>
                  Try again
                </button>
              </div>
            )
          ) : rows.length === 0 && !current?.nextPage ? (
            <div className="mail-empty">
              <strong>{search ? "Nothing found" : onlyUnread ? "No unread email" : folder === "INBOX" ? "Your inbox is empty" : `Nothing in ${title}`}</strong>
              <p>{search ? "Try fewer words, or check the search options." : folder === STARRED ? "Star an email to keep it here." : folder === "DRAFT" ? "Emails you start and don't send are kept here." : onlyUnread ? "You're up to date." : "New email will show here."}</p>
            </div>
          ) : (
            <>
              <MailRows rows={rows} open={openThread} selected={selected} handlers={current?.handlers ?? {}} now={now} onOpen={openRow} onSelect={pick} onStar={toggleStar} />
              {current?.nextPage && (
                <div className="mail-more">
                  <button type="button" className="mail-btn" onClick={() => void loadMore()} disabled={more}>
                    {more ? "Loading…" : "Load older email"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        <PaneHandle name="list" label="Email list width" width={listWidth} onWidth={setListWidth} />
      </section>

      <section className="mail-pane" aria-label="Email">
        {!threadKey && showSummary ? (
          <SummaryPane
            summary={summary.result}
            at={summary.at}
            busy={summary.busy}
            problem={summary.problem}
            now={now}
            onOpen={(i) => go({ thread: i.threadId, message: i.messageId })}
            onAgain={() => void summarise()}
            onClose={() => setSummary((s) => ({ ...s, open: false }))}
          />
        ) : !threadKey ? (
          <div className="mail-empty mail-pane-empty">
            <NavIcon name="mail" size={30} />
            <p>Choose an email to read it here.</p>
          </div>
        ) : reading?.thread?.messages.length ? (
          <MailReader
            key={threadKey}
            box={box}
            shared={mailbox.shared}
            thread={reading.thread}
            openId={openMessage ?? ""}
            subject={subject}
            folder={search ? null : folder}
            folders={folders[box]}
            starred={reading.thread.messages.some((m) => m.starred)}
            now={now}
            onBack={() => go({})}
            onAction={readerAction}
            onCompose={answer}
            assistant={mayAssist}
            onThread={(thread) => {
              setOpened({ key: threadKey, thread, problem: null });
              const who = thread.handling?.claimedBy;
              setList((l) => {
                if (!l || !openThread) return l;
                const handlers = { ...l.handlers };
                if (who) handlers[openThread] = who;
                else delete handlers[openThread];
                return { ...l, handlers };
              });
            }}
            onMessage={say}
          />
        ) : reading ? (
          <div className="mail-empty" role="alert">
            <strong>This email couldn&rsquo;t be opened</strong>
            <p>{reading.problem ? problemText(reading.problem) : "It may have been deleted."}</p>
            <div className="mail-empty-actions">
              <button type="button" className="mail-btn" onClick={() => go({})}>
                Back to the list
              </button>
              <button
                type="button"
                className="mail-btn"
                data-kind="main"
                onClick={() => {
                  setOpened(null);
                  setRetry((n) => n + 1);
                }}
              >
                Try again
              </button>
            </div>
          </div>
        ) : (
          <ReaderSkeleton />
        )}
      </section>

      <div className="mail-windows no-print">
        {windows.map(({ compose, minimised }) => (
          <Composer
            key={compose.id}
            compose={compose}
            identities={identities}
            people={people}
            minimised={minimised}
            onMinimise={(m) => setWindows((w) => w.map((x) => (x.compose.id === compose.id ? { ...x, minimised: m } : x)))}
            onClose={() => closeWindow(compose.id)}
            onSent={sent}
            onDraftChanged={(where, draftId) => draftChanged(compose.id, where, draftId)}
            onMessage={say}
          />
        ))}
      </div>

      <div className="mail-toasts no-print" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="mail-toast" data-tone={t.tone}>
            <span>{t.text}</span>
            {t.undo && (
              <button
                type="button"
                onClick={() => {
                  t.undo?.();
                  dismiss(t.id);
                }}
              >
                Undo
              </button>
            )}
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
              <NavIcon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>

      {asking && (
        <ConfirmDialog
          title={asking.title}
          confirm={asking.confirm}
          danger
          onConfirm={() => {
            asking.act();
            setAsking(null);
          }}
          onClose={() => setAsking(null)}
        >
          {asking.text}
        </ConfirmDialog>
      )}
    </div>
  );
}

const NONE: Set<string> = new Set();
