import { boolean, check, index, pgEnum, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./identity";
import { clients } from "./clients";
import { appointmentKind, appointments } from "./scheduling";

/**
 * Session ratings, and the reviews clients choose to share (owner's decision, 23 December 2026).
 *
 * One row per attended session the client rated. A rating is private to the founder, admins and the
 * practitioner who gave the session. Only a client who ticked "Share on our website", with explicit
 * consent pinned to the Review Policy version on screen, reaches the team's vetting queue; only a
 * vetted one is published. The client can take it down at any time (`withdrawn`), and is told why
 * if it was held back. See src/lib/rating-rules.ts for the rules, and why vetting never hides a
 * review for being negative.
 */
export const reviewStatus = pgEnum("review_status", ["private", "pending", "published", "declined", "withdrawn"]);
export const reviewNameStyle = pgEnum("review_name_style", ["first_initial", "initials", "anonymous"]);

export const sessionRatings = pgTable(
  "session_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    appointmentId: uuid("appointment_id")
      .notNull()
      .references(() => appointments.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** Who gave the session: they can read ratings of their own sessions. */
    practitionerId: uuid("practitioner_id").references(() => users.id, { onDelete: "set null" }),
    /** Copied from the appointment, so a published review says what kind of session it was. */
    kind: appointmentKind("kind").notNull(),
    /** When the session took place; the website shows the month only. */
    sessionAt: timestamp("session_at", { withTimezone: true }).notNull(),

    stars: smallint("stars").notNull(),
    comment: text("comment"),

    status: reviewStatus("status").notNull().default("private"),
    nameStyle: reviewNameStyle("name_style"),
    /** The name shown on the website, built from the client's record when they shared it. */
    publicName: text("public_name"),
    /** Explicit consent to publish, and the Review Policy version it was given against. */
    consentAt: timestamp("consent_at", { withTimezone: true }),
    consentPolicyVersion: text("consent_policy_version"),

    /** Something in the comment suggests the client may be at risk: shown first, and staff are told. */
    needsAttention: boolean("needs_attention").notNull().default(false),
    /** What the automatic check noticed, for whoever vets it. */
    flags: text("flags").array().notNull().default([]),
    /** One of DECLINE_REASONS, when held back or taken down. */
    declineReason: text("decline_reason"),
    moderatedBy: uuid("moderated_by").references(() => users.id, { onDelete: "set null" }),
    moderatedAt: timestamp("moderated_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("session_ratings_appointment_uq").on(t.appointmentId),
    index("session_ratings_client_idx").on(t.clientId),
    index("session_ratings_practitioner_idx").on(t.practitionerId, t.createdAt),
    index("session_ratings_status_idx").on(t.status, t.createdAt),
    check("session_ratings_stars_check", sql`${t.stars} between 1 and 5`),
  ]
);
