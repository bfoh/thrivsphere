import * as schema from "@/db/schema";
import type { Role } from "@/lib/authz";
import { WORKSHEET_5_KEY } from "@/lib/forms/library";
import { REQUIRED_CONSENTS } from "@/lib/onboarding";
import { freshDb } from "./db";

const MINUTE = 60_000;

/** Made-up people and sessions, set around the time given. */
export async function appWorld(now = new Date()) {
  const db = await freshDb();

  const person = async (name: string, role: Role, status: "active" | "suspended" = "active") => {
    const [row] = await db
      .insert(schema.users)
      .values({ authId: `auth-${name.toLowerCase()}`, email: `${name.toLowerCase()}@elsewhere.test`, displayName: `${name} Example`, role, status })
      .returning();
    return row;
  };
  const client = async (name: string, registered = true) => {
    const user = await person(name, "client");
    const [row] = await db
      .insert(schema.clients)
      .values({ userId: user.id, preferredName: name, email: user.email, confirmedAdult: true })
      .returning();
    if (registered) {
      await db.insert(schema.intakeSubmissions).values({ clientId: row.id, formVersion: "intake-v1", answers: {} });
      await db.insert(schema.consents).values(REQUIRED_CONSENTS.map((c) => ({ clientId: row.id, type: c.type, policyVersion: "1", granted: true })));
    }
    return { ...row, user };
  };
  const book = async (practitionerId: string, clientId: string, inMinutes: number, more: Partial<typeof schema.appointments.$inferInsert> = {}) => {
    const startsAt = new Date(now.getTime() + inMinutes * MINUTE);
    const [row] = await db
      .insert(schema.appointments)
      .values({ clientId, practitionerId, startsAt, endsAt: new Date(startsAt.getTime() + 50 * MINUTE), provider: "thrivmeet", ...more })
      .returning();
    return row;
  };

  const hazel = await person("Hazel", "practitioner");
  const rowan = await person("Rowan", "practitioner");
  const cara = await client("Cara");
  const dan = await client("Dan");
  const nia = await client("Nia", false);
  await person("Sol", "practitioner", "suspended");
  return { db, schema, now, hazel, rowan, cara, dan, nia, book };
}

export type World = Awaited<ReturnType<typeof appWorld>>;

/**
 * Something on every client screen. Cara is part way through: past her first
 * consultation, with three sessions paid for. Dan is new, and has yet to book.
 */
export async function stock(w: World) {
  const { db, schema: t, hazel, rowan, cara, dan } = w;
  for (const p of [hazel, rowan])
    await db.insert(t.availabilityRules).values([0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ practitionerId: p.id, dayOfWeek, startTime: "09:00", endTime: "17:00" })));
  await db.delete(t.pricePlans);
  await db.insert(t.pricePlans).values([
    { slug: "initial-consultation", name: "Initial Wellbeing Consultation", amountPence: 3000, sortOrder: 1 },
    { slug: "individual-session", name: "Individual session", blurb: "One 50-minute session.", amountPence: 3500, sortOrder: 2 },
    { slug: "four-sessions", name: "Four sessions", blurb: "A month of weekly sessions.", amountPence: 12000, sessions: 4, validityDays: 180, featured: true, sortOrder: 3 },
  ]);

  const attended = await w.book(hazel.id, cara.id, -3 * 24 * 60, { kind: "initial", status: "completed", attendedAt: w.now });
  await db.insert(t.suitabilityDecisions).values({ clientId: cara.id, appointmentId: attended.id, outcome: "suitable", rationale: "Made up", decidedBy: hazel.id });
  await db.insert(t.packages).values({ clientId: cara.id, sessionsTotal: 4, sessionsUsed: 1, status: "active" });
  const [worksheet] = await db.insert(t.worksheetAssignments).values({ clientId: cara.id, templateKey: WORKSHEET_5_KEY, templateVersion: 1, note: "Try this before we next speak.", assignedBy: hazel.id }).returning();
  const [shared] = await db.insert(t.documents).values({ clientId: cara.id, filename: "Breathing exercise.txt", contentType: "text/plain", blobPath: "made-up/1", uploadedBy: hazel.id, visibleToClient: true }).returning();
  const [internal] = await db.insert(t.documents).values({ clientId: cara.id, filename: "Internal note.txt", contentType: "text/plain", blobPath: "made-up/2", uploadedBy: hazel.id }).returning();
  await db.insert(t.secureMessages).values([
    { clientId: cara.id, senderId: hazel.id, body: "Hello Cara, how did the breathing exercise go?" },
    { clientId: dan.id, senderId: dan.user.id, body: "Dan's private words" },
  ]);
  return { attended, worksheet, shared, internal };
}
