import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { getDb } from "@/db/client";
import {
  appointments,
  clients,
  meetingAttendance,
  meetingCheckins,
  meetingEngineChanges,
  meetingFailures,
  meetingFeedback,
  meetingInvitations,
  meetingNotes,
  meetingParticipants,
  meetingPeers,
  meetings,
  meetingSettings,
  meetingWebhookEvents,
  sessionNotes,
  users,
} from "@/db/schema";
import { can, isStaff, type Actor } from "@/lib/authz";
import { decryptSecret, encryptSecret } from "@/lib/crypto-core";
import { DirectRooms, relayedOnly, type Incoming, type Outgoing } from "./direct";
import { CAN, MOST_MOVES, chooseEngine, enginesReady, moveProblem, otherEngine, HEALTHY, type Engine, type Health, type Ready } from "./engines";
import { hashSecret, isPublicId, newMediaKey, newPublicId, newRoomName, newSecret, stableUuid } from "./ids";
import { roomPass, type LiveKitConfig, type Rooms } from "./livekit";
import { passSeconds, type IceServer, type Relay } from "./turn";
import {
  DEFAULT_SETTINGS,
  WAITING_STALE_MS,
  allowed,
  isHostRole,
  isWaitingNow,
  mayActOn,
  mayDo,
  mayEnterRoom,
  meetingPhase,
  meetingWindow,
  onEntry,
  plannedEnd,
  type Admission,
  type HostAction,
  type MeetingRole,
  type Phase,
  type Settings,
  type Timing,
} from "./rules";

/**
 * ThrivMeet's server side: the one way into a meeting.
 *
 * Every call starts by working out, from scratch, who is asking and what they
 * are to this meeting. Nothing the browser says about itself is believed: not
 * its role, not that it was admitted, not which person it is.
 *
 * Knows nothing of requests or cookies (./server does), so the tests run it
 * against a real database with a pretend LiveKit.
 */

export type Db = ReturnType<typeof getDb>;
export type Caller = { actor: Actor | null; guestSecret: string | null };

export type AuditEvent = {
  actorId: string | null;
  action: "view" | "create" | "update" | "delete" | "permission_denied";
  entity: string;
  entityId: string;
  subjectClientId: string | null;
  detail: string;
};

export type Deps = {
  db: Db;
  /** Null when LiveKit isn't set up. */
  config: LiveKitConfig | null;
  rooms: Rooms | null;
  /** Cloudflare's relay, for direct calls. Null when it isn't set up. */
  relay?: Relay | null;
  /** How both engines have been doing, for choosing between them. */
  health?: (settings: Settings, now: Date) => Promise<Health>;
  now?: () => Date;
  audit?: (e: AuditEvent) => Promise<void>;
  /** Tell the practitioner that someone is waiting and they aren't there. */
  notifyWaiting?: (o: { hostId: string; startsAt: Date }) => Promise<void>;
};

/** A refusal with words fit to show. `status` is the HTTP code to send. */
export class MeetError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "MeetError";
  }
}

const NOT_FOUND = () => new MeetError(404, "We couldn't find that meeting.");
const CLOSED: Record<Exclude<Phase, "open">, string> = {
  early: "This meeting isn't open yet.",
  ended: "This meeting has ended.",
  over: "This meeting's time has passed.",
  cancelled: "This appointment has been cancelled.",
};

const practitioner = alias(users, "practitioner");
const teamHost = alias(users, "team_host");

type MeetingRow = typeof meetings.$inferSelect;
type ParticipantRow = typeof meetingParticipants.$inferSelect;

type Context = {
  meeting: MeetingRow;
  timing: Timing;
  hostId: string;
  hostName: string | null;
  clientId: string | null;
  clientUserId: string | null;
  clientName: string | null;
  appointmentId: string | null;
  backupEncrypted: string | null;
  settings: Settings;
  phase: Phase;
};

type Viewer = { role: MeetingRole; userId: string | null; invitationId: string | null; row: ParticipantRow | null };

export type Person = { id: string; name: string; role: MeetingRole; hand: boolean; share: boolean; chat: boolean; staff: boolean };

/** Everything the meeting page is told. People who are waiting get only the first part. */
export type Snapshot =
  | { access: "none"; signedIn: boolean }
  | {
      access: "ok";
      kind: "session" | "team";
      role: MeetingRole;
      phase: Phase;
      admission: Admission | null;
      locked: boolean;
      startsAt: string;
      endsAt: string;
      opensAt: string;
      closesAt: string;
      now: string;
      /** For a client, their practitioner; for the practitioner, the client. */
      withName: string | null;
      /** False when neither engine is set up and switched on. */
      available: boolean;
      /** Which engine carries this meeting, once it has begun. Admitted people only. */
      engine: { name: Engine; version: number; canMove: boolean } | null;
      defaultQuality: "full" | "low";
      /** The video service's address, so the page can time a round trip to it. */
      media: string | null;
      /** When the first person came in. Admitted people only. */
      startedAt: string | null;
      /** The session is now on Zoom, Google Meet or another link. */
      moved: boolean;
      backup: string | null;
      e2ee: boolean;
      me: { id: string; share: boolean; chat: boolean; hand: boolean } | null;
      /** Admitted people only. */
      people?: Person[];
      /** Hosts only. */
      host?: {
        waiting: { id: string; name: string; role: MeetingRole; since: string }[];
        guests: { id: string; name: string; opened: boolean }[];
        chatEnabled: boolean;
        shareEnabled: boolean;
        hasCheckin: boolean;
        canReopen: boolean;
        guestsAllowed: boolean;
        clientId: string | null;
        appointmentId: string | null;
        /** When their next session starts, so running over is a choice. */
        nextAt: string | null;
      };
    };

/** What a browser needs to connect, for whichever engine the meeting is on. */
export type Pass =
  | { engine: "livekit"; version: number; identity: string; url: string; token: string; e2eeKey: string | null }
  | {
      engine: "direct";
      version: number;
      identity: string;
      /** This visit. Messages for an earlier one are never delivered. */
      connection: string;
      /** The host's browser makes the first offer, and wins if both make one at once. */
      lead: boolean;
      ice: IceServer[];
      /** Only relayed routes, so neither learns the other's internet address. */
      relayOnly: boolean;
      /** Seconds until the relay pass runs out. */
      lasts: number;
    };

/** The answer to a direct call's regular question. */
export type Sync =
  | { state: "ok"; version: number; changes: number; peer: { id: string; connection: string; quiet: boolean } | null; signals: Incoming[]; dropped: boolean }
  /** The meeting has moved to the other engine; this connection has gone; or they joined again somewhere else. */
  | { state: "moved" | "gone" | "elsewhere" };

export type Measured = {
  joinMs?: number; reconnects?: number; reconnectMs?: number; packetLoss?: number; rttMs?: number; receivedMb?: number; sentMb?: number;
  jitterMs?: number; firstAudioMs?: number; firstVideoMs?: number; freezes?: number; droppedFrames?: number; route?: "direct" | "relay"; browser?: string;
};

export const CHECKIN_LIMIT = 1000;
export const NOTES_LIMIT = 20_000;
export type Checkin = { privateSpace: "yes" | "partly" | "no" | null; text: string };

/** The same person, no longer let in. */
const outside = <T extends { role: MeetingRole; admission: Admission }>(p: T): T => ({ ...p, role: "guest", admission: p.admission === "admitted" ? "removed" : p.admission });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A name to show: one line, no control characters, not too long. */
export const cleanLabel = (s: string) => s.replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export async function readSettings(db: Db): Promise<Settings> {
  const [row] = await db.select().from(meetingSettings).where(eq(meetingSettings.id, 1)).limit(1);
  return row ?? DEFAULT_SETTINGS;
}

/**
 * The meeting for an appointment, made the first time anything asks.
 *
 * Retries and simultaneous requests all get the same one: the database allows
 * an appointment a single meeting, so a second insert does nothing.
 */
export async function ensureMeeting(db: Db, appointmentId: string, e2ee = true): Promise<{ id: string; publicId: string }> {
  const find = () => db.select({ id: meetings.id, publicId: meetings.publicId }).from(meetings).where(eq(meetings.appointmentId, appointmentId)).limit(1);
  const [existing] = await find();
  if (existing) return existing;
  const { shareDefault, chatDefault } = await readSettings(db);
  const [made] = await db
    .insert(meetings)
    .values({ publicId: newPublicId(), roomName: newRoomName(), appointmentId, e2ee, e2eeKeyEncrypted: encryptSecret(newMediaKey()), shareEnabled: shareDefault, chatEnabled: chatDefault })
    .onConflictDoNothing({ target: meetings.appointmentId })
    .returning({ id: meetings.id, publicId: meetings.publicId });
  if (made) return made;
  return (await find())[0];
}

export class MeetService {
  private readonly db: Db;
  private readonly direct: DirectRooms;
  constructor(private readonly deps: Deps) {
    this.db = deps.db;
    this.direct = new DirectRooms(deps.db, deps.relay ?? null, () => this.now());
  }

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  private audit(ctx: Context, actorId: string | null, action: AuditEvent["action"], detail: string) {
    return this.deps.audit?.({ actorId, action, entity: "meetings", entityId: ctx.meeting.id, subjectClientId: ctx.clientId, detail });
  }

  /** The room this meeting is really in. */
  private roomsOf(m: { engine: Engine | null; startedAt: Date | null }): Rooms | null {
    return m.engine === "direct" ? this.direct : this.deps.rooms;
  }

  /** The engine as it is this moment: the meeting may have moved since `ctx` was read. */
  private async engineNow(ctx: Context): Promise<{ engine: Engine | null; startedAt: Date | null }> {
    const [m] = await this.db.select({ engine: meetings.engine, startedAt: meetings.startedAt }).from(meetings).where(eq(meetings.id, ctx.meeting.id)).limit(1);
    return m ?? ctx.meeting;
  }

  /** LiveKit being slow or away must not undo a decision already saved here. */
  private async tryRoom(m: { engine: Engine | null; startedAt: Date | null }, what: string, fn: (rooms: Rooms) => Promise<unknown>): Promise<void> {
    const rooms = this.roomsOf(m);
    // Before anyone has come in there is nobody to tell, and no reason to wait for LiveKit.
    if (!rooms || (what === "nudge" && !m.engine && !m.startedAt)) return;
    try {
      await fn(rooms);
    } catch (err) {
      console.error(`[meet] ${what} failed`, err instanceof Error ? err.name : "error");
    }
  }

  /** For when the host has to know that it didn't happen. */
  private async mustRoom(m: { engine: Engine | null; startedAt: Date | null }, problem: string, fn: (rooms: Rooms) => Promise<unknown>): Promise<void> {
    const rooms = this.roomsOf(m);
    if (!rooms) return;
    try {
      await fn(rooms);
    } catch (err) {
      console.error("[meet] room change failed", err instanceof Error ? err.name : "error");
      throw new MeetError(502, problem);
    }
  }

  /* -------------------------------------------------------- who and what */

  private async load(where: ReturnType<typeof eq>): Promise<Context | null> {
    const [[row], settings] = await Promise.all([
      this.db
        .select({
          meeting: meetings,
          startsAt: appointments.startsAt,
          endsAt: appointments.endsAt,
          status: appointments.status,
          provider: appointments.provider,
          practitionerId: appointments.practitionerId,
          backupEncrypted: appointments.meetingLinkEncrypted,
          clientId: clients.id,
          clientUserId: clients.userId,
          clientName: clients.preferredName,
          practitionerName: practitioner.displayName,
          teamHostName: teamHost.displayName,
        })
        .from(meetings)
        .leftJoin(appointments, eq(appointments.id, meetings.appointmentId))
        .leftJoin(clients, eq(clients.id, appointments.clientId))
        .leftJoin(practitioner, eq(practitioner.id, appointments.practitionerId))
        .leftJoin(teamHost, eq(teamHost.id, meetings.hostId))
        .where(where)
        .limit(1),
      readSettings(this.db),
    ]);
    if (!row) return null;
    const m = row.meeting;
    const session = m.appointmentId !== null;
    const startsAt = session ? row.startsAt : m.startsAt;
    const endsAt = session ? row.endsAt : m.endsAt;
    const hostId = session ? row.practitionerId : m.hostId;
    if (!startsAt || !endsAt || !hostId) return null;
    // Moved to Zoom or Google Meet: this room is no longer where it happens.
    const status = session && row.provider !== "thrivmeet" ? "moved" : row.status;
    const timing: Timing = { startsAt, endsAt, extraMinutes: m.extraMinutes, appointmentStatus: session ? (status ?? "missing") : null, endedAt: m.endedAt };
    return {
      meeting: m,
      timing,
      hostId,
      hostName: session ? row.practitionerName : row.teamHostName,
      clientId: row.clientId,
      clientUserId: row.clientUserId,
      clientName: row.clientName,
      appointmentId: m.appointmentId,
      backupEncrypted: row.backupEncrypted,
      settings,
      phase: meetingPhase(timing, settings, this.now()),
    };
  }

  private async viewer(ctx: Context, caller: Caller): Promise<Viewer | null> {
    const actor = caller.actor?.status === "active" ? caller.actor : null;
    if (actor) {
      const [row = null] = await this.db
        .select()
        .from(meetingParticipants)
        .where(and(eq(meetingParticipants.meetingId, ctx.meeting.id), eq(meetingParticipants.userId, actor.userId)))
        .limit(1);
      const as = (role: MeetingRole): Viewer => ({ role, userId: actor.userId, invitationId: null, row });
      if (actor.userId === ctx.hostId && isStaff(actor)) return as("host");
      // It was their session and now it's a colleague's. They were let in as the
      // host, which counts for nothing from the moment they aren't.
      if (row?.role === "host") Object.assign(row, outside(row));
      if (ctx.clientUserId === actor.userId) return as("participant");
      if (isStaff(actor)) {
        // A colleague: only by the host's invitation to a client's session,
        // and always through the waiting room. A team call is open to the team.
        if (row?.role === "cohost") return as("cohost");
        if (!ctx.appointmentId) return as("participant");
        if (row) return as("guest");
      }
    }
    if (caller.guestSecret) {
      const [invitation] = await this.db
        .select()
        .from(meetingInvitations)
        .where(and(eq(meetingInvitations.meetingId, ctx.meeting.id), eq(meetingInvitations.claimHash, hashSecret(caller.guestSecret))))
        .limit(1);
      // The link expires; someone who used it in time may stay while the
      // meeting itself is open, including any extra time.
      if (invitation && !invitation.revokedAt) {
        const [row = null] = await this.db
          .select()
          .from(meetingParticipants)
          .where(and(eq(meetingParticipants.meetingId, ctx.meeting.id), eq(meetingParticipants.invitationId, invitation.id)))
          .limit(1);
        // A colleague used it while signed in, so it is theirs: their account lets them in, not this.
        if (row?.userId) return null;
        return { role: "guest", userId: null, invitationId: invitation.id, row };
      }
    }
    return null;
  }

  /** Both halves, or the same "couldn't find it" whether it doesn't exist or isn't theirs. */
  private async enterAs(publicId: string, caller: Caller): Promise<{ ctx: Context; viewer: Viewer }> {
    const ctx = isPublicId(publicId) ? await this.load(eq(meetings.publicId, publicId)) : null;
    const viewer = ctx && (await this.viewer(ctx, caller));
    if (!ctx || !viewer) throw NOT_FOUND();
    return { ctx, viewer };
  }

  private ready(ctx: Context): Ready {
    return enginesReady(ctx.settings, { livekit: !!this.deps.config && !!this.deps.rooms, direct: !!this.deps.relay });
  }

  private backup(ctx: Context): string | null {
    const link = decryptSecret(ctx.backupEncrypted);
    return link && /^https:\/\//i.test(link) ? link : null;
  }

  /* ------------------------------------------------------------ the page */

  async snapshot(publicId: string, caller: Caller): Promise<Snapshot> {
    const ctx = isPublicId(publicId) ? await this.load(eq(meetings.publicId, publicId)) : null;
    const viewer = ctx && (await this.viewer(ctx, caller));
    if (!ctx || !viewer) return { access: "none", signedIn: !!caller.actor };
    return this.describe(ctx, viewer);
  }

  private async describe(ctx: Context, viewer: Viewer): Promise<Snapshot> {
    const now = this.now();
    const { meeting: m, phase } = ctx;
    const { row, role } = viewer;
    const { opensAt, closesAt } = meetingWindow(ctx.timing, ctx.settings);
    const admission: Admission | null = role === "host" ? "admitted" : (row?.admission ?? null);
    const inside = mayEnterRoom(phase, { role, admission: admission ?? "waiting" });

    // The page asks every few seconds, which is how we know it is still there.
    if (row && (admission === "waiting" || role === "host") && now.getTime() - row.seenAt.getTime() > 4000) {
      await this.db.update(meetingParticipants).set({ seenAt: now }).where(eq(meetingParticipants.id, row.id));
    }

    const ready = this.ready(ctx);
    // The same rule as `settle`. Counting people costs two questions on every
    // poll, so it is done only when the answer turns on it.
    let fits: Promise<boolean> | null = null;
    const directFits = () => (fits ??= this.expected(ctx).then((n) => n <= CAN.direct.mostPeople));
    const available = ready.livekit || (ready.direct && (m.engine === "direct" || (await directFits())));
    const to = m.engine && otherEngine(m.engine);
    const canMove = inside && !!to && ctx.settings.failover && ready[to] && role !== "guest" && m.engineVersion < MOST_MOVES && (to === "livekit" || (await directFits()));
    const snapshot: Extract<Snapshot, { access: "ok" }> = {
      access: "ok",
      kind: ctx.appointmentId ? "session" : "team",
      role,
      phase,
      admission,
      locked: m.locked,
      startsAt: ctx.timing.startsAt.toISOString(),
      endsAt: plannedEnd(ctx.timing).toISOString(),
      opensAt: opensAt.toISOString(),
      closesAt: closesAt.toISOString(),
      now: now.toISOString(),
      withName: role === "host" ? ctx.clientName : role === "participant" ? ctx.hostName : null,
      available,
      engine: inside && m.engine ? { name: m.engine, version: m.engineVersion, canMove } : null,
      defaultQuality: ctx.settings.defaultQuality,
      media: ready.livekit && m.engine !== "direct" && this.deps.config ? this.deps.config.url.replace(/^ws/, "http") : null,
      moved: ctx.timing.appointmentStatus === "moved",
      startedAt: inside ? (m.startedAt?.toISOString() ?? null) : null,
      backup: !available && phase === "open" && (role === "host" || role === "participant") ? this.backup(ctx) : null,
      e2ee: m.e2ee,
      me: row ? { id: row.id, hand: !!row.handRaisedAt, ...allowed(row.role === role ? row : { ...row, role }, m) } : null,
    };

    if (inside || (isHostRole(role) && admission === "admitted")) {
      const all = await this.people(ctx);
      snapshot.people = all.filter((p) => p.admission === "admitted").map((p) => this.person(ctx, p));
      if (isHostRole(role)) {
        const [guests, [checkin], next] = await Promise.all([
          this.db
            .select({ id: meetingInvitations.id, name: meetingInvitations.label, claimedAt: meetingInvitations.claimedAt })
            .from(meetingInvitations)
            .where(and(eq(meetingInvitations.meetingId, m.id), isNull(meetingInvitations.revokedAt), or(isNotNull(meetingInvitations.claimedAt), gt(meetingInvitations.expiresAt, now))))
            .orderBy(asc(meetingInvitations.createdAt)),
          this.db.select({ id: meetingCheckins.meetingId }).from(meetingCheckins).where(eq(meetingCheckins.meetingId, m.id)).limit(1),
          role === "host" ? this.nextSession(ctx) : null,
        ]);
        snapshot.host = {
          waiting: phase === "open" ? all.filter((p) => isWaitingNow(p, now)).map((p) => ({ id: p.id, name: this.person(ctx, p).name, role: p.role, since: p.requestedAt.toISOString() })) : [],
          guests: guests.map((g) => ({ id: g.id, name: g.name, opened: !!g.claimedAt })),
          chatEnabled: m.chatEnabled,
          shareEnabled: m.shareEnabled,
          hasCheckin: role === "host" && !!checkin,
          canReopen: role === "host" && this.canReopen(ctx),
          guestsAllowed: ctx.settings.guestsAllowed,
          clientId: role === "host" ? ctx.clientId : null,
          appointmentId: role === "host" ? ctx.appointmentId : null,
          nextAt: next?.toISOString() ?? null,
        };
      }
    }
    return snapshot;
  }

  private async nextSession(ctx: Context): Promise<Date | null> {
    const [next] = await this.db
      .select({ startsAt: appointments.startsAt })
      .from(appointments)
      .where(and(eq(appointments.practitionerId, ctx.hostId), eq(appointments.status, "scheduled"), gt(appointments.startsAt, ctx.timing.startsAt)))
      .orderBy(asc(appointments.startsAt))
      .limit(1);
    // Only worth knowing when it is close behind.
    return next && next.startsAt.getTime() - ctx.timing.endsAt.getTime() < 2 * 3_600_000 ? next.startsAt : null;
  }

  /**
   * Everyone with a place in this meeting, as they stand now. Being let in
   * stops counting once someone's account is closed, they leave the team, or
   * the session they were hosting goes to a colleague.
   */
  private async people(ctx: Context) {
    const rows = await this.db
      .select({
        id: meetingParticipants.id,
        userId: meetingParticipants.userId,
        role: meetingParticipants.role,
        admission: meetingParticipants.admission,
        requestedAt: meetingParticipants.requestedAt,
        seenAt: meetingParticipants.seenAt,
        canShare: meetingParticipants.canShare,
        canChat: meetingParticipants.canChat,
        handRaisedAt: meetingParticipants.handRaisedAt,
        userName: users.displayName,
        userRole: users.role,
        userStatus: users.status,
        label: meetingInvitations.label,
      })
      .from(meetingParticipants)
      .leftJoin(users, eq(users.id, meetingParticipants.userId))
      .leftJoin(meetingInvitations, eq(meetingInvitations.id, meetingParticipants.invitationId))
      .where(eq(meetingParticipants.meetingId, ctx.meeting.id))
      .orderBy(asc(meetingParticipants.requestedAt));
    return rows.map((p) => {
      const barred = !!p.userId && (p.userStatus !== "active" || (p.userId !== ctx.clientUserId && p.userRole === "client"));
      return barred || (p.role === "host" && p.userId !== ctx.hostId) ? { ...outside(p), barred } : { ...p, barred };
    });
  }

  private person(ctx: Context, p: Awaited<ReturnType<MeetService["people"]>>[number]): Person {
    const role: MeetingRole = p.userId === ctx.hostId ? "host" : p.role === "host" ? "guest" : p.role;
    const client = p.userId !== null && p.userId === ctx.clientUserId;
    const name = client ? ctx.clientName : p.userId === ctx.hostId ? ctx.hostName : (p.userName ?? p.label);
    return {
      id: p.id,
      name: name?.trim() || (client ? "Client" : isHostRole(role) ? "Practitioner" : "Guest"),
      role,
      hand: !!p.handRaisedAt,
      staff: p.userStatus === "active" && !!p.userRole && p.userRole !== "client",
      ...allowed({ ...p, role }, ctx.meeting),
    };
  }

  /* ------------------------------------------------------------- coming in */

  /**
   * Ask to come in. Safe to call any number of times: a refresh, a second tab
   * and a double click all end at the same single row.
   */
  async enter(publicId: string, caller: Caller): Promise<Snapshot> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (ctx.phase !== "open") throw new MeetError(409, CLOSED[ctx.phase]);
    const decision = onEntry(viewer.row ? { role: viewer.role, admission: viewer.row.admission, requests: viewer.row.requests } : null, viewer.role, ctx.meeting.locked);
    if (decision.to === "refused") {
      throw new MeetError(403, decision.reason === "locked" ? "This meeting has been locked, so nobody new can join." : "You've asked to join several times. Please contact your practitioner.");
    }
    const now = this.now();
    const role = viewer.role;
    const admission: Admission = decision.to;
    let row = viewer.row;

    if (!row) {
      await this.db
        .insert(meetingParticipants)
        .values({ meetingId: ctx.meeting.id, userId: viewer.userId, invitationId: viewer.invitationId, role, admission, requestedAt: now, seenAt: now })
        .onConflictDoNothing();
    } else if (decision.to === "waiting" && decision.countsAsRequest) {
      // Conditional on still being outside, so it can't undo an admission that
      // landed a moment ago, and two clicks count once.
      await this.db
        .update(meetingParticipants)
        // Asking again after being turned away counts towards the limit. Giving up waiting doesn't.
        .set({ role, admission: "waiting", requests: sql`${meetingParticipants.requests} + case when ${meetingParticipants.admission} = 'left' then 0 else 1 end`, requestedAt: now, seenAt: now, handRaisedAt: null, decidedAt: null, decidedBy: null })
        .where(and(eq(meetingParticipants.id, row.id), or(inArray(meetingParticipants.admission, ["rejected", "removed", "left"]), eq(meetingParticipants.role, "host"))));
    } else if (role === "host" && (row.role !== "host" || row.admission !== "admitted")) {
      // The session was given to a colleague who had already been in it.
      await this.db.update(meetingParticipants).set({ role: "host", admission: "admitted", seenAt: now }).where(eq(meetingParticipants.id, row.id));
    } else {
      await this.db.update(meetingParticipants).set({ seenAt: now }).where(eq(meetingParticipants.id, row.id));
    }

    const fresh = await this.viewer(ctx, caller);
    row = fresh?.row ?? null;
    if (!fresh || !row) throw NOT_FOUND();
    if (row.admission === "waiting") {
      await this.db.update(meetings).set({ status: "waiting", updatedAt: now }).where(and(eq(meetings.id, ctx.meeting.id), eq(meetings.status, "scheduled")));
      await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
      await this.noticeWaiting(ctx, now);
    }
    if (decision.to === "waiting" && decision.countsAsRequest) await this.audit(ctx, viewer.userId, "create", "asked to join the meeting");
    return this.describe(ctx, fresh);
  }

  /** One email per meeting, and only when the practitioner's page isn't open. */
  private async noticeWaiting(ctx: Context, now: Date): Promise<void> {
    if (ctx.meeting.waitingNoticeAt || !this.deps.notifyWaiting) return;
    const [host] = await this.db
      .select({ seenAt: meetingParticipants.seenAt })
      .from(meetingParticipants)
      .where(and(eq(meetingParticipants.meetingId, ctx.meeting.id), eq(meetingParticipants.userId, ctx.hostId)))
      .limit(1);
    if (host && now.getTime() - host.seenAt.getTime() < 60_000) return;
    const [mine] = await this.db
      .update(meetings)
      .set({ waitingNoticeAt: now })
      .where(and(eq(meetings.id, ctx.meeting.id), isNull(meetings.waitingNoticeAt)))
      .returning({ id: meetings.id });
    if (mine) await this.deps.notifyWaiting({ hostId: ctx.hostId, startsAt: ctx.timing.startsAt }).catch((err) => console.error("[meet] waiting notice failed", err instanceof Error ? err.name : "error"));
  }

  /**
   * A pass to the room, and the key that unscrambles it.
   *
   * The only place either is given out. Asked for fresh at every connection,
   * so someone removed, or whose appointment was cancelled, gets nothing.
   */
  async credentials(publicId: string, caller: Caller): Promise<Pass> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (ctx.phase !== "open") throw new MeetError(409, CLOSED[ctx.phase]);
    if (!viewer.row || !mayEnterRoom(ctx.phase, { role: viewer.role, admission: viewer.row.admission })) {
      await this.audit(ctx, viewer.userId, "permission_denied", "asked for a room pass without being admitted");
      throw new MeetError(403, "Please wait to be let in.");
    }
    const settled = await this.settle(ctx);
    if (settled.meeting.engine === "direct") {
      const pass = await this.directPass(settled, publicId, caller);
      // Someone else has the second place, and a direct call has only two. The
      // host let this person in, so everyone moves to where there is room.
      if (pass) return pass;
      await this.move(settled, "livekit", "group");
      return this.credentials(publicId, caller);
    }
    return this.livekitPass(settled, publicId, caller);
  }

  private unavailable() {
    return new MeetError(503, "ThrivMeet isn't available just now.");
  }

  /** Everyone who is in, waiting, or holding an invitation. */
  private async expected(ctx: Context): Promise<number> {
    const [people, [{ n }]] = await Promise.all([
      this.people(ctx),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(meetingInvitations)
        .where(and(eq(meetingInvitations.meetingId, ctx.meeting.id), isNull(meetingInvitations.revokedAt), isNull(meetingInvitations.claimedAt), gt(meetingInvitations.expiresAt, this.now()))),
    ]);
    const others = people.filter((p) => p.userId !== ctx.hostId && p.userId !== ctx.clientUserId && (p.admission === "admitted" || isWaitingNow(p, this.now())));
    return (ctx.appointmentId ? 2 : 1) + others.length + n;
  }

  /**
   * Choose the engine, once, and write it down.
   *
   * Two people arriving together both get whichever was written first, so they
   * can't end up in different places. After that it only changes by `move`.
   */
  private async settle(ctx: Context): Promise<Context> {
    const ready = this.ready(ctx);
    if (ctx.meeting.engine) {
      if (ready[ctx.meeting.engine]) return ctx;
      // Switched off since it began. Carry on with the other, if it can.
      const to = otherEngine(ctx.meeting.engine);
      if (!ready[to] || (to === "direct" && (await this.expected(ctx)) > 2)) throw this.unavailable();
      await this.move(ctx, to, "connection");
      return (await this.load(eq(meetings.id, ctx.meeting.id))) ?? ctx;
    }
    const now = this.now();
    const health = ctx.settings.engineMode === "automatic" && this.deps.health ? await this.deps.health(ctx.settings, now).catch(() => HEALTHY) : HEALTHY;
    const choice = chooseEngine({ mode: ctx.settings.engineMode, ready, people: await this.expected(ctx), kind: ctx.appointmentId ? "session" : "team", health, fallbackAt: ctx.settings.fallbackAt });
    if (!choice) throw this.unavailable();
    await this.db.update(meetings).set({ engine: choice.engine, updatedAt: now }).where(and(eq(meetings.id, ctx.meeting.id), isNull(meetings.engine)));
    const fresh = await this.load(eq(meetings.id, ctx.meeting.id));
    if (!fresh?.meeting.engine) throw this.unavailable();
    if (fresh.meeting.engine === choice.engine && fresh.meeting.engineVersion === 0) {
      await this.db.insert(meetingEngineChanges).values({ meetingId: ctx.meeting.id, version: 0, from: null, to: choice.engine, reason: choice.reason, createdAt: now }).onConflictDoNothing();
    }
    return fresh;
  }

  /** Move everyone to the other engine. False when someone else has just done it. */
  private async move(ctx: Context, to: Engine, reason: "connection" | "group"): Promise<boolean> {
    if (!this.ready(ctx)[to]) throw new MeetError(409, to === "livekit" ? "This call is for two people, and the other video service isn't available just now." : "The other video service isn't available just now.");
    const now = this.now();
    const from = ctx.meeting.engine;
    const [moved] = await this.db
      .update(meetings)
      .set({ engine: to, engineVersion: sql`${meetings.engineVersion} + 1`, updatedAt: now })
      .where(and(eq(meetings.id, ctx.meeting.id), eq(meetings.engineVersion, ctx.meeting.engineVersion), isNull(meetings.endedAt)))
      .returning({ version: meetings.engineVersion });
    if (!moved) return false;
    await this.db.insert(meetingEngineChanges).values({ meetingId: ctx.meeting.id, version: moved.version, from, to, reason, createdAt: now }).onConflictDoNothing();
    // Closing the old room is what sends anyone still in it to the new one.
    await this.tryRoom(ctx.meeting, "close", (r) => r.close(ctx.meeting.roomName));
    return true;
  }

  /**
   * Someone's call won't connect, so try the other engine.
   *
   * `version` is the one they were on: if the other person pressed it first,
   * the meeting has already moved and there is nothing to do. Access, waiting
   * and permissions are untouched, and both people are checked again on the way
   * in.
   */
  async switchEngine(publicId: string, caller: Caller, version: number): Promise<Snapshot> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (ctx.phase !== "open") throw new MeetError(409, CLOSED[ctx.phase]);
    if (viewer.role === "guest" || !viewer.row || !mayEnterRoom(ctx.phase, { role: viewer.role, admission: viewer.row.admission })) throw new MeetError(403, "Please wait to be let in.");
    if (ctx.meeting.engine && ctx.meeting.engineVersion === version) {
      const moves = await this.db.select({ at: meetingEngineChanges.createdAt }).from(meetingEngineChanges).where(and(eq(meetingEngineChanges.meetingId, ctx.meeting.id), gt(meetingEngineChanges.version, 0))).orderBy(asc(meetingEngineChanges.version));
      const to = otherEngine(ctx.meeting.engine);
      const problem = moveProblem({ failover: ctx.settings.failover, to, ready: this.ready(ctx), people: await this.expected(ctx), moves: moves.length, lastMove: moves.at(-1)?.at ?? null, now: this.now() });
      if (problem) {
        throw new MeetError(409, { off: "There's no other video service to try.", unavailable: "The other video service isn't available just now.", too_many_people: "The other video service is for two people only.", too_often: "We've just tried the other video service. Please give it a moment." }[problem]);
      }
      if (await this.move(ctx, to, "connection")) await this.audit(ctx, viewer.userId, "update", `moved the meeting to ${to === "direct" ? "a direct call" : "LiveKit"}`);
    }
    return this.snapshot(publicId, caller);
  }

  private async livekitPass(ctx: Context, publicId: string, caller: Caller): Promise<Pass> {
    const { config, rooms } = this.deps;
    if (!config || !rooms) throw this.unavailable();
    const key = decryptSecret(ctx.meeting.e2eeKeyEncrypted);
    if (ctx.meeting.e2ee && !key) throw new MeetError(503, "This meeting can't be opened securely. Please use the backup room.");
    try {
      await rooms.open(ctx.meeting.roomName, ctx.settings.maxPeople);
    } catch (err) {
      console.error("[meet] room could not be opened", err instanceof Error ? err.name : "error");
      throw new MeetError(503, "The video service isn't answering just now.");
    }
    // That may have taken seconds, in which they may have been removed. So the
    // pass is made from how things stand now, then checked once more: removing
    // someone cancels every pass made before it, and this catches any made after.
    const { ctx: now, viewer: as } = await this.stillIn(publicId, caller);
    const token = await roomPass(config, { room: now.meeting.roomName, identity: as.row.id, role: as.role, allowed: allowed({ ...as.row, role: as.role }, now.meeting) });
    const { ctx: last } = await this.stillIn(publicId, caller);
    if (last.meeting.engine !== "livekit") throw new MeetError(503, "Moving to the other video service…");
    await this.audit(ctx, as.userId, "view", `joined as ${as.role}`);
    return { engine: "livekit", version: last.meeting.engineVersion, url: config.url, token, identity: as.row.id, e2eeKey: ctx.meeting.e2ee ? key : null };
  }

  /** Null when both places are taken by other people. */
  private async directPass(ctx: Context, publicId: string, caller: Caller): Promise<Pass | null> {
    const { relay } = this.deps;
    if (!relay) throw this.unavailable();
    const lasts = passSeconds(meetingWindow(ctx.timing, ctx.settings).closesAt, this.now());
    let granted;
    try {
      granted = await relay.pass(lasts);
    } catch (err) {
      console.error("[meet] no relay pass", err instanceof Error ? err.message.slice(0, 40) : "error");
      throw new MeetError(503, "The video service isn't answering just now.");
    }
    const { ctx: now, viewer: as } = await this.stillIn(publicId, caller);
    if (now.meeting.engine !== "direct") throw new MeetError(503, "Moving to the other video service…");
    const host = as.role === "host";
    const place = await this.direct.take({ meetingId: ctx.meeting.id, participantId: as.row.id, host, relayUser: granted.user });
    if (!place) {
      if (granted.user) await relay.cancel(granted.user).catch(() => {});
      return null;
    }
    try {
      const { ctx: last } = await this.stillIn(publicId, caller);
      if (last.meeting.engine !== "direct") throw new MeetError(503, "Moving to the other video service…");
      // Tell whoever is there that someone has come.
      await this.direct.nudge(ctx.meeting.roomName);
      await this.audit(ctx, as.userId, "view", `joined as ${as.role}`);
      const { relayOnly } = ctx.settings;
      const ice = relayOnly ? granted.servers.filter((s) => s.username) : granted.servers;
      return { engine: "direct", version: last.meeting.engineVersion, identity: as.row.id, connection: place.connection, lead: host, ice, relayOnly, lasts };
    } catch (err) {
      await this.direct.goodbye(place.connection);
      throw err;
    }
  }

  /**
   * A direct call's regular question: is the other person there, is there
   * anything for me, and here is something for them.
   *
   * Checked from scratch each time, like everything else. Someone removed gets
   * nothing more, and their messages go nowhere.
   */
  async sync(publicId: string, caller: Caller, o: { connection: string; after: number; send: Outgoing[] }): Promise<Sync> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    // Running over time doesn't cut off a call already going on.
    const phase = ctx.phase === "over" ? "open" : ctx.phase;
    if (!viewer.row || !mayEnterRoom(phase, { role: viewer.role, admission: viewer.row.admission })) {
      if (ctx.phase === "open" || ctx.phase === "over") throw new MeetError(403, "You're no longer in this meeting.");
      throw new MeetError(409, CLOSED[ctx.phase]);
    }
    if (ctx.meeting.engine !== "direct") return { state: "moved" };
    const peers = await this.direct.peers(ctx.meeting.id);
    const mine = peers.find((p) => p.participantId === viewer.row!.id);
    if (!mine) return { state: "gone" };
    if (mine.connection !== o.connection) return { state: "elsewhere" };

    const now = this.now();
    const other = peers.find((p) => p !== mine) ?? null;
    // Anything for a connection that has been replaced is out of date.
    const fit = o.send.flatMap((m) => {
      if (m.to !== other?.connection) return [];
      const body = ctx.settings.relayOnly ? relayedOnly(m.body) : m.body;
      return body === null ? [] : [{ ...m, body }];
    });
    const sent = await this.direct.send(ctx.meeting.id, mine.connection, fit);
    if (now.getTime() - mine.seenAt.getTime() > 3000) await this.direct.seen(mine.connection);
    return {
      state: "ok",
      version: ctx.meeting.engineVersion,
      changes: ctx.meeting.changes,
      peer: other && { id: other.participantId, connection: other.connection, quiet: now.getTime() - other.seenAt.getTime() > 12_000 },
      signals: await this.direct.collect(mine.connection, o.after),
      dropped: !sent,
    };
  }

  /** A fresh relay pass, for a call that outlasts its first. */
  async renewIce(publicId: string, caller: Caller, connection: string): Promise<{ ice: IceServer[]; lasts: number }> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    const phase = ctx.phase === "over" ? "open" : ctx.phase;
    const peers = ctx.meeting.engine === "direct" ? await this.direct.peers(ctx.meeting.id) : [];
    const mine = peers.find((p) => p.participantId === viewer.row?.id && p.connection === connection);
    if (!mine || !this.deps.relay || !mayEnterRoom(phase, { role: viewer.role, admission: viewer.row!.admission })) throw new MeetError(403, "You're no longer in this meeting.");
    const lasts = passSeconds(meetingWindow(ctx.timing, ctx.settings).closesAt, this.now());
    const granted = await this.deps.relay.pass(lasts).catch(() => {
      throw new MeetError(503, "The video service isn't answering just now.");
    });
    if (!(await this.direct.renew(connection, granted.user))) throw new MeetError(403, "You're no longer in this meeting.");
    return { ice: ctx.settings.relayOnly ? granted.servers.filter((s) => s.username) : granted.servers, lasts };
  }

  /** A connection that never worked, or was lost. Their own browser says so, so it is capped per meeting. */
  async trouble(publicId: string, caller: Caller, o: { stage: "join" | "lost"; browser?: string }): Promise<void> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (!viewer.row || !ctx.meeting.engine || !mayEnterRoom(ctx.phase, { role: viewer.role, admission: viewer.row.admission })) return;
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(meetingFailures).where(eq(meetingFailures.meetingId, ctx.meeting.id));
    if (n < 10) await this.db.insert(meetingFailures).values({ meetingId: ctx.meeting.id, engine: ctx.meeting.engine, stage: o.stage, browser: o.browser ?? null, createdAt: this.now() });
  }

  private async stillIn(publicId: string, caller: Caller) {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    const { row, ...rest } = viewer;
    if (!row || !mayEnterRoom(ctx.phase, { role: viewer.role, admission: row.admission })) throw new MeetError(403, "Please wait to be let in.");
    return { ctx, viewer: { ...rest, row } };
  }

  /** The practitioner's own room, when a call won't connect. For people already entitled to be in. */
  async backupRoom(publicId: string, caller: Caller): Promise<{ link: string | null }> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    const entitled = mayEnterRoom(ctx.phase, { role: viewer.role, admission: viewer.row?.admission ?? "waiting" });
    if (!entitled || viewer.role === "guest") throw new MeetError(403, "Please wait to be let in.");
    await this.audit(ctx, viewer.userId, "view", "opened the backup room");
    return { link: this.backup(ctx) };
  }

  /** Give up waiting, or say goodbye. Someone admitted may still come back. */
  async leave(publicId: string, caller: Caller): Promise<void> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (!viewer.row) return;
    if (viewer.row.admission === "waiting") {
      await this.db.update(meetingParticipants).set({ admission: "left" }).where(and(eq(meetingParticipants.id, viewer.row.id), eq(meetingParticipants.admission, "waiting")));
      await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
    } else if (viewer.row.handRaisedAt) {
      await this.db.update(meetingParticipants).set({ handRaisedAt: null }).where(eq(meetingParticipants.id, viewer.row.id));
    }
  }

  async hand(publicId: string, caller: Caller, up: boolean): Promise<void> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (!viewer.row || !mayEnterRoom(ctx.phase, { role: viewer.role, admission: viewer.row.admission })) throw new MeetError(403, "Please wait to be let in.");
    await this.setHand(ctx, viewer.row.id, up);
  }

  private async setHand(ctx: Context, participantId: string, up: boolean) {
    await this.db.update(meetingParticipants).set({ handRaisedAt: up ? this.now() : null }).where(eq(meetingParticipants.id, participantId));
    await this.tryRoom(ctx.meeting, "hand", (r) => r.mark(ctx.meeting.roomName, participantId, { hand: up ? "1" : "" }));
    await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
  }

  /* -------------------------------------------------------------- guests */

  async claim(publicId: string, caller: Caller, token: string): Promise<{ guestSecret: string | null }> {
    const ctx = isPublicId(publicId) ? await this.load(eq(meetings.publicId, publicId)) : null;
    if (!ctx) throw new MeetError(404, "That invitation isn't valid.");
    // Already in some other way: the link is left for whoever it was meant for.
    if (await this.viewer(ctx, caller)) return { guestSecret: null };
    const now = this.now();
    const [invitation] = await this.db
      .select()
      .from(meetingInvitations)
      .where(and(eq(meetingInvitations.meetingId, ctx.meeting.id), eq(meetingInvitations.tokenHash, hashSecret(token))))
      .limit(1);
    if (!invitation || invitation.revokedAt) throw new MeetError(404, "That invitation isn't valid.");
    if (invitation.expiresAt <= now) throw new MeetError(410, "That invitation has expired. Please ask for a new one.");
    const secret = newSecret();
    const [claimed] = await this.db
      .update(meetingInvitations)
      .set({ claimHash: hashSecret(secret), claimedAt: now })
      .where(and(eq(meetingInvitations.id, invitation.id), isNull(meetingInvitations.claimHash), isNull(meetingInvitations.revokedAt)))
      .returning({ id: meetingInvitations.id });
    if (!claimed) throw new MeetError(410, "That invitation has already been opened on another device. Please ask for a new one.");
    // A colleague is known by their sign-in, so the host sees their real name.
    if (caller.actor && isStaff(caller.actor)) {
      await this.db
        .insert(meetingParticipants)
        .values({ meetingId: ctx.meeting.id, userId: caller.actor.userId, invitationId: invitation.id, role: "guest", admission: "left", requests: 0 })
        .onConflictDoNothing();
    }
    await this.audit(ctx, caller.actor?.userId ?? null, "update", "opened a guest invitation");
    return { guestSecret: secret };
  }

  /* -------------------------------------------------------- host controls */

  private async asHost(publicId: string, caller: Caller, action: HostAction) {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    const admitted = viewer.role === "host" || viewer.row?.admission === "admitted";
    if (!admitted || !mayDo(viewer.role, action) || !viewer.userId) {
      await this.audit(ctx, viewer.userId, "permission_denied", `tried to ${action.replace(/_/g, " ")}`);
      throw new MeetError(403, "Only the host can do that.");
    }
    if (action !== "reopen" && action !== "end" && ctx.phase !== "open") throw new MeetError(409, CLOSED[ctx.phase as Exclude<Phase, "open">]);
    return { ctx, viewer, userId: viewer.userId };
  }

  private async target(ctx: Context, viewer: Viewer, id: string) {
    const person = UUID.test(id) ? (await this.people(ctx)).find((p) => p.id === id) : undefined;
    if (!person) throw new MeetError(404, "They aren't in this meeting.");
    const role = this.person(ctx, person).role;
    if (!mayActOn(viewer.role, role)) throw new MeetError(403, "You can't do that to the host.");
    return { ...person, role };
  }

  private async decide(id: string, from: Admission, to: Admission, by: string): Promise<boolean> {
    const rows = await this.db
      .update(meetingParticipants)
      .set({ admission: to, decidedAt: this.now(), decidedBy: by, handRaisedAt: null, ...(to === "admitted" ? { requests: 0 } : {}) })
      .where(and(eq(meetingParticipants.id, id), eq(meetingParticipants.admission, from)))
      .returning({ id: meetingParticipants.id });
    return rows.length > 0;
  }

  async admit(publicId: string, caller: Caller, id: string): Promise<void> {
    const { ctx, viewer, userId } = await this.asHost(publicId, caller, "admit");
    const person = await this.target(ctx, viewer, id);
    if (person.admission === "admitted") return;
    // Letting in someone who has gone would leave the door open for later.
    if (!isWaitingNow(person, this.now())) throw new MeetError(409, "They've left the waiting room.");
    if (ctx.meeting.engine === "direct" && !this.ready(ctx).livekit) {
      const inside = (await this.people(ctx)).filter((p) => p.admission === "admitted" && p.userId !== ctx.hostId);
      if (inside.length > 0) throw new MeetError(409, "This call is for two people, so nobody else can join just now.");
    }
    if (await this.decide(id, "waiting", "admitted", userId)) {
      await this.audit(ctx, userId, "update", `admitted a ${person.role}`);
      await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
    }
  }

  async reject(publicId: string, caller: Caller, id: string): Promise<void> {
    const { ctx, viewer, userId } = await this.asHost(publicId, caller, "reject");
    const person = await this.target(ctx, viewer, id);
    if (await this.decide(id, "waiting", "rejected", userId)) await this.audit(ctx, userId, "update", `did not admit a ${person.role}`);
  }

  /** Out of the room now, and no new pass until a host admits them again. */
  async remove(publicId: string, caller: Caller, id: string): Promise<void> {
    const { ctx, viewer, userId } = await this.asHost(publicId, caller, "remove");
    const person = await this.target(ctx, viewer, id);
    if (person.admission !== "admitted" && person.admission !== "removed") return;
    // Saved first: from this moment no pass can be issued, whatever LiveKit does.
    if (await this.decide(id, "admitted", "removed", userId)) {
      if (person.role === "cohost") await this.db.update(meetingParticipants).set({ role: "guest" }).where(eq(meetingParticipants.id, id));
      await this.audit(ctx, userId, "update", `removed a ${person.role}`);
    }
    await this.mustRoom(await this.engineNow(ctx), "They can't come back in, but the video service didn't confirm that they've left. Try removing them again.", (r) => r.remove(ctx.meeting.roomName, id));
    await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
  }

  /** Silence someone. There is deliberately no way to do the opposite. */
  async mute(publicId: string, caller: Caller, id: string, source: "mic" | "camera"): Promise<void> {
    const { ctx, viewer } = await this.asHost(publicId, caller, "mute");
    await this.target(ctx, viewer, id);
    await this.mustRoom(ctx.meeting, "They couldn't be muted just now. Please try again.", (r) => r.mute(ctx.meeting.roomName, id, source));
  }

  /** Their own screen asks them; only they can switch it on. */
  async askUnmute(publicId: string, caller: Caller, id: string, source: "mic" | "camera"): Promise<void> {
    const { ctx, viewer } = await this.asHost(publicId, caller, "ask_unmute");
    await this.target(ctx, viewer, id);
    await this.tryRoom(ctx.meeting, "ask", (r) => r.mark(ctx.meeting.roomName, id, { ask: `${source}:${this.now().getTime()}` }));
  }

  async lowerHand(publicId: string, caller: Caller, id: string): Promise<void> {
    const { ctx } = await this.asHost(publicId, caller, "lower_hand");
    if (!UUID.test(id) || !(await this.people(ctx)).some((p) => p.id === id)) throw new MeetError(404, "They aren't in this meeting.");
    await this.setHand(ctx, id, false);
  }

  /** For everyone (no id), or for one person, which then beats the general setting. */
  async permit(publicId: string, caller: Caller, o: { id?: string; share?: boolean; chat?: boolean }): Promise<void> {
    const { ctx, viewer, userId } = await this.asHost(publicId, caller, "permissions");
    if (o.id) {
      await this.target(ctx, viewer, o.id);
      await this.db
        .update(meetingParticipants)
        .set({ ...(o.share === undefined ? {} : { canShare: o.share }), ...(o.chat === undefined ? {} : { canChat: o.chat }) })
        .where(eq(meetingParticipants.id, o.id));
    } else {
      const set = { ...(o.share === undefined ? {} : { shareEnabled: o.share }), ...(o.chat === undefined ? {} : { chatEnabled: o.chat }) };
      const reset = { ...(o.share === undefined ? {} : { canShare: null }), ...(o.chat === undefined ? {} : { canChat: null }) };
      if (Object.keys(set).length === 0) return;
      await this.db.update(meetings).set({ ...set, updatedAt: this.now() }).where(eq(meetings.id, ctx.meeting.id));
      await this.db.update(meetingParticipants).set(reset).where(eq(meetingParticipants.meetingId, ctx.meeting.id));
      Object.assign(ctx.meeting, set);
    }
    const what = [o.share === undefined ? null : `sharing ${o.share ? "on" : "off"}`, o.chat === undefined ? null : `chat ${o.chat ? "on" : "off"}`].filter(Boolean).join(", ");
    await this.audit(ctx, userId, "update", `${what}${o.id ? " for one person" : " for everyone"}`);
    // Two switches pressed together are two requests, and whichever reaches
    // LiveKit last wins. So each passes on what is saved, then looks again.
    const told = new Map<string, string>();
    for (let round = 0; round < 3; round++) {
      const latest = await this.load(eq(meetings.id, ctx.meeting.id));
      if (!latest) break;
      const behind = (await this.people(latest))
        .filter((p) => p.admission === "admitted" && (!o.id || p.id === o.id))
        .map((p) => this.person(latest, p))
        .filter((p) => !isHostRole(p.role) && told.get(p.id) !== `${p.share} ${p.chat}`);
      if (behind.length === 0) break;
      for (const p of behind) {
        await this.mustRoom(ctx.meeting, "That's saved, but it may not have reached everyone yet. Please try again.", (r) => r.allow(ctx.meeting.roomName, p.id, { share: p.share, chat: p.chat }));
        told.set(p.id, `${p.share} ${p.chat}`);
      }
    }
    await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
  }

  async lock(publicId: string, caller: Caller, locked: boolean): Promise<void> {
    const { ctx, userId } = await this.asHost(publicId, caller, "lock");
    await this.db.update(meetings).set({ locked, updatedAt: this.now() }).where(eq(meetings.id, ctx.meeting.id));
    await this.audit(ctx, userId, "update", locked ? "locked the meeting" : "unlocked the meeting");
    await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
  }

  /** The secret is returned once, to be put after # in the link, and never stored. */
  async invite(publicId: string, caller: Caller, name: string): Promise<{ id: string; token: string }> {
    const { ctx, userId } = await this.asHost(publicId, caller, "invite");
    if (!ctx.settings.guestsAllowed) throw new MeetError(403, "Guests have been switched off for all meetings.");
    const label = cleanLabel(name);
    if (!label) throw new MeetError(400, "Give the guest a name, so you know who is asking to come in.");
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(meetingInvitations)
      .where(and(eq(meetingInvitations.meetingId, ctx.meeting.id), isNull(meetingInvitations.revokedAt)));
    if (n >= 10) throw new MeetError(409, "That's the most guests one meeting can have.");
    const token = newSecret();
    const [row] = await this.db
      .insert(meetingInvitations)
      .values({ meetingId: ctx.meeting.id, label, tokenHash: hashSecret(token), expiresAt: meetingWindow(ctx.timing, ctx.settings).closesAt, createdBy: userId })
      .returning({ id: meetingInvitations.id });
    await this.audit(ctx, userId, "create", "invited a guest");
    return { id: row.id, token };
  }

  async uninvite(publicId: string, caller: Caller, id: string): Promise<void> {
    const { ctx, userId } = await this.asHost(publicId, caller, "invite");
    if (!UUID.test(id)) throw new MeetError(404, "That invitation has gone.");
    await this.db
      .update(meetingInvitations)
      .set({ revokedAt: this.now() })
      .where(and(eq(meetingInvitations.id, id), eq(meetingInvitations.meetingId, ctx.meeting.id), isNull(meetingInvitations.revokedAt)));
    const inside = await this.db
      .update(meetingParticipants)
      .set({ role: "guest", admission: "removed", handRaisedAt: null, decidedAt: this.now(), decidedBy: userId })
      // Including those already out, in case LiveKit didn't hear the first time.
      // Not a colleague the session has since been given to.
      .where(and(eq(meetingParticipants.meetingId, ctx.meeting.id), eq(meetingParticipants.invitationId, id), or(isNull(meetingParticipants.userId), ne(meetingParticipants.userId, ctx.hostId)), inArray(meetingParticipants.admission, ["admitted", "waiting", "removed"])))
      .returning({ id: meetingParticipants.id });
    await this.audit(ctx, userId, "update", "withdrew a guest invitation");
    for (const p of inside) {
      await this.mustRoom(await this.engineNow(ctx), "The invitation is withdrawn and they can't come back in, but the video service didn't confirm that they've left. If you can still see them, end the meeting.", (r) => r.remove(ctx.meeting.roomName, p.id));
    }
    await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
  }

  /** Only ever a colleague who is signed in: never a client or a guest with a link. */
  async cohost(publicId: string, caller: Caller, id: string, on: boolean): Promise<void> {
    const { ctx, viewer, userId } = await this.asHost(publicId, caller, "cohost");
    const person = await this.target(ctx, viewer, id);
    if (on && !this.person(ctx, person).staff) throw new MeetError(403, "Only a colleague who is signed in can be a co-host.");
    if (person.admission !== "admitted") throw new MeetError(409, "Let them in first.");
    await this.db.update(meetingParticipants).set({ role: on ? "cohost" : "guest" }).where(eq(meetingParticipants.id, id));
    await this.audit(ctx, userId, "update", on ? "made a colleague co-host" : "ended a colleague's co-hosting");
    await this.tryRoom(ctx.meeting, "cohost", async (r) => {
      await r.allow(ctx.meeting.roomName, id, allowed({ ...person, role: on ? "cohost" : "guest" }, ctx.meeting));
      await r.mark(ctx.meeting.roomName, id, { role: on ? "cohost" : "guest" });
      await r.nudge(ctx.meeting.roomName);
    });
  }

  async extend(publicId: string, caller: Caller, minutes: number): Promise<void> {
    const { ctx, userId } = await this.asHost(publicId, caller, "extend");
    if (![5, 10, 15].includes(minutes)) throw new MeetError(400, "Choose 5, 10 or 15 minutes.");
    const [row] = await this.db
      .update(meetings)
      .set({ extraMinutes: sql`${meetings.extraMinutes} + ${minutes}`, updatedAt: this.now() })
      .where(and(eq(meetings.id, ctx.meeting.id), sql`${meetings.extraMinutes} + ${minutes} <= 60`))
      .returning({ id: meetings.id });
    if (!row) throw new MeetError(409, "An hour is the most that can be added.");
    await this.audit(ctx, userId, "update", `added ${minutes} minutes`);
    await this.tryRoom(ctx.meeting, "nudge", (r) => r.nudge(ctx.meeting.roomName));
  }

  async end(publicId: string, caller: Caller): Promise<void> {
    const { ctx, userId } = await this.asHost(publicId, caller, "end");
    await this.finish(ctx, "completed", userId);
    await this.audit(ctx, userId, "update", "ended the meeting for everyone");
    // `finish` carries on if LiveKit is away. Someone pressing End needs to know.
    await this.mustRoom(await this.engineNow(ctx), "Nobody can come back in, but the video service didn't confirm that the room is empty. Try ending it again.", (r) => r.close(ctx.meeting.roomName));
  }

  /** Ended by mistake: opens again, but everyone has to be let in again. */
  async reopen(publicId: string, caller: Caller): Promise<void> {
    const { ctx, userId } = await this.asHost(publicId, caller, "reopen");
    if (!this.canReopen(ctx)) throw new MeetError(409, "This meeting can't be opened again.");
    await this.db.update(meetings).set({ endedAt: null, endedBy: null, status: "scheduled", locked: false, updatedAt: this.now() }).where(eq(meetings.id, ctx.meeting.id));
    await this.audit(ctx, userId, "update", "opened the meeting again");
  }

  private canReopen(ctx: Context): boolean {
    return !!ctx.meeting.endedAt && meetingPhase({ ...ctx.timing, endedAt: null }, ctx.settings, this.now()) === "open";
  }

  /** Shut the door first, then empty the room. */
  private async finish(ctx: Context, status: "completed" | "cancelled" | "expired", by: string | null): Promise<void> {
    const now = this.now();
    await this.db
      .update(meetings)
      .set({ status, endedAt: sql`coalesce(${meetings.endedAt}, ${now.toISOString()}::timestamptz)`, endedBy: by, updatedAt: now })
      .where(eq(meetings.id, ctx.meeting.id));
    await this.db
      .update(meetingParticipants)
      .set({ admission: "left", handRaisedAt: null })
      .where(and(eq(meetingParticipants.meetingId, ctx.meeting.id), inArray(meetingParticipants.admission, ["admitted", "waiting"])));
    await this.tryRoom(await this.engineNow(ctx), "close", (r) => r.close(ctx.meeting.roomName));
  }

  /* ------------------------------------------------------- consultation */

  /** Notes and check-in are the assigned practitioner's alone: not a co-host's, not an admin's. */
  private async asPractitioner(publicId: string, caller: Caller) {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (viewer.role !== "host" || !viewer.userId || !ctx.clientId || !ctx.appointmentId || !can(caller.actor, "notes:write")) {
      await this.audit(ctx, viewer.userId, "permission_denied", "tried to open the practitioner's notes");
      throw new MeetError(403, "Only the practitioner can do that.");
    }
    return { ctx, userId: viewer.userId, clientId: ctx.clientId, appointmentId: ctx.appointmentId };
  }

  async privatePanel(publicId: string, caller: Caller): Promise<{ notes: string; version: number; filed: boolean; checkin: Checkin | null }> {
    const { ctx, userId } = await this.asPractitioner(publicId, caller);
    const [[note], [checkin]] = await Promise.all([
      this.db.select().from(meetingNotes).where(and(eq(meetingNotes.meetingId, ctx.meeting.id), eq(meetingNotes.authorId, userId))).limit(1),
      this.db.select().from(meetingCheckins).where(eq(meetingCheckins.meetingId, ctx.meeting.id)).limit(1),
    ]);
    await this.audit(ctx, userId, "view", "opened session notes and check-in");
    return {
      notes: note?.bodyEncrypted ? (decryptSecret(note.bodyEncrypted) ?? "") : "",
      version: note?.version ?? 0,
      filed: !!note?.filedNoteId,
      checkin: parseCheckin(checkin ? decryptSecret(checkin.bodyEncrypted) : null),
    };
  }

  /** Autosave. Refuses to overwrite words saved since from another tab. */
  async saveNotes(publicId: string, caller: Caller, o: { text: string; version: number }): Promise<{ version: number }> {
    const { ctx, userId } = await this.asPractitioner(publicId, caller);
    if (o.text.length > NOTES_LIMIT) throw new MeetError(400, "Those notes are too long to save.");
    const bodyEncrypted = o.text ? encryptSecret(o.text) : "";
    const updatedAt = this.now();
    const [saved] =
      o.version === 0
        ? await this.db.insert(meetingNotes).values({ meetingId: ctx.meeting.id, authorId: userId, bodyEncrypted, updatedAt }).onConflictDoNothing().returning({ version: meetingNotes.version })
        : await this.db
            .update(meetingNotes)
            .set({ bodyEncrypted, version: sql`${meetingNotes.version} + 1`, updatedAt })
            .where(and(eq(meetingNotes.meetingId, ctx.meeting.id), eq(meetingNotes.authorId, userId), eq(meetingNotes.version, o.version)))
            .returning({ version: meetingNotes.version });
    if (!saved) throw new MeetError(409, "These notes were changed in another window. Copy anything you need, then reload.");
    return saved;
  }

  /**
   * Put the notes on the client's record, where they become permanent.
   *
   * The note's id comes from the draft and its version, so pressing the button
   * twice, or retrying after a lost connection, files it once.
   */
  async fileNotes(publicId: string, caller: Caller, o: { version: number; agreedActions: string }): Promise<{ version: number }> {
    const { ctx, userId, clientId, appointmentId } = await this.asPractitioner(publicId, caller);
    const mine = and(eq(meetingNotes.meetingId, ctx.meeting.id), eq(meetingNotes.authorId, userId));
    const [draft] = await this.db.select().from(meetingNotes).where(mine).limit(1);
    const body = draft?.bodyEncrypted ? decryptSecret(draft.bodyEncrypted)?.trim() : "";
    if (!draft || draft.version !== o.version) throw new MeetError(409, "These notes were changed in another window. Please reload.");
    if (!body) throw new MeetError(400, "There are no notes to save yet.");
    const id = stableUuid("note", ctx.meeting.id, userId, String(draft.version));
    await this.db
      .insert(sessionNotes)
      .values({ id, clientId, appointmentId, authorId: userId, body, agreedActions: o.agreedActions.trim().slice(0, 2000) || null })
      .onConflictDoNothing();
    await this.db
      .update(meetingNotes)
      .set({ filedNoteId: id, bodyEncrypted: "", version: sql`${meetingNotes.version} + 1`, updatedAt: this.now() })
      .where(and(mine, eq(meetingNotes.version, draft.version)));
    await this.deps.audit?.({ actorId: userId, action: "create", entity: "session_notes", entityId: id, subjectClientId: clientId, detail: "saved notes from a ThrivMeet session" });
    return { version: draft.version + 1 };
  }

  /** The client's own words to their practitioner. Optional, and theirs to change until the session ends. */
  async checkin(publicId: string, caller: Caller, o: Checkin): Promise<void> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (viewer.role !== "participant" || !ctx.clientId || viewer.userId !== ctx.clientUserId) throw new MeetError(403, "Only the client can fill this in.");
    if (ctx.phase !== "open" && ctx.phase !== "early") throw new MeetError(409, CLOSED[ctx.phase]);
    const value: Checkin = { privateSpace: o.privateSpace, text: o.text.trim().slice(0, CHECKIN_LIMIT) };
    const bodyEncrypted = encryptSecret(JSON.stringify(value));
    const updatedAt = this.now();
    await this.db
      .insert(meetingCheckins)
      .values({ meetingId: ctx.meeting.id, clientId: ctx.clientId, bodyEncrypted, updatedAt })
      .onConflictDoUpdate({ target: meetingCheckins.meetingId, set: { bodyEncrypted, updatedAt } });
    await this.audit(ctx, viewer.userId, "update", "sent a check-in");
  }

  async feedback(publicId: string, caller: Caller, o: { rating: number; issues: string[]; comment: string }): Promise<void> {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (!viewer.row) throw NOT_FOUND();
    const values = { rating: o.rating, issues: o.issues, comment: o.comment.trim().slice(0, 500) || null };
    await this.db
      .insert(meetingFeedback)
      .values({ participantId: viewer.row.id, meetingId: ctx.meeting.id, ...values })
      .onConflictDoUpdate({ target: meetingFeedback.participantId, set: values });
  }

  /* ------------------------------------------------- what really happened */

  /** A browser's own measurements. It can only ever describe its own connection. */
  async report(publicId: string, caller: Caller, o: { sid: string; left?: boolean } & Measured) {
    const { ctx, viewer } = await this.enterAs(publicId, caller);
    if (!viewer.row) return;
    const now = this.now();
    const { sid, left, ...measured } = o;
    const engine: Engine = UUID.test(sid) ? "direct" : "livekit";
    let phase = ctx.phase;
    if (engine === "direct") {
      // Our own ids, so one we never gave this person describes nothing.
      const [peer] = await this.db.select({ id: meetingPeers.connection }).from(meetingPeers).where(and(eq(meetingPeers.connection, sid), eq(meetingPeers.participantId, viewer.row.id))).limit(1);
      const [known] = peer ? [] : await this.db.select({ id: meetingAttendance.id }).from(meetingAttendance).where(and(eq(meetingAttendance.sid, sid), eq(meetingAttendance.participantId, viewer.row.id))).limit(1);
      if (!known && !peer) return;
      // Running over doesn't end the call, so it doesn't end the record of it.
      if (peer && phase === "over") phase = "open";
      // Their place is free as soon as they go, and the other person sees it.
      if (left) await this.direct.goodbye(sid);
    }
    // Someone who was never let in has no connection to describe. Once out
    // again, they may still finish the report on the one they had.
    if (!mayEnterRoom(phase, { role: viewer.role, admission: viewer.row.admission })) {
      const leftAt = sql`coalesce(${meetingAttendance.leftAt}, ${now.toISOString()}::timestamptz)`;
      await this.db.update(meetingAttendance).set({ ...measured, leftAt }).where(and(eq(meetingAttendance.sid, sid), eq(meetingAttendance.participantId, viewer.row.id)));
      return;
    }
    await this.db
      .insert(meetingAttendance)
      .values({ meetingId: ctx.meeting.id, participantId: viewer.row.id, sid, engine, joinedAt: now, leftAt: left ? now : null, ...measured })
      .onConflictDoUpdate({
        target: meetingAttendance.sid,
        set: { ...measured, ...(left ? { leftAt: sql`coalesce(${meetingAttendance.leftAt}, ${now.toISOString()}::timestamptz)` } : {}) },
        // Someone else's connection id changes nothing.
        setWhere: eq(meetingAttendance.participantId, viewer.row.id),
      });
    await this.begin(ctx.meeting.id, now);
  }

  private async begin(meetingId: string, now: Date) {
    await this.db
      .update(meetings)
      .set({ status: "in_progress", startedAt: sql`coalesce(${meetings.startedAt}, ${now.toISOString()}::timestamptz)`, updatedAt: now })
      .where(and(eq(meetings.id, meetingId), isNull(meetings.endedAt), inArray(meetings.status, ["scheduled", "waiting"])));
  }

  /**
   * One of LiveKit's messages, its signature already checked.
   *
   * May arrive twice, late or out of order; each step lands in the same place
   * however often it runs. It is also a second lock: if someone has got into a
   * room with a pass that should no longer work, they are put out here.
   */
  async webhook(e: { id: string; event: string; createdAt: Date; room?: string; participant?: { identity: string; sid: string; joinedAt: Date | null } }): Promise<"done" | "repeat" | "ignored"> {
    const [seen] = await this.db.select({ id: meetingWebhookEvents.id }).from(meetingWebhookEvents).where(eq(meetingWebhookEvents.id, e.id)).limit(1);
    if (seen) return "repeat";
    const ctx = e.room ? await this.load(eq(meetings.roomName, e.room)) : null;
    if (!ctx) return "ignored";

    if ((e.event === "participant_joined" || e.event === "participant_left") && e.participant && UUID.test(e.participant.identity)) {
      const person = (await this.people(ctx)).find((p) => p.id === e.participant!.identity);
      if (!person) {
        if (e.event === "participant_joined") await this.deps.rooms?.remove(ctx.meeting.roomName, e.participant.identity);
      } else {
        const joinedAt = e.participant.joinedAt ?? e.createdAt;
        const leftAt = e.event === "participant_left" ? e.createdAt : null;
        await this.db
          .insert(meetingAttendance)
          .values({ meetingId: ctx.meeting.id, participantId: person.id, sid: e.participant.sid, joinedAt, leftAt })
          .onConflictDoUpdate({ target: meetingAttendance.sid, set: { meetingId: ctx.meeting.id, participantId: person.id, joinedAt, ...(leftAt ? { leftAt } : {}) } });
        if (e.event === "participant_joined") {
          const role = this.person(ctx, person).role;
          if (person.barred || !mayEnterRoom(ctx.phase, { role, admission: person.admission })) {
            await this.audit(ctx, null, "permission_denied", "put out someone whose pass no longer counted");
            await this.deps.rooms?.remove(ctx.meeting.roomName, person.id);
          } else if (ctx.meeting.engine === "direct") {
            // They were still connecting when the meeting moved. Nobody took
            // them out, so the room closes and their page asks where to go.
            await this.deps.rooms?.close(ctx.meeting.roomName);
          } else {
            await this.begin(ctx.meeting.id, e.createdAt);
          }
        }
      }
    } else if (e.event === "room_finished") {
      // LiveKit's own room. A direct call the meeting has moved to goes on.
      await this.db.update(meetingAttendance).set({ leftAt: e.createdAt }).where(and(eq(meetingAttendance.meetingId, ctx.meeting.id), eq(meetingAttendance.engine, "livekit"), isNull(meetingAttendance.leftAt)));
    }
    await this.db.insert(meetingWebhookEvents).values({ id: e.id, receivedAt: this.now() }).onConflictDoNothing();
    return "done";
  }

  /**
   * The appointment changed: cancelled, moved to another provider, marked, or
   * given to a colleague. The door has already shut, since it reads the
   * appointment; this puts out anyone still inside.
   */
  async appointmentChanged(appointmentId: string): Promise<void> {
    const ctx = await this.load(eq(meetings.appointmentId, appointmentId));
    if (!ctx) return;
    if (ctx.phase === "cancelled" || ctx.phase === "ended") {
      // Moved back to ThrivMeet later, it should open again, so only a real
      // ending is written down.
      const moved = ctx.timing.appointmentStatus === "moved";
      if (moved) await this.tryRoom(ctx.meeting, "close", (r) => r.close(ctx.meeting.roomName));
      else await this.finish(ctx, ctx.phase === "cancelled" ? "cancelled" : "completed", null);
      return;
    }
    // A practitioner who no longer has the session goes back outside.
    const former = await this.db
      .update(meetingParticipants)
      .set({ role: "guest", admission: "removed" })
      .where(and(eq(meetingParticipants.meetingId, ctx.meeting.id), eq(meetingParticipants.role, "host"), ne(meetingParticipants.userId, ctx.hostId)))
      .returning({ id: meetingParticipants.id });
    for (const p of former) await this.tryRoom(ctx.meeting, "remove", (r) => r.remove(ctx.meeting.roomName, p.id));
  }

  /** Someone's account was blocked or closed, or they left the team: out of every meeting, now. */
  async accessEnded(userId: string): Promise<void> {
    const inside = await this.db
      .update(meetingParticipants)
      .set({ admission: "removed", handRaisedAt: null, decidedAt: this.now(), decidedBy: null })
      .where(
        and(
          eq(meetingParticipants.userId, userId),
          inArray(meetingParticipants.admission, ["admitted", "waiting", "removed"]),
          inArray(meetingParticipants.meetingId, this.db.select({ id: meetings.id }).from(meetings).where(isNull(meetings.endedAt)))
        )
      )
      .returning({ id: meetingParticipants.id, meetingId: meetingParticipants.meetingId });
    for (const p of inside) {
      const [m] = await this.db.select({ roomName: meetings.roomName, engine: meetings.engine, startedAt: meetings.startedAt }).from(meetings).where(eq(meetings.id, p.meetingId)).limit(1);
      if (m) await this.tryRoom(m, "remove", (r) => r.remove(m.roomName, p.id));
    }
  }

  /**
   * Hourly: finish meetings whose time has gone, and clear away old
   * bookkeeping. Rooms that ended lately are closed again, in case LiveKit
   * couldn't be reached at the time. Stops after a minute and carries on next
   * hour, so a slow LiveKit can't hold up the rest of the hourly work.
   */
  async sweep(): Promise<{ closed: number }> {
    const now = this.now();
    const open = await this.db
      .select({ id: meetings.id })
      .from(meetings)
      .leftJoin(appointments, eq(appointments.id, meetings.appointmentId))
      .where(and(inArray(meetings.status, ["scheduled", "waiting", "in_progress"]), or(lt(appointments.endsAt, now), lt(meetings.endsAt, now), inArray(appointments.status, ["cancelled_by_client", "cancelled_by_service"]))))
      .limit(200);
    let closed = 0;
    const until = Date.now() + 60_000;
    for (const { id } of open) {
      if (Date.now() > until) break;
      const ctx = await this.load(eq(meetings.id, id));
      if (!ctx || ctx.phase === "open" || ctx.phase === "early") continue;
      const status = ctx.phase === "cancelled" ? "cancelled" : ctx.meeting.startedAt ? "completed" : "expired";
      await this.finish(ctx, status, null);
      await this.db.update(meetingAttendance).set({ leftAt: now }).where(and(eq(meetingAttendance.meetingId, id), isNull(meetingAttendance.leftAt)));
      closed++;
    }
    // A direct call has nobody in the middle to say when someone left, if their
    // browser closed without a word. The last time it spoke to us is when.
    const silent = await this.db.delete(meetingPeers).where(lt(meetingPeers.seenAt, new Date(now.getTime() - 120_000))).returning({ connection: meetingPeers.connection, seenAt: meetingPeers.seenAt });
    for (const p of silent) await this.db.update(meetingAttendance).set({ leftAt: p.seenAt }).where(and(eq(meetingAttendance.sid, p.connection), isNull(meetingAttendance.leftAt)));
    const ended = await this.db.select({ roomName: meetings.roomName, engine: meetings.engine, startedAt: meetings.startedAt }).from(meetings).where(gt(meetings.endedAt, new Date(now.getTime() - 3 * 3_600_000))).limit(100);
    for (const m of ended) {
      if (Date.now() > until) break;
      await this.tryRoom(m, "close", (r) => r.close(m.roomName));
    }
    await this.direct.tidy();
    await this.db.delete(meetingFailures).where(lt(meetingFailures.createdAt, new Date(now.getTime() - 90 * 86_400_000)));
    await this.db.delete(meetingWebhookEvents).where(lt(meetingWebhookEvents.receivedAt, new Date(now.getTime() - 7 * 86_400_000)));
    return { closed };
  }

  /** Sessions of this practitioner's with someone in the waiting room. Times only. */
  async waitingFor(actor: Actor): Promise<{ publicId: string; startsAt: string; count: number }[]> {
    const now = this.now();
    const rows = await this.db
      .select({ publicId: meetings.publicId, startsAt: sql<Date>`coalesce(${appointments.startsAt}, ${meetings.startsAt})`.mapWith(meetings.createdAt), n: sql<number>`count(*)::int` })
      .from(meetingParticipants)
      .innerJoin(meetings, eq(meetings.id, meetingParticipants.meetingId))
      .leftJoin(appointments, eq(appointments.id, meetings.appointmentId))
      .where(
        and(
          eq(meetingParticipants.admission, "waiting"),
          gt(meetingParticipants.seenAt, new Date(now.getTime() - WAITING_STALE_MS)),
          isNull(meetings.endedAt),
          or(and(eq(appointments.practitionerId, actor.userId), eq(appointments.status, "scheduled"), eq(appointments.provider, "thrivmeet")), eq(meetings.hostId, actor.userId))
        )
      )
      .groupBy(meetings.publicId, appointments.startsAt, meetings.startsAt);
    return rows.map((r) => ({ publicId: r.publicId, startsAt: r.startsAt.toISOString(), count: r.n }));
  }

  /** A call for the team, with no client: supervision, a chat, or trying ThrivMeet out. */
  async createTeamCall(actor: Actor, o: { startsAt: Date; minutes: number; engine?: Engine | null }): Promise<{ publicId: string }> {
    if (!isStaff(actor)) throw new MeetError(403, "Only staff can start a team call.");
    if (![30, 60, 90, 120].includes(o.minutes)) throw new MeetError(400, "Choose how long the call is for.");
    const [row] = await this.db
      .insert(meetings)
      .values({
        publicId: newPublicId(),
        roomName: newRoomName(),
        hostId: actor.userId,
        startsAt: o.startsAt,
        endsAt: new Date(o.startsAt.getTime() + o.minutes * 60_000),
        e2eeKeyEncrypted: encryptSecret(newMediaKey()),
        // An administrator trying one out. Everyone else gets whatever is set.
        engine: can(actor, "meet:manage") ? (o.engine ?? null) : null,
      })
      .returning({ publicId: meetings.publicId });
    return row;
  }
}

export function parseCheckin(json: string | null): Checkin | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as Partial<Checkin>;
    const p = v.privateSpace;
    return { privateSpace: p === "yes" || p === "partly" || p === "no" ? p : null, text: typeof v.text === "string" ? v.text : "" };
  } catch {
    return null;
  }
}
