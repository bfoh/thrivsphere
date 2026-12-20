import {
  boolean,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  time,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./identity";
import { clients } from "./clients";
import { orders, packages, services } from "./commerce";

/**
 * Recurring weekly availability for a practitioner.
 *
 * Stored as local wall-clock time plus an IANA timezone rather than UTC
 * instants, so "Tuesdays 18:00" keeps meaning 6pm through a BST/GMT change.
 */
export const availabilityRules = pgTable(
  "availability_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 0 = Sunday … 6 = Saturday. */
    dayOfWeek: integer("day_of_week").notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    timezone: text("timezone").notNull().default("Europe/London"),
    active: boolean("active").notNull().default(true),
  },
  (t) => [index("availability_practitioner_idx").on(t.practitionerId)]
);

/** One-off overrides: holidays, or extra hours on a given date. */
export const availabilityExceptions = pgTable(
  "availability_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** True blocks the day entirely; false opens the given window. */
    blocked: boolean("blocked").notNull().default(true),
    startTime: time("start_time"),
    endTime: time("end_time"),
    reason: text("reason"),
  },
  (t) => [index("availability_exceptions_idx").on(t.practitionerId, t.date)]
);

/**
 * What an appointment is (IT handover §13.1, §19). The first is the paid
 * Initial Wellbeing Consultation, in which the practitioner carries out the
 * Wellbeing Needs Review and decides suitability; every later one is an
 * ongoing support session. Set when the appointment is booked, so the record
 * never depends on working it out from the order of appointments.
 */
// `intro` (December 2026) is the free 20-minute introductory chat, before any payment.
export const appointmentKind = pgEnum("appointment_kind", ["initial", "session", "intro"]);

/**
 * `pending_payment` is a time held while the client pays for their initial
 * consultation at Stripe (IT handover §19, Route A). It blocks the slot like a
 * booking, so nobody else can take it mid-payment, but it is not a booking:
 * it shows in no diary, gets no reminders, and is removed if payment does not
 * complete. The webhook turns it into `scheduled` once Stripe confirms.
 */
export const appointmentStatus = pgEnum("appointment_status", [
  "scheduled",
  "completed",
  "cancelled_by_client",
  "cancelled_by_service",
  "no_show",
  "pending_payment",
]);

/**
 * Where a session takes place.
 *
 * `thrivmeet` is our own video call (./meetings). The others are a room of
 * the practitioner's whose link they paste in. A ThrivMeet session keeps that
 * link too, as the room to fall back on. "daily" and "whereby" were never used.
 */
export const meetingProvider = pgEnum("meeting_provider", [
  "external_link",
  "daily",
  "whereby",
  "thrivmeet",
  "google_meet",
  "zoom",
]);

export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    practitionerId: uuid("practitioner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
    /** Which prepaid block this session draws down from. */
    packageId: uuid("package_id").references(() => packages.id, { onDelete: "set null" }),
    /** The payment this time is held for, when it was booked and paid in one go. */
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),

    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: appointmentStatus("status").notNull().default("scheduled"),
    kind: appointmentKind("kind").notNull().default("session"),
    /** When an unpaid hold may be released. Null for every real booking. */
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),

    provider: meetingProvider("provider").notNull().default("external_link"),
    /**
     * Encrypted at rest and only ever rendered inside the authenticated portal.
     * It is deliberately never included in any email: a joining link in an
     * inbox is a confidentiality risk for someone whose email may be monitored.
     */
    meetingLinkEncrypted: text("meeting_link_encrypted"),

    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    /** Whether a late cancellation or no-show consumed a session. */
    chargedToPackage: boolean("charged_to_package").notNull().default(false),

    attendedAt: timestamp("attended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("appointments_client_idx").on(t.clientId),
    index("appointments_practitioner_idx").on(t.practitionerId),
    index("appointments_starts_idx").on(t.startsAt),
    index("appointments_status_idx").on(t.status),
    index("appointments_order_idx").on(t.orderId),
  ]
);

export const reminderKind = pgEnum("reminder_kind", [
  "booking_confirmation",
  "reminder_24h",
  "reminder_1h",
  "cancellation",
  "rebook_prompt",
]);

/**
 * Record of notifications already sent.
 *
 * The reminder cron is at-least-once, so it checks this table before sending.
 * Being reminded twice about a wellbeing appointment is not harmless — it can
 * expose the appointment to whoever else sees that inbox.
 */
export const remindersSent = pgTable(
  "reminders_sent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appointmentId: uuid("appointment_id")
      .notNull()
      .references(() => appointments.id, { onDelete: "cascade" }),
    kind: reminderKind("kind").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("reminders_appointment_idx").on(t.appointmentId, t.kind)]
);

/**
 * Per-practitioner settings.
 *
 * The default meeting room is copied onto each new appointment, so a client
 * has a joining link the moment they book without anyone pasting one in. Like
 * the per-appointment link it is encrypted at rest and never emailed.
 */
export const practitionerSettings = pgTable("practitioner_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  defaultMeetingLinkEncrypted: text("default_meeting_link_encrypted"),
  /** Where this practitioner's new bookings take place. */
  defaultProvider: meetingProvider("default_provider").notNull().default("external_link"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
