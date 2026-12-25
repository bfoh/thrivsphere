import * as schema from "@/db/schema";
import type { Role } from "@/lib/authz";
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
