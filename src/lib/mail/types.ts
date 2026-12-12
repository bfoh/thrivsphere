import type { Person } from "./recipients";

/** What the mail pages and their API say to each other. No tokens and no addresses of other people's mailboxes. */

export type MailKind = "new" | "reply" | "reply_all" | "forward";

export type MessageSummary = {
  id: string;
  threadId: string;
  subject: string;
  from: Person | null;
  to: Person[];
  preview: string;
  /** ISO time. */
  date: string | null;
  unread: boolean;
  starred: boolean;
  /** Null when Lark's short form didn't say. */
  hasAttachments: boolean | null;
  folder: string;
  state: "received" | "sent" | "draft";
  draftId: string | null;
};

export type AttachmentView = {
  id: string;
  filename: string;
  /** The file name, sealed by the server, so it needn't travel in the address. */
  token: string;
  risky: boolean;
  preview: boolean;
};

export type MessageView = MessageSummary & {
  cc: Person[];
  bcc: Person[];
  replyTo: Person[];
  /** A complete, cleaned page for the reading frame. */
  document: string;
  text: string;
  remoteImages: number;
  /** Pictures sent inside the email: which attachment fills which place. */
  inlineImages: { cid: string; attachmentId: string }[];
  /** True when the conversation was too long to send whole; open this one on its own. */
  partial: boolean;
  attachments: AttachmentView[];
  warning: string | null;
};

export type ThreadView = { messages: MessageView[]; handling: Handling | null };

/** Who has dealt with a shared enquiry. */
export type Handling = {
  claimedBy: string | null;
  claimedByMe: boolean;
  events: { who: string; action: string; at: string }[];
};

export type ListPage = { messages: MessageSummary[]; nextPage: string | null; notice: string | null; handlers: Record<string, string> };

export type FolderView = { id: string; name: string; unread: number; system: boolean; depth: number };

export type MailboxStatus = { key: string; unread: number; lastEventAt: string | null };
export type StatusView = { mailboxes: MailboxStatus[]; live: boolean };

export type DraftView = {
  draftId: string;
  kind: MailKind;
  sourceMessageId: string | null;
  includeOriginal: boolean;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  html: string;
  uploads: UploadView[];
  notice: string | null;
};

export type UploadView = { id: string; filename: string; bytes: number };

export const MAIL_ACTIONS = ["read", "unread", "star", "unstar", "archive", "inbox", "spam", "trash", "move"] as const;
export type MailAction = (typeof MAIL_ACTIONS)[number];

/** The folders every Lark mailbox has, by Lark's own ids. */
export const SYSTEM_FOLDERS = ["INBOX", "SENT", "DRAFT", "ARCHIVED", "SPAM", "TRASH", "SCHEDULED"] as const;
/** "Starred" is a label in Lark, not a folder. */
export const STARRED = "FLAGGED";
