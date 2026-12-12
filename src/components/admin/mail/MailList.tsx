"use client";

import * as React from "react";
import { initials, longDate, shortDate, type Row, type SortOrder } from "@/lib/mail/list-rules";
import type { FolderView, MailAction } from "@/lib/mail/types";
import { MailIcon, type MailIconName } from "./MailIcon";
import { customFolders } from "./MailSidebar";

export const rowKey = (r: Row) => (r.latest.state === "draft" ? `draft:${r.latest.id}` : r.threadId);

/** Who the row is about: the other person, whichever way the email went. */
function rowName(r: Row): string {
  const m = r.latest;
  if (m.state === "received") return m.from?.name || m.from?.address || "Unknown sender";
  const to = m.to.map((p) => p.name || p.address).join(", ");
  return m.state === "draft" ? (to ? `To: ${to}` : "No recipient yet") : `To: ${to || "unknown"}`;
}

export function ListToolbar({
  folder,
  folders,
  disabled,
  onAction,
}: {
  folder: string | null;
  folders: FolderView[] | undefined;
  disabled: boolean;
  onAction: (action: MailAction, folder?: string) => void;
}) {
  const tool = (action: MailAction, icon: MailIconName, label: string) => (
    <button type="button" className="mail-icon-btn" aria-label={label} title={label} disabled={disabled} onClick={() => onAction(action)}>
      <MailIcon name={icon} size={17} />
    </button>
  );
  const drafts = folder === "DRAFT";
  return (
    <div className="mail-bulk" role="group" aria-label="Selected emails">
      {!drafts && folder !== "ARCHIVED" && folder !== "SENT" && tool("archive", "archive", "Archive")}
      {tool("trash", "trash", drafts ? "Delete drafts" : "Move to Trash")}
      {!drafts && (
        <>
          {tool("read", "check", "Mark as read")}
          {tool("unread", "unread", "Mark as unread")}
          {tool("star", "star", "Star")}
          <MoveMenu folder={folder} folders={folders} disabled={disabled} onAction={onAction} />
        </>
      )}
    </div>
  );
}

/** A plain select, so it works the same with a keyboard, a phone and a screen reader. */
export function MoveMenu({ folder, folders, disabled, onAction }: { folder: string | null; folders: FolderView[] | undefined; disabled?: boolean; onAction: (action: MailAction, folder?: string) => void }) {
  return (
    <span className="mail-move" title="Move to">
      <MailIcon name="folder" size={17} />
      <select
        aria-label="Move to a folder"
        value=""
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "inbox" || v === "archive" || v === "spam") onAction(v);
          else if (v) onAction("move", v);
        }}
      >
        <option value="">Move to…</option>
        {folder !== "INBOX" && <option value="inbox">{folder === "SPAM" ? "Inbox (not spam)" : "Inbox"}</option>}
        {folder !== "ARCHIVED" && <option value="archive">Archive</option>}
        {folder !== "SPAM" && <option value="spam">Spam</option>}
        {customFolders(folders)
          .filter((f) => f.id !== folder)
          .map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
      </select>
    </span>
  );
}

export function ListSkeleton() {
  return (
    <div className="mail-skeleton" role="status" aria-label="Loading emails">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i}>
          <i />
          <span>
            <i style={{ width: `${42 + ((i * 17) % 30)}%` }} />
            <i style={{ width: `${70 + ((i * 11) % 25)}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function MailRows({
  rows,
  open,
  selected,
  handlers,
  now,
  onOpen,
  onSelect,
  onStar,
}: {
  rows: Row[];
  open: string | null;
  selected: Set<string>;
  handlers: Record<string, string>;
  now: Date;
  onOpen: (row: Row) => void;
  onSelect: (row: Row, on: boolean, range: boolean) => void;
  onStar: (row: Row) => void;
}) {
  return (
    <ul className="mail-rows">
      {rows.map((r) => {
        const key = rowKey(r);
        const m = r.latest;
        const name = rowName(r);
        return (
          <li key={key} className="mail-row" data-unread={r.unread} data-open={key === open} data-selected={selected.has(key)}>
            <label className="mail-row-pick">
              <span className="mail-avatar" aria-hidden="true">
                {initials(name.replace(/^To: /, ""))}
              </span>
              <input type="checkbox" checked={selected.has(key)} aria-label={`Select: ${m.subject || "no subject"}, ${name}`} onChange={() => {}} onClick={(e) => onSelect(r, !selected.has(key), e.shiftKey)} />
            </label>
            <button type="button" className="mail-row-main" onClick={() => onOpen(r)} aria-current={key === open ? "true" : undefined}>
              <span className="mail-row-top">
                <span className="mail-row-name">
                  {r.unread && <span className="visually-hidden">Unread. </span>}
                  {name}
                  {r.messages.length > 1 && <small>{r.messages.length}</small>}
                </span>
                {r.hasAttachments && (
                  <span className="mail-row-clip" title="Has attachments">
                    <MailIcon name="clip" size={13} />
                    <span className="visually-hidden">Has attachments</span>
                  </span>
                )}
                <time dateTime={m.date ?? undefined} title={longDate(m.date)}>
                  {shortDate(m.date, now)}
                </time>
              </span>
              <span className="mail-row-subject">{m.subject || "(no subject)"}</span>
              <span className="mail-row-preview">{m.preview}</span>
              {handlers[r.threadId] && <span className="mail-row-handler">{handlers[r.threadId]} is on this</span>}
            </button>
            {m.state !== "draft" && (
              <button type="button" className="mail-icon-btn mail-row-star" aria-pressed={r.starred} aria-label={r.starred ? "Remove star" : "Star"} title={r.starred ? "Remove star" : "Star"} onClick={() => onStar(r)}>
                <MailIcon name="star" size={16} filled={r.starred} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export const SORTS: { value: SortOrder; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "sender", label: "By sender" },
  { value: "subject", label: "By subject" },
];
