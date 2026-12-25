import crypto from "node:crypto";
import { and, eq, gt, inArray, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients, remindersSent, users } from "@/db/schema";
import { dueReminders, type ReminderKind } from "@/lib/reminders";
import { bookingConfirmation, reminder1h, reminder24h } from "@/lib/email-templates";
import { sendEmail } from "@/lib/email";
import { sweepExpiredHolds } from "@/lib/booking-engine";
import { checkReceipts, notifySessionsSoon } from "@/lib/push";
import { meetingHousekeeping } from "@/lib/meet/housekeeping";
import { publishDuePosts, purgeHiddenComments } from "@/lib/blog-publish";

/**
 * Scheduled reminder send.
 *
 * Runs hourly. Looks at every upcoming appointment, works out which reminders
 * are due, sends them, and records what was sent so the next run cannot
 * repeat itself. Booking confirmations normally go out the moment a session is
 * booked; this picks up any that failed, however far ahead the session is.
 *
 * It also releases any time still held for a payment that never completed,
 * in case Stripe's "checkout expired" event did not arrive (IT handover §19),
 * and publishes blog posts scheduled for the past hour, after checking each is
 * still exactly the version a reviewer approved. Blog comments hidden more
 * than 90 days ago are deleted, with the commenter's email. ThrivMeet meetings
 * whose time has gone are closed, and the owner is emailed as the month's video
 * allowance runs down.
 *
 * Protected by a shared secret rather than a user session, since the caller is
 * Vercel Cron. Without it, anyone who found the URL could make the service
 * email its clients repeatedly — which for someone whose inbox is monitored is
 * a safeguarding problem, not spam.
 */
export const dynamic = "force-dynamic";

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  // Fail closed: an unset secret must not mean "open to everyone".
  if (!secret) return false;

  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorised(request)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const db = getDb();
  const now = new Date();
  const released = await sweepExpiredHolds(now).catch((err) => {
    console.error("[cron] hold sweep failed", err);
    return 0;
  });
  const blog = await publishDuePosts(now).catch((err) => {
    console.error("[cron] blog publishing failed", err);
    return { published: 0, refused: 0 };
  });
  const commentsPurged = await purgeHiddenComments(now).catch((err) => {
    console.error("[cron] comment purge failed", err);
    return 0;
  });

  // Apart from the emails: neither may stop the other.
  const phones = await notifySessionsSoon(now).catch((err) => {
    console.error("[cron] phone notices failed", err instanceof Error ? err.name : "error");
    return 0;
  });
  await checkReceipts(now).catch((err) => console.error("[cron] phone receipts not checked", err instanceof Error ? err.name : "error"));

  const rows = await db
    .select({
      appointmentId: appointments.id,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      status: appointments.status,
      kind: appointments.kind,
      email: clients.email,
      emailRemindersEnabled: clients.emailRemindersEnabled,
    })
    .from(appointments)
    .innerJoin(clients, eq(clients.id, appointments.clientId))
    // Someone who has closed their account is never emailed.
    .innerJoin(users, and(eq(users.id, clients.userId), ne(users.status, "deleted")))
    .where(
      and(eq(appointments.status, "scheduled"), gt(appointments.startsAt, now))
    );

  if (rows.length === 0) {
    const meetings = await meetingHousekeeping(now);
    return Response.json({ checked: 0, sent: 0, failed: 0, released, blog, commentsPurged, phones, meetings });
  }

  const sentRows = await db
    .select({ appointmentId: remindersSent.appointmentId, kind: remindersSent.kind })
    .from(remindersSent)
    .where(
      inArray(
        remindersSent.appointmentId,
        rows.map((r) => r.appointmentId)
      )
    );

  const sentByAppointment = new Map<string, ReminderKind[]>();
  for (const s of sentRows) {
    const list = sentByAppointment.get(s.appointmentId) ?? [];
    list.push(s.kind as ReminderKind);
    sentByAppointment.set(s.appointmentId, list);
  }

  const due = dueReminders(
    rows.map((r) => ({
      appointmentId: r.appointmentId,
      startsAt: r.startsAt,
      status: r.status,
      emailRemindersEnabled: r.emailRemindersEnabled,
      alreadySent: sentByAppointment.get(r.appointmentId) ?? [],
    })),
    now
  );

  let sent = 0;
  let failed = 0;

  for (const item of due) {
    const row = rows.find((r) => r.appointmentId === item.appointmentId);
    if (!row) continue;

    const minutes = Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / 60_000);
    const email =
      item.kind === "booking_confirmation"
        ? bookingConfirmation(row.startsAt, minutes)
        : item.kind === "reminder_24h"
          ? reminder24h(row.startsAt, minutes, row.kind === "intro")
          : reminder1h(row.startsAt, minutes);

    const result = await sendEmail({
      to: row.email,
      subject: email.subject,
      text: email.text,
      html: email.html,
    });

    if (result.ok) {
      // Recorded only after a successful send, so a provider outage means the
      // next run retries rather than silently skipping.
      await db.insert(remindersSent).values({
        appointmentId: item.appointmentId,
        kind: item.kind,
      });
      sent++;
    } else {
      failed++;
      console.error("[reminders] send failed", item.kind, result.reason);
    }
  }

  // Last, so that nothing LiveKit does can delay a reminder.
  const meetings = await meetingHousekeeping(now);
  return Response.json({ checked: rows.length, due: due.length, sent, failed, released, blog, commentsPurged, phones, meetings });
}
