import * as schema from "@/db/schema";
import type { Db } from "@/lib/meet/service";
import { testDb } from "@/lib/mail/testing/setup";

/** Stands in for the real database: an empty one in memory, built from our own migrations. */
let db: Db | null = null;

export async function freshDb(): Promise<Db> {
  return (db = (await testDb()) as unknown as Db);
}

export function getDb(): Db {
  if (!db) throw new Error("Call freshDb() first.");
  return db;
}

export { schema };
