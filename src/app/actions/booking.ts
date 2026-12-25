"use server";

import { revalidatePath } from "next/cache";
import { and, eq, gte, inArray, isNull, ne, or } from "drizzle-orm";
import { getDb } from "@/db";
import {
  appointments,
  availabilityExceptions,
  availabilityRules,
  practitionerSettings,
  users,
} from "@/db/schema";
import { getCurrentActor } from "@/lib/session";
import { requireCapability } from "@/lib/guard";
import { recordAudit } from "@/lib/audit";
import { ForbiddenError, STAFF_ROLES, UnauthenticatedError } from "@/lib/authz";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { INITIAL_REVIEW, INTRO_MINUTES, isOverlapViolation, kindFor } from "@/lib/allocation";
import {
  bookingRequiresPayment,
  canBookIntroChat,
  getSessionGate,
  nextBookingKind,
  notifyClient,
  notifyPractitioner,
  placeBooking,
  releaseSession,
  reserveSession,
} from "@/lib/booking-engine";
import { appointmentCancelled, bookingConfirmation } from "@/lib/email-templates";
import { getOnboardingState } from "@/lib/onboarding";
import { clashingRule, DAY_NAMES } from "@/lib/availability-view";
import type { BookingState } from "@/lib/booking-state";
import { linkProblem, providerFrom, providerLabel, roomForBooking, type Provider } from "@/lib/meet/rules";
import { hasRoom, meetingFollowsAppointment, prepareMeeting, thrivMeetConfigured, thrivMeetForNewBooking } from "@/lib/meet/server";

function str(fd: FormData, name: string) {
  const v = fd.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function guardMessage(err: unknown): BookingState | null {
  if (err instanceof UnauthenticatedError) {
    return { status: "error", message: "Your session has expired. Please sign in again." };
  }
  if (err instanceof ForbiddenError) {
    // Defaults to "You do not have permission to do that."
    return { status: "error", message: err.message };
  }
  return null;
}

function revalidateDiaries() {
  revalidatePath("/admin/appointments");
  revalidatePath("/admin/availability");
  revalidatePath("/portal");
  revalidatePath("/portal/appointments");
  revalidatePath("/portal/book");
}

/**
 * Book a session from credit the client already holds.
 *
 * The client picks a time, and a practitioner or "first available"; with
 * first available the service picks who takes it (see `placeBooking`). A
 * session is taken from the client's package first and given back if the
 * booking cannot be placed. The database's no-overlap rule is the final word
 * on double booking, so a race between two clients ends in a refusal rather
 * than two people in one session.
 *
 * The initial consultation is paid as it is booked (`startBookingCheckout`),
 * so it can only be booked here with credit bought for it earlier.
 */
export async function bookAppointment(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const actor = await getCurrentActor();
  if (!actor) return { status: "error", message: "Please sign in to book." };
  // Registration finished, including the 18+ gate and every consent: the page
  // checks this too, but a form can be posted without the page.
  const onboarding = await getOnboardingState(actor.userId);
  if (onboarding.step !== "complete" || !onboarding.clientId) {
    return { status: "error", message: "Please finish registering first." };
  }
  const clientId = onboarding.clientId;

  const startsAt = new Date(str(formData, "startsAt"));
  if (Number.isNaN(startsAt.getTime())) {
    return { status: "error", message: "That appointment time wasn't valid." };
  }
  const practitionerId = str(formData, "practitionerId") || null;

  const now = new Date();
  const booking = await nextBookingKind(clientId);
  // Ongoing sessions open only once the practitioner records Suitable after
  // the initial consultation (IT handover §13.1); never automatically.
  if (booking === "session") {
    const gate = await getSessionGate(clientId);
    if (!gate.open) return { status: "error", message: gate.message };
  }
  const packageId = await reserveSession(clientId, booking, now);
  if (!packageId && booking === "review") {
    return {
      status: "error",
      message: `Your ${INITIAL_REVIEW} is paid for as you book it. Please choose a time again and pay securely.`,
    };
  }
  if (!packageId && bookingRequiresPayment()) {
    return { status: "error", message: "Please buy a session before booking — you can do that under Buy sessions." };
  }

  const placed = await placeBooking({
    clientId,
    startsAt,
    kind: kindFor(booking),
    packageId,
    onlyPractitionerId: practitionerId,
    now,
  });
  if (!placed.ok) {
    if (packageId) await releaseSession(packageId);
    return { status: "error", message: placed.message };
  }

  await recordAudit({
    actorId: actor.userId,
    action: "create",
    entity: "appointments",
    entityId: placed.appointmentId,
    subjectClientId: clientId,
    detail: `booked ${startsAt.toISOString()}${packageId ? "" : " (no prepaid session)"}`,
  });

  await Promise.all([
    notifyClient(placed.appointmentId, clientId, bookingConfirmation(startsAt), "booking_confirmation"),
    notifyPractitioner(placed.practitionerId, "booked", startsAt),
  ]);

  revalidateDiaries();
  return {
    status: "ok",
    message: "Your session is booked. You'll find it, with your joining link, under Appointments.",
  };
}

/**
 * Book the free 20-minute introductory chat (Patience, December 2026).
 *
 * Once per client, before their paid initial consultation, and never paid
 * for: no package is used and nothing goes to Stripe. It is booked like any
 * other appointment, with a practitioner of the client's choice or the first
 * available, and gets the same confirmation, reminders and joining button.
 */
export async function bookIntroChat(_prev: BookingState, formData: FormData): Promise<BookingState> {
  const actor = await getCurrentActor();
  if (!actor) return { status: "error", message: "Please sign in to book." };
  // Registration finished, including the 18+ gate and every consent.
  const onboarding = await getOnboardingState(actor.userId);
  if (onboarding.step !== "complete" || !onboarding.clientId) {
    return { status: "error", message: "Please finish registering first." };
  }
  const clientId = onboarding.clientId;

  const startsAt = new Date(str(formData, "startsAt"));
  if (Number.isNaN(startsAt.getTime())) return { status: "error", message: "That appointment time wasn't valid." };
  const practitionerId = str(formData, "practitionerId") || null;

  if (!(await canBookIntroChat(clientId))) {
    return { status: "error", message: "The free introductory chat is one per person, before your first paid consultation." };
  }

  const placed = await placeBooking({ clientId, startsAt, kind: "intro", packageId: null, onlyPractitionerId: practitionerId });
  if (!placed.ok) return { status: "error", message: placed.message };

  await recordAudit({
    actorId: actor.userId,
    action: "create",
    entity: "appointments",
    entityId: placed.appointmentId,
    subjectClientId: clientId,
    detail: `booked free introductory chat ${startsAt.toISOString()}`,
  });

  await Promise.all([
    notifyClient(placed.appointmentId, clientId, bookingConfirmation(startsAt, INTRO_MINUTES), "booking_confirmation"),
    notifyPractitioner(placed.practitionerId, "booked", startsAt),
  ]);

  revalidateDiaries();
  return { status: "ok", message: "Your free introductory chat is booked. You'll find it, with your joining link, under Appointments." };
}

/**
 * Close an appointment: completed, cancelled or a no-show.
 *
 * Only a still-booked appointment can change, and it changes once. That is
 * what stops a session being handed back to a package twice by pressing
 * Cancel twice, or by cancelling something already marked completed.
 */
export async function setAppointmentStatus(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const id = str(formData, "appointmentId");
  const status = str(formData, "status") as
    | "completed"
    | "cancelled_by_client"
    | "cancelled_by_service"
    | "no_show";
  const reason = str(formData, "reason");

  const allowed = ["completed", "cancelled_by_client", "cancelled_by_service", "no_show"];
  if (!id || !allowed.includes(status)) {
    return { status: "error", message: "That wasn't a valid change." };
  }

  try {
    await requireCapability("appointment:manage:any", {
      entity: "appointments",
      entityId: id,
      action: "update",
      detail: `set status to ${status}`,
    });
  } catch (err) {
    const mapped = guardMessage(err);
    if (mapped) return mapped;
    throw err;
  }

  const isCancellation = status.startsWith("cancelled");
  const now = new Date();

  const [appt] = await getDb()
    .update(appointments)
    .set({
      status,
      cancelledAt: isCancellation ? now : null,
      cancellationReason: isCancellation ? reason || null : null,
      attendedAt: status === "completed" ? now : null,
      // A no-show uses the session; a cancellation gives it back below.
      chargedToPackage: status === "no_show",
      updatedAt: now,
    })
    .where(and(eq(appointments.id, id), eq(appointments.status, "scheduled")))
    .returning();

  if (!appt) return { status: "error", message: "This appointment has already been closed." };
  await meetingFollowsAppointment(appt.id);

  if (isCancellation) {
    if (appt.packageId) await releaseSession(appt.packageId);
    if (appt.startsAt > now) {
      await notifyClient(
        appt.id,
        appt.clientId,
        appointmentCancelled(appt.startsAt, { by: status === "cancelled_by_service" ? "service" : "client" }),
        "cancellation"
      );
    }
  }

  revalidateDiaries();
  return { status: "ok", message: "Appointment updated." };
}

/**
 * Stop a late cancellation or missed session counting as used.
 *
 * The notice rule is applied with discretion: illness, an emergency or it
 * not being safe to attend are reasons not to count a session, and the client
 * is never asked for evidence. The session goes back to the package it came
 * from. The record says only that circumstances were taken into account.
 */
export async function returnSession(_prev: BookingState, formData: FormData): Promise<BookingState> {
  const id = str(formData, "appointmentId");
  if (!id) return { status: "error", message: "Missing appointment." };

  let actorId: string;
  try {
    ({ userId: actorId } = await requireCapability("appointment:manage:any", {
      entity: "appointments",
      entityId: id,
      action: "update",
      detail: "returned a counted session",
    }));
  } catch (err) {
    const mapped = guardMessage(err);
    if (mapped) return mapped;
    throw err;
  }

  // Conditional on still being counted, so pressing twice returns it once.
  const [appt] = await getDb()
    .update(appointments)
    .set({ chargedToPackage: false, updatedAt: new Date() })
    .where(
      and(
        eq(appointments.id, id),
        eq(appointments.chargedToPackage, true),
        inArray(appointments.status, ["cancelled_by_client", "no_show"])
      )
    )
    .returning({ clientId: appointments.clientId, packageId: appointments.packageId });

  if (!appt) return { status: "error", message: "This session is not counted as used." };
  if (appt.packageId) await releaseSession(appt.packageId);

  await recordAudit({
    actorId,
    action: "update",
    entity: "appointments",
    entityId: id,
    subjectClientId: appt.clientId,
    detail: "session not counted: client circumstances",
  });

  revalidateDiaries();
  return {
    status: "ok",
    message: appt.packageId ? "Session returned to the client's account." : "No longer counted.",
  };
}

/**
 * Give a booked session to a different practitioner.
 *
 * If the new practitioner already has a session at that time the database
 * refuses, and the screen says so. A joining link that was only the old
 * practitioner's default room follows the session to the new one's room; a
 * link someone set by hand is left alone. A ThrivMeet session stays on
 * ThrivMeet, at the same address, with the new practitioner as its host.
 */
export async function reassignAppointment(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const id = str(formData, "appointmentId");
  const practitionerId = str(formData, "practitionerId");
  if (!id || !practitionerId) return { status: "error", message: "Choose a practitioner." };

  try {
    await requireCapability("appointment:manage:any", {
      entity: "appointments",
      entityId: id,
      action: "update",
      detail: `reassigned to ${practitionerId}`,
    });
  } catch (err) {
    const mapped = guardMessage(err);
    if (mapped) return mapped;
    throw err;
  }

  const db = getDb();
  const [[appt], [target]] = await Promise.all([
    db.select().from(appointments).where(eq(appointments.id, id)).limit(1),
    db
      .select({ id: users.id, name: users.displayName, email: users.email })
      .from(users)
      .where(and(eq(users.id, practitionerId), inArray(users.role, STAFF_ROLES), eq(users.status, "active")))
      .limit(1),
  ]);
  if (!appt || appt.status !== "scheduled") {
    return { status: "error", message: "Only a booked appointment can be reassigned." };
  }
  if (!target) return { status: "error", message: "That person can't take appointments." };
  if (appt.practitionerId === target.id) return { status: "ok", message: "Already with them." };

  const settings = await db
    .select()
    .from(practitionerSettings)
    .where(inArray(practitionerSettings.userId, [appt.practitionerId, target.id]));
  const oldDefault = settings.find((s) => s.userId === appt.practitionerId)?.defaultMeetingLinkEncrypted ?? null;
  const theirs = settings.find((s) => s.userId === target.id);
  const newDefault = theirs?.defaultMeetingLinkEncrypted ?? null;
  const onThrivMeet = appt.provider === "thrivmeet";
  const followRoom = !appt.meetingLinkEncrypted || appt.meetingLinkEncrypted === oldDefault;
  const provider =
    onThrivMeet || !followRoom
      ? appt.provider
      : roomForBooking({ provider: theirs?.defaultProvider ?? "external_link", link: newDefault }, null, theirs?.defaultProvider === "thrivmeet" && (await thrivMeetForNewBooking(!!newDefault))).provider;

  try {
    await db
      .update(appointments)
      .set({
        practitionerId: target.id,
        provider,
        meetingLinkEncrypted: followRoom ? newDefault : appt.meetingLinkEncrypted,
        updatedAt: new Date(),
      })
      .where(and(eq(appointments.id, id), eq(appointments.status, "scheduled")));
  } catch (err) {
    if (isOverlapViolation(err)) {
      return { status: "error", message: `${target.name || target.email} already has a session at that time.` };
    }
    throw err;
  }

  if (provider === "thrivmeet") await prepareMeeting(id);
  await meetingFollowsAppointment(id);
  await notifyPractitioner(target.id, "assigned", appt.startsAt);

  revalidateDiaries();
  return {
    status: "ok",
    message: followRoom && !newDefault && !(provider === "thrivmeet" && thrivMeetConfigured())
      ? "Reassigned. They have no default meeting room yet, so add a joining link."
      : "Reassigned.",
  };
}

/** The provider and link in a room form, checked against each other. `saved` is the link already there, if any. */
function readRoom(formData: FormData, savedEncrypted: string | null): { provider: Provider; link: string | null; encrypted: string | null } | BookingState {
  const provider = providerFrom(str(formData, "provider"));
  if (!provider) return { status: "error", message: "Choose where the session takes place." };
  if (provider === "thrivmeet" && !thrivMeetConfigured()) return { status: "error", message: "ThrivMeet isn't set up yet." };

  const pasted = str(formData, "meetingLink");
  const removing = formData.get("removeLink") === "on" && !pasted;
  let link = pasted || null;
  if (!link && !removing && savedEncrypted) {
    try {
      link = decryptSecret(savedEncrypted);
    } catch {
      link = null;
    }
  }
  // Removing the link is allowed for any provider: "to be arranged".
  const problem = removing ? null : link ? linkProblem(provider, link) : provider === "thrivmeet" ? null : "Please paste the joining link.";
  if (problem) return { status: "error", message: problem };
  return { provider, link, encrypted: pasted ? encryptSecret(pasted) : link ? savedEncrypted : null };
}

/**
 * Where a session takes place, and its joining link.
 *
 * Links are encrypted at rest and only ever rendered inside the authenticated
 * portal. They are never put in an email: for someone whose inbox may be
 * monitored, a joining link is a safety risk rather than a convenience. A
 * ThrivMeet session needs none; one saved with it is the room to fall back on.
 */
export async function setMeetingRoom(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const id = str(formData, "appointmentId");
  if (!id) return { status: "error", message: "Missing appointment." };

  try {
    await requireCapability("appointment:manage:any", {
      entity: "appointments",
      entityId: id,
      action: "update",
      detail: "set where the session takes place",
    });
  } catch (err) {
    const mapped = guardMessage(err);
    if (mapped) return mapped;
    throw err;
  }

  const db = getDb();
  const [appt] = await db.select({ saved: appointments.meetingLinkEncrypted }).from(appointments).where(eq(appointments.id, id)).limit(1);
  if (!appt) return { status: "error", message: "Missing appointment." };
  const room = readRoom(formData, appt.saved);
  if (isState(room)) return room;

  const [changed] = await db
    .update(appointments)
    .set({ provider: room.provider, meetingLinkEncrypted: room.encrypted, updatedAt: new Date() })
    .where(and(eq(appointments.id, id), eq(appointments.status, "scheduled")))
    .returning({ id: appointments.id });
  if (!changed) return { status: "error", message: "Only a booked appointment can be changed." };

  if (room.provider === "thrivmeet") await prepareMeeting(id);
  // Anyone already in a ThrivMeet room that this session has left is put out.
  await meetingFollowsAppointment(id);

  revalidateDiaries();
  return {
    status: "ok",
    message: room.provider === "thrivmeet" ? "This session is on ThrivMeet." : room.encrypted ? `Saved. This session is on ${room.provider === "external_link" ? "the link you gave" : providerLabel(room.provider)}.` : "Joining link removed.",
  };
}

/* ------------------------------------------------------------ availability */

type AvailabilityAudit = { entity: string; entityId?: string; action: "create" | "update" | "delete"; detail: string };

/**
 * Whose calendar an availability change is for.
 *
 * A practitioner manages their own. Changing someone else's needs
 * `availability:manage:any`, and is audited as such — that is how the owner
 * allocates hours across the team without everyone being able to edit
 * everyone else's diary.
 */
async function calendarOwner(requested: string, audit: AvailabilityAudit): Promise<string> {
  const actor = await requireCapability("availability:manage", audit);
  if (!requested || requested === actor.userId) return actor.userId;

  await requireCapability("availability:manage:any", { ...audit, detail: `${audit.detail} (for ${requested})` });
  const [staff] = await getDb()
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, requested), inArray(users.role, STAFF_ROLES), eq(users.status, "active")))
    .limit(1);
  if (!staff) throw new ForbiddenError("That person can't take appointments.");
  return staff.id;
}

/** Run a guard, turning a refusal into a message for the form. */
async function guarded<T>(fn: () => Promise<T>): Promise<T | BookingState> {
  try {
    return await fn();
  } catch (err) {
    const mapped = guardMessage(err);
    if (mapped) return mapped;
    throw err;
  }
}

function isState(v: unknown): v is BookingState {
  return !!v && typeof v === "object" && "status" in v && "message" in v;
}

/** "18:30", as a time input sends it. */
const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
/** A day that exists: "2026-02-30" is not one. */
const isDate = (v: string) => {
  const d = new Date(`${v}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};

const NO_ROOM = "There is no meeting room set yet, so please choose one on this page too, or clients will have nowhere to join.";

/** Add a weekly availability window. */
export async function addAvailabilityRule(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const dayOfWeek = Number(str(formData, "dayOfWeek"));
  const startTime = str(formData, "startTime");
  const endTime = str(formData, "endTime");

  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    return { status: "error", message: "Please choose a day." };
  }
  if (!isTime(startTime) || !isTime(endTime) || endTime <= startTime) {
    return { status: "error", message: "The end time must be after the start time." };
  }

  const owner = await guarded(() =>
    calendarOwner(str(formData, "practitionerId"), {
      entity: "availability_rules",
      action: "create",
      detail: `added availability: day ${dayOfWeek} ${startTime}-${endTime}`,
    })
  );
  if (isState(owner)) return owner;

  const db = getDb();
  const [set, [settings]] = await Promise.all([
    db.select().from(availabilityRules).where(eq(availabilityRules.practitionerId, owner)),
    db.select().from(practitionerSettings).where(eq(practitionerSettings.userId, owner)).limit(1),
  ]);
  const clash = clashingRule(set, { dayOfWeek, startTime, endTime });
  if (clash) {
    return {
      status: "error",
      message: `${DAY_NAMES[dayOfWeek]} already has ${clash.startTime.slice(0, 5)} to ${clash.endTime.slice(0, 5)}, and these hours overlap it. Remove those first, or choose times that don't overlap.`,
    };
  }

  await db.insert(availabilityRules).values({
    practitionerId: owner,
    dayOfWeek,
    startTime,
    endTime,
    timezone: "Europe/London",
  });

  revalidateDiaries();
  const room = hasRoom({ provider: settings?.defaultProvider ?? "external_link", meetingLinkEncrypted: settings?.defaultMeetingLinkEncrypted ?? null });
  return { status: "ok", message: room ? "Availability added." : `Availability added. ${NO_ROOM}` };
}

export async function removeAvailabilityRule(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const id = str(formData, "ruleId");
  if (!id) return { status: "error", message: "Missing rule." };

  const [rule] = await getDb().select().from(availabilityRules).where(eq(availabilityRules.id, id)).limit(1);
  if (!rule) return { status: "error", message: "That window has already gone." };

  const owner = await guarded(() =>
    calendarOwner(rule.practitionerId, {
      entity: "availability_rules",
      entityId: id,
      action: "delete",
      detail: "removed an availability window",
    })
  );
  if (isState(owner)) return owner;

  await getDb()
    .delete(availabilityRules)
    .where(and(eq(availabilityRules.id, id), eq(availabilityRules.practitionerId, owner)));
  revalidateDiaries();
  return { status: "ok", message: "Availability removed." };
}

/**
 * Block a date or part of one, or open extra hours on a date.
 *
 * `kind=open` adds hours outside the weekly pattern ("add more appointment
 * days and times"); anything else blocks time.
 */
export async function addAvailabilityException(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const open = str(formData, "kind") === "open";
  const date = str(formData, "date");
  const reason = str(formData, "reason");
  const startTime = str(formData, "startTime");
  const endTime = str(formData, "endTime");

  if (!isDate(date)) return { status: "error", message: "Please choose a date." };
  if ([startTime, endTime].some((t) => t && !isTime(t))) return { status: "error", message: "Please check the times." };
  if (open && (!startTime || !endTime)) {
    return { status: "error", message: "Please give the hours you're opening." };
  }
  if (startTime && endTime && endTime <= startTime) {
    return { status: "error", message: "The end time must be after the start time." };
  }

  const owner = await guarded(() =>
    calendarOwner(str(formData, "practitionerId"), {
      entity: "availability_exceptions",
      action: "create",
      detail: open ? `opened ${date} ${startTime}-${endTime}` : `blocked ${date}`,
    })
  );
  if (isState(owner)) return owner;

  await getDb().insert(availabilityExceptions).values({
    practitionerId: owner,
    date,
    blocked: !open,
    startTime: startTime || null,
    endTime: endTime || null,
    reason: reason || null,
  });

  revalidateDiaries();
  return { status: "ok", message: open ? "Extra hours opened." : "Time blocked." };
}

export async function removeAvailabilityException(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const id = str(formData, "exceptionId");
  if (!id) return { status: "error", message: "Missing entry." };

  const [entry] = await getDb()
    .select()
    .from(availabilityExceptions)
    .where(eq(availabilityExceptions.id, id))
    .limit(1);
  if (!entry) return { status: "error", message: "That entry has already gone." };

  const owner = await guarded(() =>
    calendarOwner(entry.practitionerId, {
      entity: "availability_exceptions",
      entityId: id,
      action: "delete",
      detail: `removed ${entry.blocked ? "blocked time" : "extra hours"} on ${entry.date}`,
    })
  );
  if (isState(owner)) return owner;

  await getDb()
    .delete(availabilityExceptions)
    .where(and(eq(availabilityExceptions.id, id), eq(availabilityExceptions.practitionerId, owner)));
  revalidateDiaries();
  return { status: "ok", message: "Removed." };
}

/**
 * Where this practitioner's sessions take place.
 *
 * Used for every new booking with them, and for any of their upcoming sessions
 * that have no link yet, so clients always find somewhere to join in their
 * account. Sessions already booked move too only if they ask for that, and even
 * then not ones somebody put somewhere else by hand.
 */
export async function setDefaultRoom(
  _prev: BookingState,
  formData: FormData
): Promise<BookingState> {
  const owner = await guarded(() =>
    calendarOwner(str(formData, "practitionerId"), {
      entity: "practitioner_settings",
      action: "update",
      detail: "set default meeting room",
    })
  );
  if (isState(owner)) return owner;

  const db = getDb();
  const [before] = await db.select().from(practitionerSettings).where(eq(practitionerSettings.userId, owner)).limit(1);
  const oldLink = before?.defaultMeetingLinkEncrypted ?? null;
  const room = readRoom(formData, oldLink);
  if (isState(room)) return room;

  const now = new Date();
  const values = { defaultProvider: room.provider, defaultMeetingLinkEncrypted: room.encrypted, updatedAt: now };
  await db
    .insert(practitionerSettings)
    .values({ userId: owner, ...values })
    .onConflictDoUpdate({ target: practitionerSettings.userId, set: values });

  const theirs = and(eq(appointments.practitionerId, owner), eq(appointments.status, "scheduled"), gte(appointments.startsAt, now));
  const usedDefault = oldLink ? or(isNull(appointments.meetingLinkEncrypted), eq(appointments.meetingLinkEncrypted, oldLink)) : isNull(appointments.meetingLinkEncrypted);
  const changed =
    formData.get("moveBooked") === "on"
      ? await db
          .update(appointments)
          .set({ provider: room.provider, meetingLinkEncrypted: room.encrypted, updatedAt: now })
          .where(and(theirs, usedDefault))
          .returning({ id: appointments.id })
      : room.encrypted || room.provider === "thrivmeet"
        ? await db
            .update(appointments)
            .set({ provider: room.provider, meetingLinkEncrypted: room.encrypted, updatedAt: now })
            // Nowhere to meet yet: no link, and not on ThrivMeet.
            .where(and(theirs, isNull(appointments.meetingLinkEncrypted), ne(appointments.provider, "thrivmeet")))
            .returning({ id: appointments.id })
        : [];
  for (const { id } of changed) await meetingFollowsAppointment(id);

  revalidateDiaries();
  const n = changed.length;
  return {
    status: "ok",
    message: `${room.encrypted || room.provider === "thrivmeet" ? `New bookings will use ${room.provider === "external_link" ? "this room" : providerLabel(room.provider)}` : "Default meeting room removed"}${n ? `, and ${n} upcoming session${n === 1 ? "" : "s"} changed too` : ""}.`,
  };
}
