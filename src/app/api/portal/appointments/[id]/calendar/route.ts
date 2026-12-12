import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients } from "@/db/schema";
import { calendarFile } from "@/lib/calendar";
import { getCurrentActor } from "@/lib/session";

/** One of the signed-in client's own appointments, as a calendar file. Anything else is "not found". */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getCurrentActor();
  if (!actor) return new Response("Please sign in.", { status: 401 });
  const missing = new Response("We couldn't find that appointment.", { status: 404 });
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return missing;

  const [appt] = await getDb()
    .select({ startsAt: appointments.startsAt, endsAt: appointments.endsAt, status: appointments.status, updatedAt: appointments.updatedAt })
    .from(appointments)
    .innerJoin(clients, eq(clients.id, appointments.clientId))
    .where(and(eq(appointments.id, id), eq(clients.userId, actor.userId), ne(appointments.status, "pending_payment")))
    .limit(1);
  if (!appt) return missing;

  const body = calendarFile({ id, startsAt: appt.startsAt, endsAt: appt.endsAt, changedAt: appt.updatedAt, cancelled: appt.status.startsWith("cancelled"), siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "https://thrivsphere.org" });
  return new Response(body, {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="appointment.ics"', "Cache-Control": "private, no-store" },
  });
}
