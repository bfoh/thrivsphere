import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/** A person's name as it is shown: their display name, or their email address when they have not set one. */
export const nameOf = (person: { displayName: AnyPgColumn; email: AnyPgColumn }) => sql<string | null>`coalesce(nullif(btrim(${person.displayName}), ''), ${person.email})`;
