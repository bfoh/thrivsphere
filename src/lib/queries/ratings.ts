import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { clients, sessionRatings, users } from "@/db/schema";

/**
 * Reading session ratings.
 *
 * The website reads only published reviews, and only the parts a client agreed to show: never the
 * client, the practitioner or the exact date. The back office reads everything, but a practitioner
 * only ratings of their own sessions, without the client's name.
 */

export type PublicReview = {
  id: string;
  stars: number;
  comment: string | null;
  publicName: string;
  kind: string;
  sessionAt: Date;
  publishedAt: Date;
};

/**
 * Every published review, newest first. Never ordered or filtered by stars. A database hiccup shows
 * the page's "no reviews yet" text rather than an error page.
 */
export async function getPublishedReviews(): Promise<PublicReview[]> {
  try {
    return await readPublishedReviews();
  } catch (err) {
    console.error("[reviews] couldn't read published reviews", err);
    return [];
  }
}

async function readPublishedReviews(): Promise<PublicReview[]> {
  const rows = await getDb()
    .select({
      id: sessionRatings.id,
      stars: sessionRatings.stars,
      comment: sessionRatings.comment,
      publicName: sessionRatings.publicName,
      kind: sessionRatings.kind,
      sessionAt: sessionRatings.sessionAt,
      publishedAt: sessionRatings.publishedAt,
    })
    .from(sessionRatings)
    .where(eq(sessionRatings.status, "published"))
    .orderBy(desc(sessionRatings.publishedAt));
  return rows.map((r) => ({
    ...r,
    publicName: r.publicName ?? "A ThriveSphere client",
    publishedAt: r.publishedAt ?? r.sessionAt,
  }));
}

/** The client's own ratings, by appointment. */
export async function getMyRatings(clientId: string, appointmentIds?: string[]) {
  const where = appointmentIds?.length
    ? and(eq(sessionRatings.clientId, clientId), inArray(sessionRatings.appointmentId, appointmentIds))
    : eq(sessionRatings.clientId, clientId);
  return getDb().select().from(sessionRatings).where(where);
}

/** Everything, for the founder and admins: who rated, who gave the session and who decided. */
export async function getAllRatings() {
  const practitioner = alias(users, "practitioner");
  const moderator = alias(users, "moderator");
  return getDb()
    .select({
      r: sessionRatings,
      clientName: clients.preferredName,
      practitionerName: practitioner.displayName,
      moderatorName: moderator.displayName,
    })
    .from(sessionRatings)
    .innerJoin(clients, eq(clients.id, sessionRatings.clientId))
    .leftJoin(practitioner, eq(practitioner.id, sessionRatings.practitionerId))
    .leftJoin(moderator, eq(moderator.id, sessionRatings.moderatedBy))
    .orderBy(desc(sessionRatings.createdAt))
    .limit(500);
}

/** A practitioner's own sessions: the rating and comment, never the client. */
export async function getRatingsForPractitioner(practitionerId: string) {
  return getDb()
    .select({
      id: sessionRatings.id,
      stars: sessionRatings.stars,
      comment: sessionRatings.comment,
      kind: sessionRatings.kind,
      sessionAt: sessionRatings.sessionAt,
      status: sessionRatings.status,
      needsAttention: sessionRatings.needsAttention,
      createdAt: sessionRatings.createdAt,
    })
    .from(sessionRatings)
    .where(eq(sessionRatings.practitionerId, practitionerId))
    .orderBy(desc(sessionRatings.createdAt))
    .limit(500);
}
