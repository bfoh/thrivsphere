import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { documents } from "@/db/schema";

/**
 * Only what a practitioner deliberately shared — internal paperwork about
 * someone is not theirs to browse by default. The caller has checked, and
 * logged, that the record is theirs.
 */
export const listSharedDocuments = (clientId: string) =>
  getDb()
    .select()
    .from(documents)
    .where(and(eq(documents.clientId, clientId), eq(documents.visibleToClient, true)))
    .orderBy(desc(documents.uploadedAt));
