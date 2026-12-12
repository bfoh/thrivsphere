import { AccessToken } from "livekit-server-sdk";
import { sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Actor, Role } from "@/lib/authz";
import { testDb } from "@/lib/mail/testing/setup";
import type { LiveKitConfig, Rooms } from "../livekit";
import type { Allowed } from "../rules";
import { MeetService, ensureMeeting, type AuditEvent, type Caller, type Pass } from "../service";
import type { Settings } from "../rules";
import type { Relay } from "../turn";

export const config: LiveKitConfig = { url: "wss://test.livekit.cloud", apiKey: "devkey", apiSecret: "a-test-secret-of-at-least-32-characters" };

/** Remembers what it was told to do. Used only by the tests. */
export class FakeRooms implements Rooms {
  rooms = new Set<string>();
  log: string[] = [];
  permissions = new Map<string, Allowed>();
  attributes = new Map<string, Record<string, string>>();
  down = false;
  private do(what: string) {
    if (this.down) throw new Error("LiveKit is away");
    this.log.push(what);
  }
  async open(room: string) { this.do("open"); this.rooms.add(room); }
  async close(room: string) { this.do("close"); this.rooms.delete(room); }
  async remove(_: string, id: string) { this.do(`remove ${id}`); }
  async mute(_: string, id: string, source: string) { this.do(`mute ${source} ${id}`); return true; }
  async allow(_: string, id: string, a: Allowed) { this.do(`allow ${id}`); this.permissions.set(id, a); }
  async mark(_: string, id: string, a: Record<string, string>) { this.do(`mark ${id}`); this.attributes.set(id, { ...this.attributes.get(id), ...a }); }
  async nudge() { this.do("nudge"); }
  async people() { return []; }
  async live() { return { rooms: this.rooms.size, people: 0 }; }
}

/** Hands out numbered passes. Used only by the tests. */
export class FakeRelay implements Relay {
  made: string[] = [];
  cancelled: string[] = [];
  down = false;
  async pass() {
    if (this.down) throw new Error("the relay is away");
    const user = `relay-${this.made.length + 1}`;
    this.made.push(user);
    return { user, servers: [{ urls: ["stun:stun.example:3478"] }, { urls: ["turn:turn.example:3478?transport=udp"], username: user, credential: "secret" }] };
  }
  async cancel(user: string) {
    this.cancelled.push(user);
  }
}

export function onLiveKit(p: Pass) {
  if (p.engine !== "livekit") throw new Error("not on LiveKit");
  return p;
}
export function onDirect(p: Pass) {
  if (p.engine !== "direct") throw new Error("not a direct call");
  return p;
}

export async function meetWorld(settings: Partial<Settings> = {}) {
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");
  const db = await testDb();
  await db.execute(sql`truncate table meeting_webhook_events, meeting_usage_alerts, meeting_settings`);
  if (Object.keys(settings).length) await db.insert(schema.meetingSettings).values({ id: 1, ...settings });
  const set = (change: Partial<Settings>) => db.insert(schema.meetingSettings).values({ id: 1, ...change }).onConflictDoUpdate({ target: schema.meetingSettings.id, set: change });
  const relay = new FakeRelay();
  const clock = { now: new Date("2026-12-14T13:50:00Z") };
  const rooms = new FakeRooms();
  const audits: AuditEvent[] = [];
  const notices: string[] = [];
  const service = new MeetService({
    db, config, rooms, relay, now: () => clock.now,
    audit: async (e) => void audits.push(e),
    notifyWaiting: async ({ hostId }) => void notices.push(hostId),
  });

  const user = async (name: string, role: Role): Promise<Actor> => {
    const [row] = await db.insert(schema.users).values({ authId: `auth-${name}`, email: `${name}@elsewhere.test`, displayName: name, role, status: "active" }).returning();
    return { userId: row.id, role, status: "active" };
  };
  const client = async (name: string): Promise<Actor & { clientId: string }> => {
    const actor = await user(name, "client");
    const [row] = await db.insert(schema.clients).values({ userId: actor.userId, preferredName: name, email: `${name}@elsewhere.test` }).returning();
    return { ...actor, clientId: row.id };
  };
  const book = async (practitioner: Actor, who: { clientId: string }, o: { at?: string; provider?: "thrivmeet" | "zoom"; link?: string | null } = {}) => {
    const startsAt = new Date(o.at ?? "2026-12-14T14:00:00Z");
    const [row] = await db
      .insert(schema.appointments)
      .values({ clientId: who.clientId, practitionerId: practitioner.userId, startsAt, endsAt: new Date(startsAt.getTime() + 50 * 60_000), provider: o.provider ?? "thrivmeet", meetingLinkEncrypted: o.link ?? null })
      .returning();
    return row;
  };
  const as = (actor: Actor | null, guestSecret: string | null = null): Caller => ({ actor, guestSecret });

  const patience = await user("Patience", "founder");
  const lucy = await user("Lucy", "practitioner");
  const cara = await client("Cara");
  const dan = await client("Dan");
  const appointment = await book(patience, cara);
  const { publicId: id, id: meetingId } = await ensureMeeting(db, appointment.id);
  /** The person's own row id, as the page sees it. */
  const me = async (caller: Caller) => {
    const s = await service.snapshot(id, caller);
    return s.access === "ok" ? s.me!.id : null;
  };
  const host = async () => {
    const s = await service.snapshot(id, as(patience));
    if (s.access !== "ok" || !s.host) throw new Error("not the host");
    return { ...s, host: s.host };
  };
  return { db, schema, clock, rooms, relay, set, audits, notices, service, user, client, book, as, patience, lucy, cara, dan, appointment, id, meetingId, me, host };
}

/** A webhook as LiveKit signs it: a token holding the hash of the body. */
export async function signedWebhook(event: Record<string, unknown>, secret = config.apiSecret) {
  const body = JSON.stringify(event);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const token = new AccessToken(config.apiKey, secret, { ttl: 60 });
  token.sha256 = Buffer.from(digest).toString("base64");
  return { body, authorization: await token.toJwt() };
}
