import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./identity";
import { clients } from "./clients";
import { appointments } from "./scheduling";
import { sessionNotes } from "./records";

/**
 * ThrivMeet: video sessions inside the website. See docs/thrivmeet.md.
 *
 * LiveKit carries the sound and picture. Who may enter, and when, is decided
 * here and nowhere else. No recording, no chat message, no name of a client and
 * no encryption key in the clear is ever stored in these tables.
 */

export const meetingStatus = pgEnum("meeting_status", [
  "scheduled",
  "waiting",
  "in_progress",
  "completed",
  "cancelled",
  "expired",
]);

/**
 * One meeting per appointment, or a team call with no client.
 *
 * Times, practitioner, client and cancellation always come from the
 * appointment itself, never from a copy here, so a cancelled or reassigned
 * appointment shuts its meeting the same instant.
 */
export const meetings = pgTable(
  "meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The random part of the address, /meet/<publicId>. Not a credential. */
    publicId: text("public_id").notNull(),
    /** What LiveKit calls the room. Separate and random, so its logs say nothing. */
    roomName: text("room_name").notNull(),
    /** Null for a team call. */
    appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "cascade" }),
    /** Team calls only: who started it, and when it may be used. */
    hostId: uuid("host_id").references(() => users.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),

    status: meetingStatus("status").notNull().default("scheduled"),
    /** Extra time the practitioner added during the session. */
    extraMinutes: integer("extra_minutes").notNull().default(0),
    locked: boolean("locked").notNull().default(false),
    chatEnabled: boolean("chat_enabled").notNull().default(true),
    shareEnabled: boolean("share_enabled").notNull().default(true),

    /** Fixed when the meeting is made, so everyone in one call agrees. */
    e2ee: boolean("e2ee").notNull().default(true),
    /** Encrypted with APP_ENCRYPTION_KEY. Given only to admitted people. */
    e2eeKeyEncrypted: text("e2ee_key_encrypted").notNull(),

    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by").references(() => users.id, { onDelete: "set null" }),
    /** When the practitioner was emailed that someone is waiting: once per meeting. */
    waitingNoticeAt: timestamp("waiting_notice_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("meetings_public_id_unique").on(t.publicId),
    uniqueIndex("meetings_room_name_unique").on(t.roomName),
    // A booking retried or opened twice can never make a second meeting.
    uniqueIndex("meetings_appointment_unique").on(t.appointmentId),
    index("meetings_status_idx").on(t.status),
    index("meetings_host_idx").on(t.hostId),
  ]
);

/**
 * A way in for someone with no account: a supporter, an interpreter.
 *
 * Only the hash of the link's secret is kept. The first browser to open the
 * link claims it and gets a cookie; the link is useless to anyone after that.
 */
export const meetingInvitations = pgTable(
  "meeting_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    /** How the host wants this person shown to the others. */
    label: text("label").notNull(),
    tokenHash: text("token_hash").notNull(),
    claimHash: text("claim_hash"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("meeting_invitations_token_unique").on(t.tokenHash), index("meeting_invitations_meeting_idx").on(t.meetingId)]
);

export const meetingRole = pgEnum("meeting_role", ["host", "cohost", "participant", "guest"]);
export const meetingAdmission = pgEnum("meeting_admission", ["waiting", "admitted", "rejected", "removed", "left"]);

/**
 * One person in one meeting: their place in the waiting room, the decision on
 * it, and what they may do. The id is the only identity LiveKit is given.
 */
export const meetingParticipants = pgTable(
  "meeting_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    invitationId: uuid("invitation_id").references(() => meetingInvitations.id, { onDelete: "cascade" }),
    role: meetingRole("role").notNull(),
    admission: meetingAdmission("admission").notNull().default("waiting"),
    /** How often they have asked, so a refused person can't ring for ever. */
    requests: integer("requests").notNull().default(1),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    /** Last heard from while waiting. */
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    /** Null follows the meeting's setting. */
    canShare: boolean("can_share"),
    canChat: boolean("can_chat"),
    handRaisedAt: timestamp("hand_raised_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("meeting_participants_user_unique").on(t.meetingId, t.userId),
    uniqueIndex("meeting_participants_invitation_unique").on(t.meetingId, t.invitationId),
    index("meeting_participants_admission_idx").on(t.meetingId, t.admission),
  ]
);

/**
 * Each stretch of time someone was connected, from LiveKit's signed webhooks,
 * with the connection measurements their own browser reported.
 */
export const meetingAttendance = pgTable(
  "meeting_attendance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => meetingParticipants.id, { onDelete: "cascade" }),
    /** LiveKit's id for this connection. */
    sid: text("sid").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull(),
    leftAt: timestamp("left_at", { withTimezone: true }),
    /** Measured in the browser. Null when it never reported. */
    joinMs: integer("join_ms"),
    reconnects: integer("reconnects"),
    reconnectMs: integer("reconnect_ms"),
    packetLoss: real("packet_loss"),
    rttMs: integer("rtt_ms"),
    /** Megabytes received and sent, for the estimate of data used. */
    receivedMb: real("received_mb"),
    sentMb: real("sent_mb"),
  },
  (t) => [
    uniqueIndex("meeting_attendance_sid_unique").on(t.sid),
    index("meeting_attendance_meeting_idx").on(t.meetingId),
    index("meeting_attendance_joined_idx").on(t.joinedAt),
  ]
);

/** Webhooks already dealt with, so a repeat changes nothing. Cleared after a week. */
export const meetingWebhookEvents = pgTable("meeting_webhook_events", {
  id: text("id").primaryKey(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The practitioner's private notes while the session runs.
 *
 * A draft, encrypted, readable only by its author. When they finish it is
 * copied once into `session_notes`, the permanent record, and emptied here.
 */
export const meetingNotes = pgTable(
  "meeting_notes",
  {
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bodyEncrypted: text("body_encrypted").notNull(),
    /** Goes up with every save, so an old tab can't overwrite newer words. */
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    filedNoteId: uuid("filed_note_id").references(() => sessionNotes.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.authorId] })]
);

/** What the client chose to tell their practitioner before the session. Encrypted. */
export const meetingCheckins = pgTable("meeting_checkins", {
  meetingId: uuid("meeting_id")
    .primaryKey()
    .references(() => meetings.id, { onDelete: "cascade" }),
  clientId: uuid("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  bodyEncrypted: text("body_encrypted").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** How the call went, from whoever chose to say. */
export const meetingFeedback = pgTable(
  "meeting_feedback",
  {
    participantId: uuid("participant_id")
      .primaryKey()
      .references(() => meetingParticipants.id, { onDelete: "cascade" }),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    /** 1 to 5. */
    rating: integer("rating").notNull(),
    issues: jsonb("issues").$type<string[]>().notNull().default([]),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("meeting_feedback_meeting_idx").on(t.meetingId)]
);

export const meetingConsentKind = pgEnum("meeting_consent_kind", ["recording", "transcription", "ai_summary"]);

/**
 * Agreement to be recorded or transcribed. Nothing uses it yet: recording,
 * captions and AI are not built and their flags are off (docs/thrivmeet.md).
 * It exists so that none of them can be added without a place to prove consent.
 */
export const meetingConsents = pgTable(
  "meeting_consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => meetingParticipants.id, { onDelete: "cascade" }),
    kind: meetingConsentKind("kind").notNull(),
    granted: boolean("granted").notNull(),
    /** The version of the wording they were shown. */
    wording: text("wording").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  },
  (t) => [index("meeting_consents_meeting_idx").on(t.meetingId, t.kind)]
);

/** One row of settings, changed on the ThrivMeet page. Missing means the defaults. */
export const meetingSettings = pgTable("meeting_settings", {
  id: integer("id").primaryKey().default(1),
  /** Off sends everyone to the practitioner's own pasted room. */
  enabled: boolean("enabled").notNull().default(true),
  earlyMinutes: integer("early_minutes").notNull().default(15),
  graceMinutes: integer("grace_minutes").notNull().default(15),
  /** The LiveKit plan's monthly allowance. */
  includedMinutes: integer("included_minutes").notNull().default(5000),
  includedGb: integer("included_gb").notNull().default(50),
  /** Percentages that email a warning. */
  warnAt: jsonb("warn_at").$type<number[]>().notNull().default([50, 75, 90, 95]),
  /** From this percentage new bookings use the practitioner's own room. */
  fallbackAt: integer("fallback_at").notNull().default(95),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Usage warnings already emailed, so each goes out once a month. */
export const meetingUsageAlerts = pgTable(
  "meeting_usage_alerts",
  {
    /** "2026-12". */
    month: text("month").notNull(),
    percent: integer("percent").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.month, t.percent] })]
);
