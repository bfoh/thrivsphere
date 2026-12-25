import "server-only";

import { and, eq, gt, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients, orders, packages, sessionRatings, users } from "@/db/schema";
import { cancellationOutcome, sessionsRemaining } from "@/lib/allocation";
import { recordAudit } from "@/lib/audit";
import { notifyPractitioner, releaseClientHolds, releaseSession } from "@/lib/booking-engine";
import { deleteUser } from "@/lib/clerk-admin";
import type { Closing } from "@/lib/close-account-words";
import { sendEmail } from "@/lib/email";
import { paymentAlert } from "@/lib/email-templates";
import { endMailAccess } from "@/lib/mail/server";
import { endMeetingAccess, meetingFollowsAppointment } from "@/lib/meet/server";
import { forgetPhones } from "@/lib/push";
import { brand } from "@/data/site";
import { expireCheckoutSession } from "@/lib/stripe";

const toCome = (clientId: string, now: Date) =>
  getDb()
    .select()
    .from(appointments)
    .where(and(eq(appointments.clientId, clientId), eq(appointments.status, "scheduled"), gt(appointments.startsAt, now)));

/** What someone would lose, for them to read first. */
export async function whatClosingMeans(clientId: string | null | undefined, now: Date): Promise<Closing> {
  if (!clientId) return { booked: 0, late: 0, prepaid: 0, review: false };
  const db = getDb();
  const [booked, held, [review]] = await Promise.all([
    toCome(clientId, now),
    db.select().from(packages).where(eq(packages.clientId, clientId)),
    db.select({ id: sessionRatings.id }).from(sessionRatings).where(and(eq(sessionRatings.clientId, clientId), eq(sessionRatings.status, "published"))).limit(1),
  ]);
  const outcomes = booked.map((a) => ({ a, o: cancellationOutcome({ startsAt: a.startsAt, status: a.status, kind: a.kind, now }) }));
  return {
    booked: booked.length,
    late: outcomes.filter(({ o }) => o.allowed && o.late).length,
    prepaid: sessionsRemaining(held, now) + outcomes.filter(({ a, o }) => o.allowed && o.returnsSession && a.packageId).length,
    review: !!review,
  };
}

/**
 * A client closes their own account.
 *
 * Their sign-in goes; their record stays, under the Records Retention Policy
 * (owner's decision, 25 December 2026). Closing comes first, because it is what
 * every guard and every email checks. Whatever fails after it is reported to
 * the team rather than to someone who can no longer sign in to put it right.
 */
export async function closeAccount(userId: string, now = new Date()): Promise<boolean> {
  const db = getDb();
  const [closed] = await db
    .update(users)
    .set({ status: "deleted", updatedAt: now })
    .where(and(eq(users.id, userId), eq(users.role, "client"), eq(users.status, "active")))
    .returning({ authId: users.authId });
  if (!closed) return false;

  const [client] = await db.select({ id: clients.id }).from(clients).where(eq(clients.userId, userId)).limit(1);
  const undone: string[] = [];
  const attempt = async (what: string, step: () => Promise<unknown>) => {
    try {
      await step();
    } catch (err) {
      console.error("[close-account]", what, err instanceof Error ? err.name : "error");
      undone.push(what);
    }
  };

  await attempt("The activity log entry was not saved.", () =>
    recordAudit({ actorId: userId, action: "delete", entity: "users", entityId: userId, subjectClientId: client?.id, detail: "client closed their own account; care record kept" })
  );
  await attempt("Their phone may still be on the list for notifications. None will be sent.", () => forgetPhones(userId));
  await endMeetingAccess(userId);
  await endMailAccess(userId);

  let prepaid = 0;
  if (client) {
    await attempt("A time they were part way through paying for may still be held.", () => releaseClientHolds(client.id));
    await attempt("A payment page they left open may still take a payment.", () => shutCheckouts(client.id));
    await attempt("Their booked sessions were not all cancelled. Please cancel them under Appointments.", async () => {
      for (const a of await toCome(client.id, now)) await cancel(a, userId, now);
    });
    await attempt("Their prepaid sessions could not be counted.", async () => {
      prepaid = (await whatClosingMeans(client.id, now)).prepaid;
    });
  }

  await attempt("Their sign-in was not deleted. It opens nothing here, but please delete it in Clerk.", async () => {
    const gone = await deleteUser(closed.authId);
    if (!gone.ok) throw new Error(gone.reason);
  });

  if (client && (prepaid > 0 || undone.length > 0)) {
    const email = paymentAlert({
      subject: "A client has closed their account",
      lines: [
        "A client has deleted their sign-in. Their care record is kept.",
        ...(prepaid > 0 ? [`They had ${prepaid} prepaid ${prepaid === 1 ? "session" : "sessions"} left. The website has not refunded anything.`] : []),
        ...undone,
      ],
      clientId: client.id,
    });
    const sent = await sendEmail({ to: process.env.ENQUIRY_TO_EMAIL ?? brand.email, subject: email.subject, text: email.text, html: email.html });
    if (!sent.ok) console.error("[close-account] team not told:", sent.reason);
  }
  return true;
}

/**
 * No payment page they left open may take money for an account that has gone.
 * One Stripe won't close has expired or been paid, and a payment that still
 * comes through is reported to the team by payment-events.
 */
async function shutCheckouts(clientId: string) {
  const db = getDb();
  const open = await db
    .select({ id: orders.id, checkout: orders.checkoutSessionId })
    .from(orders)
    .where(and(eq(orders.clientId, clientId), eq(orders.status, "pending"), isNotNull(orders.checkoutSessionId)));
  for (const o of open) {
    try {
      await expireCheckoutSession(o.checkout!);
    } catch {
      continue;
    }
    await db.update(orders).set({ status: "cancelled" }).where(and(eq(orders.id, o.id), eq(orders.status, "pending")));
  }
}

/** As when a client cancels one themselves: the same rule, and the practitioner is told. */
async function cancel(a: typeof appointments.$inferSelect, userId: string, now: Date) {
  const outcome = cancellationOutcome({ startsAt: a.startsAt, status: a.status, kind: a.kind, now });
  if (!outcome.allowed) return;
  const [done] = await getDb()
    .update(appointments)
    .set({ status: "cancelled_by_client", cancelledAt: now, cancellationReason: "Client closed their account", chargedToPackage: outcome.late && !!a.packageId, updatedAt: now })
    .where(and(eq(appointments.id, a.id), eq(appointments.status, "scheduled")))
    .returning({ id: appointments.id });
  if (!done) return;
  await meetingFollowsAppointment(a.id);
  if (outcome.returnsSession && a.packageId) await releaseSession(a.packageId);
  await recordAudit({ actorId: userId, action: "update", entity: "appointments", entityId: a.id, subjectClientId: a.clientId, detail: "cancelled because the client closed their account" });
  await notifyPractitioner(a.practitionerId, "cancelled", a.startsAt);
}
