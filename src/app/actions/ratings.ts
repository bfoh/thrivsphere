"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appointments, clients, sessionRatings } from "@/db/schema";
import { brand } from "@/data/site";
import { REVIEW_POLICY_VERSION } from "@/data/policies";
import { getCurrentActor } from "@/lib/session";
import { requireCapability, requireClientAccess } from "@/lib/guard";
import { ForbiddenError, UnauthenticatedError } from "@/lib/authz";
import { sendEmail } from "@/lib/email";
import { ratingNotice } from "@/lib/email-templates";
import {
  DECLINE_REASONS,
  afterWithdraw,
  allowedDecisions,
  canEdit,
  canRate,
  isDeclineReason,
  parseRating,
  publicName,
  ratingThanks,
  reviewFlags,
  type Decision,
  type ReviewStatus,
} from "@/lib/rating-rules";
import type { RatingFormState } from "@/lib/rating-state";
import { errorName } from "@/lib/error-name";

/**
 * Session ratings (owner's decision, 23 December 2026).
 *
 * A client rates a session they attended. Sharing it on the website needs their explicit consent,
 * and the founder or an admin reads it first. They can publish or hold it back only for one of the
 * fixed reasons in DECLINE_REASONS: never because the rating is low.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function str(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

function revalidateRatings() {
  revalidatePath("/portal");
  revalidatePath("/portal/appointments");
  revalidatePath("/admin/ratings");
  revalidatePath("/reviews");
  // The homepage shows the most recent published reviews.
  revalidatePath("/");
}

/** The client's own attended appointment, checked and audited. */
async function ownAppointment(id: string, detail: string) {
  const actor = await getCurrentActor();
  if (!actor?.clientId) return { ok: false, error: "Please sign in to rate your sessions." } as const;
  if (!UUID.test(id)) return { ok: false, error: "We couldn't find that session." } as const;

  const [appt] = await getDb().select().from(appointments).where(eq(appointments.id, id)).limit(1);
  if (!appt || appt.clientId !== actor.clientId) return { ok: false, error: "We couldn't find that session." } as const;
  try {
    await requireClientAccess(appt.clientId, { entity: "session_ratings", entityId: id, action: "update", detail });
  } catch (err) {
    if (err instanceof UnauthenticatedError || err instanceof ForbiddenError) return { ok: false, error: "We couldn't find that session." } as const;
    throw err;
  }
  return { ok: true, appt, clientId: actor.clientId } as const;
}

export async function submitRating(_prev: RatingFormState, fd: FormData): Promise<RatingFormState> {
  const found = await ownAppointment(str(fd, "appointmentId"), "rated own session");
  if (!found.ok) return { status: "error", message: found.error };
  const { appt, clientId } = found;

  const parsed = parseRating({
    stars: str(fd, "stars"),
    comment: str(fd, "comment").slice(0, 4000),
    share: fd.get("share") === "on",
    nameStyle: str(fd, "nameStyle"),
    consent: fd.get("consent") === "on",
  });
  if (!parsed.ok) return { status: "error", message: "Please check the highlighted parts.", errors: parsed.errors };

  const db = getDb();
  const now = new Date();
  const [existing] = await db.select().from(sessionRatings).where(eq(sessionRatings.appointmentId, appt.id)).limit(1);
  const window = canRate(appt, now);
  if (existing) {
    if (!canEdit(existing.status as ReviewStatus, existing.declineReason, window.ok)) {
      return { status: "error", message: "This rating can't be changed now." };
    }
  } else if (!window.ok) {
    return { status: "error", message: window.reason };
  }

  const { stars, comment, share, nameStyle } = parsed.value;
  const { flags, needsAttention } = reviewFlags(comment);

  let shown: string | null = null;
  if (share && nameStyle) {
    const [me] = await db
      .select({ preferredName: clients.preferredName, legalName: clients.legalName })
      .from(clients)
      .where(eq(clients.id, clientId))
      .limit(1);
    shown = publicName(nameStyle, me?.preferredName ?? "", me?.legalName);
  }

  const values = {
    stars,
    comment,
    status: (share ? "pending" : "private") as ReviewStatus,
    nameStyle: share ? nameStyle : null,
    publicName: shown,
    consentAt: share ? now : null,
    consentPolicyVersion: share ? REVIEW_POLICY_VERSION : null,
    needsAttention,
    flags,
    declineReason: null,
    moderatedBy: null,
    moderatedAt: null,
    publishedAt: null,
    withdrawnAt: null,
    updatedAt: now,
  };

  try {
    if (existing) {
      await db.update(sessionRatings).set(values).where(eq(sessionRatings.id, existing.id));
    } else {
      await db
        .insert(sessionRatings)
        .values({ ...values, appointmentId: appt.id, clientId, practitionerId: appt.practitionerId, kind: appt.kind, sessionAt: appt.startsAt })
        .onConflictDoNothing({ target: sessionRatings.appointmentId });
    }
  } catch (err) {
    console.error("[ratings] not saved", errorName(err));
    return { status: "error", message: "We couldn't save your rating just now. Please try again." };
  }

  if (share || needsAttention) {
    try {
      const email = ratingNotice({ needsAttention });
      const r = await sendEmail({ to: process.env.ENQUIRY_TO_EMAIL ?? brand.email, subject: email.subject, text: email.text, html: email.html });
      if (!r.ok) console.error("[ratings] notice not sent", r.reason);
    } catch (err) {
      console.error("[ratings] notice failed", err);
    }
  }

  revalidateRatings();
  return { status: "ok", message: ratingThanks(share, needsAttention) };
}

/** The client takes their review off the website, or stops it going on. Their rating stays with the team. */
export async function withdrawReview(_prev: RatingFormState, fd: FormData): Promise<RatingFormState> {
  const found = await ownAppointment(str(fd, "appointmentId"), "withdrew own review");
  if (!found.ok) return { status: "error", message: found.error };

  const db = getDb();
  const [row] = await db.select().from(sessionRatings).where(eq(sessionRatings.appointmentId, found.appt.id)).limit(1);
  const next = row ? afterWithdraw(row.status as ReviewStatus) : null;
  if (!row || !next) return { status: "error", message: "There's nothing on the website to remove." };

  const now = new Date();
  await db
    .update(sessionRatings)
    .set({ status: next, withdrawnAt: next === "withdrawn" ? now : null, consentAt: null, publicName: null, nameStyle: null, updatedAt: now })
    .where(and(eq(sessionRatings.id, row.id), eq(sessionRatings.status, row.status)));

  revalidateRatings();
  return {
    status: "ok",
    message: next === "withdrawn" ? "Removed. It isn't on our website any more." : "Done. It won't go on our website.",
  };
}

/** The founder or an admin publishes a review, holds it back, or takes it down, with a reason. */
export async function moderateReview(_prev: RatingFormState, fd: FormData): Promise<RatingFormState> {
  const id = str(fd, "ratingId");
  const decision = str(fd, "decision") as Decision;
  const reason = str(fd, "reason");
  if (!UUID.test(id) || !["publish", "decline", "unpublish"].includes(decision)) {
    return { status: "error", message: "Choose what to do with the review." };
  }
  if (decision !== "publish" && !isDeclineReason(reason)) {
    return { status: "error", message: "Choose the reason it can't be published." };
  }

  let actor;
  try {
    actor = await requireCapability("review:moderate", {
      entity: "session_ratings",
      entityId: id,
      action: "update",
      detail: decision === "publish" ? "published a client review" : `${decision === "unpublish" ? "took down" : "held back"} a client review: ${reason}`,
    });
  } catch (err) {
    if (err instanceof UnauthenticatedError) return { status: "error", message: "Your session has expired. Please sign in again." };
    if (err instanceof ForbiddenError) return { status: "error", message: err.message };
    throw err;
  }

  const db = getDb();
  const [row] = await db.select().from(sessionRatings).where(eq(sessionRatings.id, id)).limit(1);
  if (!row) return { status: "error", message: "That review no longer exists." };
  if (!allowedDecisions(row.status as ReviewStatus).includes(decision)) {
    return { status: "error", message: "The client has changed this review since the page loaded. Please refresh." };
  }

  const now = new Date();
  const updated = await db
    .update(sessionRatings)
    .set(
      decision === "publish"
        ? { status: "published", declineReason: null, moderatedBy: actor.userId, moderatedAt: now, publishedAt: now, updatedAt: now }
        : { status: "declined", declineReason: reason, moderatedBy: actor.userId, moderatedAt: now, updatedAt: now }
    )
    // Only if nothing changed in between: the client may have withdrawn it a moment ago.
    .where(and(eq(sessionRatings.id, id), eq(sessionRatings.status, row.status), eq(sessionRatings.updatedAt, row.updatedAt)))
    .returning({ id: sessionRatings.id });
  if (!updated.length) return { status: "error", message: "The client has changed this review since the page loaded. Please refresh." };

  revalidateRatings();
  return {
    status: "ok",
    message:
      decision === "publish"
        ? "Published. It's on the reviews page now."
        : `${decision === "unpublish" ? "Taken down" : "Held back"}. The client sees why: “${isDeclineReason(reason) ? DECLINE_REASONS[reason].label : reason}”.`,
  };
}
