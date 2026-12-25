import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients, sessionRatings } from "@/db/schema";
import { requireClientAccess } from "@/lib/guard";
import { NAME_STYLES, canEdit, canRate, publicName, type NameStyle, type ReviewStatus } from "@/lib/rating-rules";

/** One of the client's own sessions and the rating they gave it, if any. Null for anyone else's. */
export async function getPortalRating(clientId: string, id: string, now = new Date()) {
  const db = getDb();
  // Scoped to the signed-in client, so another client's id is simply not found.
  const [appt] = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, id), eq(appointments.clientId, clientId)))
    .limit(1);
  if (!appt) return null;
  await requireClientAccess(clientId, { entity: "session_ratings", entityId: id, action: "view" });

  const [[rating], [me]] = await Promise.all([
    db.select().from(sessionRatings).where(eq(sessionRatings.appointmentId, id)).limit(1),
    db.select({ preferredName: clients.preferredName, legalName: clients.legalName }).from(clients).where(eq(clients.id, clientId)).limit(1),
  ]);
  const window = canRate(appt, now);
  return {
    appt,
    rating: rating ? { ...rating, status: rating.status as ReviewStatus, nameStyle: rating.nameStyle as NameStyle | null } : null,
    window,
    editable: rating ? canEdit(rating.status as ReviewStatus, rating.declineReason, window.ok) : window.ok,
    /** What each name style would publish, from the client's own record. */
    names: Object.fromEntries(NAME_STYLES.map((s) => [s, publicName(s, me?.preferredName ?? "", me?.legalName)])) as Record<NameStyle, string>,
  };
}
