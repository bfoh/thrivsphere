import "server-only";

import { and, asc, count, desc, eq, gte, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients, packages, riskFlags, safeguardingConcerns, suitabilityDecisions } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { accountClosed } from "@/lib/client-account";
import { requireClientAccess } from "@/lib/guard";
import { maySeeEmergencyContact } from "@/lib/queries/emergency-contact";

/**
 * What a practitioner needs just before a session, for the phone app.
 *
 * The top of the client's record and how to reach them, and nothing written
 * about them: no notes, intake, or words from a safeguarding record. Those
 * stay on the website, and so does anything that changes the record.
 */
export async function getClientSummary(clientId: string, now: Date) {
  const actor = await requireClientAccess(clientId, { entity: "clients", entityId: clientId, action: "view", detail: "opened client summary in the phone app" });
  const db = getDb();
  const [[client], [flag], [concerns], [decision], [next], held, seeContact, closed] = await Promise.all([
    db.select().from(clients).where(eq(clients.id, clientId)).limit(1),
    db.select({ raisedAt: riskFlags.raisedAt }).from(riskFlags).where(and(eq(riskFlags.clientId, clientId), eq(riskFlags.active, true))).orderBy(desc(riskFlags.raisedAt)).limit(1),
    db.select({ n: count() }).from(safeguardingConcerns).where(and(eq(safeguardingConcerns.clientId, clientId), ne(safeguardingConcerns.status, "closed"))),
    db.select({ outcome: suitabilityDecisions.outcome }).from(suitabilityDecisions).where(eq(suitabilityDecisions.clientId, clientId)).orderBy(desc(suitabilityDecisions.decidedAt)).limit(1),
    db
      .select({ startsAt: appointments.startsAt, kind: appointments.kind })
      .from(appointments)
      .where(and(eq(appointments.clientId, clientId), eq(appointments.status, "scheduled"), gte(appointments.endsAt, now)))
      .orderBy(asc(appointments.startsAt))
      .limit(1),
    db.select({ total: packages.sessionsTotal, used: packages.sessionsUsed }).from(packages).where(and(eq(packages.clientId, clientId), eq(packages.status, "active"))),
    maySeeEmergencyContact(actor, clientId),
    accountClosed(clientId),
  ]);
  if (!client) return null;

  const given = client.emergencyContactStatus === "provided";
  if (seeContact && given) {
    await recordAudit({ actorId: actor.userId, action: "view", entity: "clients", entityId: clientId, subjectClientId: clientId, detail: "emergency contact shown" });
  }
  return {
    client,
    closed,
    flaggedAt: flag?.raisedAt ?? null,
    openConcerns: concerns.n,
    outcome: decision?.outcome ?? null,
    next: next ?? null,
    sessionsLeft: held.reduce((n, p) => n + p.total - p.used, 0),
    /** Null when this person may not see it, whether or not there is one. */
    emergency: seeContact
      ? {
          status: client.emergencyContactStatus,
          contact: given
            ? {
                name: client.emergencyContactName,
                relationship: client.emergencyContactRelationship,
                phone: client.emergencyContactPhone,
                alt: client.emergencyContactAlt,
                country: client.emergencyContactCountry,
                timeZone: client.emergencyContactTimeZone,
                method: client.emergencyContactMethod,
                methodOther: client.emergencyContactMethodOther,
                informed: client.emergencyContactInformed,
              }
            : null,
        }
      : null,
  };
}
