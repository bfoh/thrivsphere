import { boolean, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./identity";

/**
 * Staff email, read and sent through Lark Mail. See docs/lark-mail.md.
 *
 * Lark holds the mail. Nothing here stores a subject, an address someone
 * wrote to in the clear, or a word of a message: only who is connected, who may
 * open which shared mailbox, counts, who did what, and an encrypted list of
 * addresses to suggest.
 */

export const mailConnectionStatus = pgEnum("mail_connection_status", ["active", "needs_reconnect"]);

/**
 * One staff member's own Lark account. The only way into a mailbox is through
 * the signed-in person's row here, so there is no id to change in a request.
 */
export const mailConnections = pgTable(
  "mail_connections",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The mailbox Lark says this sign-in belongs to, lower case. */
    address: text("address").notNull(),
    displayName: text("display_name"),
    /** Encrypted with MAIL_ENCRYPTION_KEY and tied to this user's id. */
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token").notNull(),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
    scopes: text("scopes").notNull().default(""),
    status: mailConnectionStatus("status").notNull().default("active"),
    statusReason: text("status_reason"),
    /**
     * A refresh token works once. Whoever holds the lease renews; everyone
     * else waits for the version to change.
     */
    tokenVersion: integer("token_version").notNull().default(1),
    leaseId: uuid("lease_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("mail_connections_address_idx").on(t.address)]
);

/** A Lark public mailbox the team shares, such as info@. */
export const mailSharedMailboxes = pgTable(
  "mail_shared_mailboxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    address: text("address").notNull(),
    name: text("name").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("mail_shared_mailboxes_address_idx").on(t.address)]
);

/** Who may open a shared mailbox here. Lark checks its own member list as well. */
export const mailMailboxAccess = pgTable(
  "mail_mailbox_access",
  {
    mailboxId: uuid("mailbox_id")
      .notNull()
      .references(() => mailSharedMailboxes.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.mailboxId, t.userId] }), index("mail_mailbox_access_user_idx").on(t.userId)]
);

/** How each mailbox stands: the unread total, and when Lark last told us of new mail. */
export const mailMailboxState = pgTable("mail_mailbox_state", {
  address: text("address").primaryKey(),
  unread: integer("unread").notNull().default(0),
  /** When the unread total was last read from Lark. */
  syncedAt: timestamp("synced_at", { withTimezone: true }),
  /** When a new message last arrived, from Lark's event. */
  lastEventAt: timestamp("last_event_at", { withTimezone: true }),
  /** When we last asked Lark to send events for this mailbox. */
  subscribedAt: timestamp("subscribed_at", { withTimezone: true }),
});

/** Who each mailbox has written to, to suggest as someone types. One encrypted list of addresses and names. */
export const mailAddressBooks = pgTable("mail_address_books", {
  address: text("address").primaryKey(),
  /** Encrypted with MAIL_ENCRYPTION_KEY and tied to this mailbox. */
  contacts: text("contacts").notNull(),
  /** When Sent was last read for new ones. */
  loadedAt: timestamp("loaded_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
});

/** The signature a person uses on one mailbox. `mailbox` is "personal" or a shared mailbox's id. */
export const mailSignatures = pgTable(
  "mail_signatures",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mailbox: text("mailbox").notNull(),
    html: text("html").notNull().default(""),
    onReplies: boolean("on_replies").notNull().default(true),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.mailbox] })]
);

export const mailKind = pgEnum("mail_kind", ["new", "reply", "reply_all", "forward"]);

/**
 * What a draft answers. The draft itself is in Lark; this only remembers which
 * message to quote and thread under when it is opened again.
 */
export const mailDrafts = pgTable(
  "mail_drafts",
  {
    address: text("address").notNull(),
    draftId: text("draft_id").notNull(),
    kind: mailKind("kind").notNull().default("new"),
    sourceMessageId: text("source_message_id"),
    includeOriginal: boolean("include_original").notNull().default(true),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.address, t.draftId] })]
);

export const mailSendStatus = pgEnum("mail_send_status", ["sending", "sent", "failed", "unknown"]);

/**
 * One row per press of Send, keyed by an id the composer made. A repeat of the
 * same id finds the row and is not sent again. Also what the sending limit
 * counts. No recipients and no subject.
 */
export const mailSends = pgTable(
  "mail_sends",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sharedMailboxId: uuid("shared_mailbox_id").references(() => mailSharedMailboxes.id, { onDelete: "set null" }),
    kind: mailKind("kind").notNull(),
    status: mailSendStatus("status").notNull().default("sending"),
    recipients: integer("recipients").notNull(),
    messageId: text("message_id"),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mail_sends_user_idx").on(t.userId, t.createdAt)]
);

/** An attachment waiting to be sent. Files are private and deleted once sent, or after two days. */
export const mailUploads = pgTable(
  "mail_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    bytes: integer("bytes").notNull(),
    parts: integer("parts").notNull(),
    complete: boolean("complete").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mail_uploads_user_idx").on(t.userId), index("mail_uploads_created_idx").on(t.createdAt)]
);

export const mailActivityAction = pgEnum("mail_activity_action", [
  "claimed",
  "released",
  "sent",
  "replied",
  "forwarded",
  "archived",
  "moved",
  "trashed",
  "spam",
]);

/** Who did what in a shared mailbox. Ids only: never a subject, a name or any text. */
export const mailActivity = pgTable(
  "mail_activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mailboxId: uuid("mailbox_id")
      .notNull()
      .references(() => mailSharedMailboxes.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    action: mailActivityAction("action").notNull(),
    threadId: text("thread_id"),
    messageId: text("message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mail_activity_thread_idx").on(t.mailboxId, t.threadId, t.createdAt), index("mail_activity_created_idx").on(t.mailboxId, t.createdAt)]
);

/** Calls made to Lark each month. The free plan allows 10,000 for the whole organisation. */
export const mailApiUsage = pgTable("mail_api_usage", {
  /** "2026-12", in UTC. */
  month: text("month").primaryKey(),
  calls: integer("calls").notNull().default(0),
});
