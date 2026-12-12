import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { and, asc, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients } from "@/db/schema";
import { isStaff } from "@/lib/authz";
import { joinHref } from "@/lib/meet/server";
import { getCurrentActor } from "@/lib/session";

export const metadata: Metadata = { title: "Join your appointment", robots: { index: false, follow: false } };

/** Someone whose session has overrun, or who was cut off near the end, can still get back. */
const AFTER_MS = 30 * 60_000;
const SOON_MS = 60 * 60_000;

/**
 * Where the "Join meeting" button in every email goes.
 *
 * The address is the same for everyone and says nothing. Whoever opens it is
 * asked to sign in, then sent to their own session if it is about to begin or
 * has begun, and otherwise to their list of appointments.
 */
export default async function JoinPage() {
  const actor = await getCurrentActor();
  if (!actor) redirect("/sign-in?redirect_url=/join");

  const now = new Date();
  const rows = await getDb()
    .select({ id: appointments.id, startsAt: appointments.startsAt, endsAt: appointments.endsAt, provider: appointments.provider, meetingLinkEncrypted: appointments.meetingLinkEncrypted })
    .from(appointments)
    .innerJoin(clients, eq(clients.id, appointments.clientId))
    .where(and(eq(clients.userId, actor.userId), eq(appointments.status, "scheduled"), gt(appointments.endsAt, new Date(now.getTime() - AFTER_MS))))
    .orderBy(asc(appointments.startsAt))
    .limit(3);

  const near = rows.filter((r) => r.startsAt.getTime() - now.getTime() <= SOON_MS);
  const mine = near.find((r) => r.endsAt > now) ?? near[0];
  const href = mine ? await joinHref(mine) : null;
  redirect(href ?? (isStaff(actor) && rows.length === 0 ? "/admin" : "/portal/appointments"));
}
