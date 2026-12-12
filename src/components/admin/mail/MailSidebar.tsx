"use client";

import * as React from "react";
import Link from "next/link";
import type { MailboxSummary } from "@/lib/mail/mailboxes";
import { STARRED, type FolderView } from "@/lib/mail/types";
import { NavIcon } from "../NavIcon";
import { MailIcon, type MailIconName } from "./MailIcon";

export const MAIN_FOLDERS: { id: string; label: string; icon: MailIconName | "inbox" }[] = [
  { id: "INBOX", label: "Inbox", icon: "inbox" },
  { id: STARRED, label: "Starred", icon: "star" },
  { id: "SENT", label: "Sent", icon: "send" },
  { id: "DRAFT", label: "Drafts", icon: "draft" },
  { id: "ARCHIVED", label: "Archive", icon: "archive" },
  { id: "SPAM", label: "Spam", icon: "spam" },
  { id: "TRASH", label: "Trash", icon: "trash" },
];
const KNOWN = new Set(MAIN_FOLDERS.map((f) => f.id).concat("SCHEDULED", "IMPORTANT", "OTHER"));

export const customFolders = (folders: FolderView[] | undefined) => (folders ?? []).filter((f) => !f.system && !KNOWN.has(f.id));
export const folderLabel = (id: string, folders: FolderView[] | undefined) => MAIN_FOLDERS.find((f) => f.id === id)?.label ?? folders?.find((f) => f.id === id)?.name ?? "Folder";

export function MailSidebar({
  mailboxes,
  unread,
  box,
  folder,
  folders,
  onOpen,
  onCompose,
}: {
  mailboxes: MailboxSummary[];
  unread: Record<string, number>;
  box: string;
  /** Null while showing search results. */
  folder: string | null;
  folders: FolderView[] | undefined;
  onOpen: (box: string, folder: string) => void;
  onCompose: () => void;
}) {
  const custom = customFolders(folders);
  const entry = (id: string, label: string, icon: React.ReactNode, n: number, depth = 0) => (
    <li key={id}>
      <button type="button" className="mail-folder" aria-current={folder === id ? "page" : undefined} onClick={() => onOpen(box, id)} style={depth > 0 ? { paddingLeft: 12 + depth * 14 } : undefined}>
        {icon}
        <span>{label}</span>
        {n > 0 && (
          <b>
            {n > 999 ? "999+" : n}
            <span className="visually-hidden"> unread</span>
          </b>
        )}
      </button>
    </li>
  );
  return (
    <nav className="mail-side" aria-label="Mail folders">
      <button type="button" className="mail-btn mail-compose-btn" data-kind="main" onClick={onCompose}>
        <NavIcon name="pen" size={17} />
        Compose
      </button>
      {mailboxes.length > 1 && (
        <div className="mail-boxes" role="group" aria-label="Mailbox">
          {mailboxes.map((m) => (
            <button key={m.key} type="button" className="mail-box" aria-pressed={m.key === box} onClick={() => onOpen(m.key, "INBOX")} title={m.address}>
              <NavIcon name={m.shared ? "users" : "mail"} size={17} />
              <span>
                <strong>{m.shared ? m.address.split("@")[0] + "@" : "My mailbox"}</strong>
                <small>{m.shared ? "Shared mailbox" : m.address}</small>
              </span>
              {unread[m.key] > 0 && (
                <b>
                  {unread[m.key] > 999 ? "999+" : unread[m.key]}
                  <span className="visually-hidden"> unread</span>
                </b>
              )}
            </button>
          ))}
        </div>
      )}
      <ul>
        {MAIN_FOLDERS.map((f) => entry(f.id, f.label, f.icon === "inbox" ? <NavIcon name="inbox" size={17} /> : <MailIcon name={f.icon} size={17} />, f.id === "INBOX" ? (unread[box] ?? 0) : f.id === "SPAM" ? (folders?.find((x) => x.id === "SPAM")?.unread ?? 0) : 0))}
      </ul>
      {custom.length > 0 && (
        <>
          <p className="mail-side-heading">Folders</p>
          <ul>{custom.map((f) => entry(f.id, f.name, <MailIcon name="folder" size={17} />, f.unread, f.depth))}</ul>
        </>
      )}
      <Link href="/admin/mail/settings" className="mail-folder mail-side-settings">
        <MailIcon name="settings" size={17} />
        <span>Mail settings</span>
      </Link>
    </nav>
  );
}
