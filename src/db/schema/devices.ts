import { index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { appointments } from "./scheduling";
import { users } from "./identity";

/**
 * Phones that asked for notifications from the app.
 *
 * The address is Expo's, and only lets us send to that one phone. It belongs
 * to whoever signed in on it last, and goes when that sign-in ends, there or
 * from elsewhere, or when they turn notifications off or close their account.
 */
export const appDevices = pgTable(
  "app_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    /** Clerk's name for the sign-in it was turned on under, so that ending one from elsewhere ends this too. */
    sessionId: text("session_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("app_devices_user_idx").on(t.userId)]
);

/** Who has been told a session is soon, so nobody is told twice. */
export const appSessionNotices = pgTable(
  "app_session_notices",
  {
    appointmentId: uuid("appointment_id")
      .notNull()
      .references(() => appointments.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.appointmentId, t.userId] })]
);

/** Expo's receipt numbers, kept until the next hourly check says what became of each. */
export const appPushTickets = pgTable("app_push_tickets", {
  id: text("id").primaryKey(),
  deviceId: uuid("device_id")
    .notNull()
    .references(() => appDevices.id, { onDelete: "cascade" }),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
});
