import { and, eq, gt, lt, lte, ne, or, sql } from "drizzle-orm";
import { meetingPeers, meetingSignals, meetings } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto-core";
import type { Rooms } from "./livekit";
import type { Db } from "./service";
import type { Relay } from "./turn";

/**
 * Direct calls: how two browsers find each other without LiveKit.
 *
 * Each browser asks our server for its messages, every half second while it is
 * connecting and every few seconds after that. The messages wait in the
 * database, so it makes no difference which copy of our server answers, and
 * nothing depends on LiveKit. Sound and picture never come this way.
 *
 * Whether someone may be here at all is ./service's decision, made again at
 * every request. This file only keeps the two places and passes messages on.
 */

/** Someone not heard from for this long has gone, and their place may be taken. */
export const PEER_GONE_MS = 45_000;
/** Messages nobody collected. */
const SIGNAL_KEEP_MS = 120_000;
/** More than any real connection needs. */
const MOST_WAITING = 400;

export const SIGNAL_KINDS = ["offer", "answer", "ice"] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export type Outgoing = { to: string; kind: SignalKind; body: string };
export type Incoming = { id: number; from: string | null; kind: string; body: string };

/** Only relayed routes, with the hidden address behind them blanked out. */
export function relayedOnly(body: string): string | null {
  if (/\btyp (?:host|srflx|prflx)\b/.test(body)) {
    // An offer may list several routes; keep the lines that are allowed.
    const kept = body.split(/(\\r\\n|\r?\n)/).filter((line) => !/\btyp (?:host|srflx|prflx)\b/.test(line)).join("");
    if (/\btyp (?:host|srflx|prflx)\b/.test(kept) || kept.length < body.length / 4) return null;
    body = kept;
  }
  return body.replace(/\braddr \S+ rport \d+/g, "raddr 0.0.0.0 rport 0");
}

/** Relay passes one connection can have at a time: the one in use, and a newer one or two being tried. */
const PASSES_HELD = 3;

export class DirectRooms implements Rooms {
  constructor(
    private readonly db: Db,
    private readonly relay: Relay | null,
    private readonly now: () => Date
  ) {}

  private meeting(room: string) {
    return this.db.select({ id: meetings.id }).from(meetings).where(eq(meetings.roomName, room));
  }

  /** Cancelling the relay pass is a second lock: they are already out. So it may fail. */
  private async cancel(held: (string | null)[]) {
    for (const user of held.flatMap((h) => h?.split(" ") ?? [])) {
      if (user && this.relay) await this.relay.cancel(user).catch((err) => console.error("[meet] relay pass not cancelled", err instanceof Error ? err.name : "error"));
    }
  }

  /** Take one of the two places. Null when someone else has it. */
  async take(o: { meetingId: string; participantId: string; host: boolean; relayUser: string | null }): Promise<{ connection: string } | null> {
    const now = this.now();
    const place = o.host ? 0 : 1;
    const connection = crypto.randomUUID();
    // They may have had the other place: a session given to a colleague, say.
    await this.db.delete(meetingPeers).where(and(eq(meetingPeers.participantId, o.participantId), or(ne(meetingPeers.meetingId, o.meetingId), ne(meetingPeers.place, place))));
    const [before] = await this.db.select().from(meetingPeers).where(and(eq(meetingPeers.meetingId, o.meetingId), eq(meetingPeers.place, place))).limit(1);
    const values = { participantId: o.participantId, connection, relayUser: o.relayUser, joinedAt: now, seenAt: now };
    const [mine] = await this.db
      .insert(meetingPeers)
      .values({ meetingId: o.meetingId, place, ...values })
      .onConflictDoUpdate({
        target: [meetingPeers.meetingId, meetingPeers.place],
        set: values,
        setWhere: or(eq(meetingPeers.participantId, o.participantId), lt(meetingPeers.seenAt, new Date(now.getTime() - PEER_GONE_MS))),
      })
      .returning({ connection: meetingPeers.connection });
    if (!mine) return null;
    if (before) {
      await this.db.delete(meetingSignals).where(eq(meetingSignals.toConnection, before.connection));
      await this.cancel([before.relayUser]);
    }
    return mine;
  }

  async peers(meetingId: string) {
    return this.db.select().from(meetingPeers).where(eq(meetingPeers.meetingId, meetingId));
  }

  async seen(connection: string) {
    await this.db.update(meetingPeers).set({ seenAt: this.now() }).where(eq(meetingPeers.connection, connection));
  }

  /**
   * Another pass for the same connection. The one before may still be carrying
   * the call, so both are remembered and can both be cancelled; older ones go.
   * False when the connection has closed meanwhile.
   */
  async renew(connection: string, user: string | null): Promise<boolean> {
    const [peer] = await this.db
      .update(meetingPeers)
      .set({ relayUser: sql`concat_ws(' ', ${meetingPeers.relayUser}, ${user}::text)` })
      .where(eq(meetingPeers.connection, connection))
      .returning({ held: meetingPeers.relayUser });
    if (!peer) {
      await this.cancel([user]);
      return false;
    }
    const names = peer.held?.split(" ") ?? [];
    if (names.length > PASSES_HELD) {
      const keep = names.slice(-PASSES_HELD).join(" ");
      // Only if nobody has added another since; they will tidy up instead.
      const [done] = await this.db.update(meetingPeers).set({ relayUser: keep }).where(and(eq(meetingPeers.connection, connection), eq(meetingPeers.relayUser, peer.held!))).returning({ place: meetingPeers.place });
      if (done) await this.cancel(names.slice(0, -PASSES_HELD));
    }
    return true;
  }

  /** Says goodbye, if this is still their connection. */
  async goodbye(connection: string) {
    const gone = await this.db.delete(meetingPeers).where(eq(meetingPeers.connection, connection)).returning({ relayUser: meetingPeers.relayUser });
    await this.db.delete(meetingSignals).where(eq(meetingSignals.toConnection, connection));
    await this.cancel(gone.map((g) => g.relayUser));
  }

  async send(meetingId: string, from: string | null, messages: { to: string; kind: string; body: string }[]): Promise<boolean> {
    if (messages.length === 0) return true;
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(meetingSignals).where(eq(meetingSignals.toConnection, messages[0].to));
    if (n + messages.length > MOST_WAITING) return false;
    await this.db.insert(meetingSignals).values(messages.map((m) => ({ meetingId, toConnection: m.to, fromConnection: from, kind: m.kind, bodyEncrypted: encryptSecret(m.body), createdAt: this.now() })));
    return true;
  }

  /** What is waiting for a connection, oldest first. Everything up to `after` has arrived, so it is deleted. */
  async collect(connection: string, after: number): Promise<Incoming[]> {
    if (after > 0) await this.db.delete(meetingSignals).where(and(eq(meetingSignals.toConnection, connection), lte(meetingSignals.id, after)));
    const rows = await this.db.select().from(meetingSignals).where(and(eq(meetingSignals.toConnection, connection), gt(meetingSignals.id, after))).orderBy(meetingSignals.id).limit(100);
    return rows.flatMap((r) => {
      const body = decryptSecret(r.bodyEncrypted);
      return body === null ? [] : [{ id: r.id, from: r.fromConnection, kind: r.kind, body }];
    });
  }

  async tidy() {
    await this.db.delete(meetingSignals).where(lt(meetingSignals.createdAt, new Date(this.now().getTime() - SIGNAL_KEEP_MS)));
  }

  /* ---- what a host can do, the same as with LiveKit ---- */

  async open() {}

  async close(room: string) {
    const gone = await this.db.delete(meetingPeers).where(eq(meetingPeers.meetingId, this.meeting(room))).returning({ relayUser: meetingPeers.relayUser });
    await this.db.delete(meetingSignals).where(eq(meetingSignals.meetingId, this.meeting(room)));
    await this.cancel(gone.map((g) => g.relayUser));
  }

  async remove(room: string, identity: string) {
    const [gone] = await this.db
      .delete(meetingPeers)
      .where(and(eq(meetingPeers.meetingId, this.meeting(room)), eq(meetingPeers.participantId, identity)))
      .returning({ connection: meetingPeers.connection, relayUser: meetingPeers.relayUser });
    if (!gone) return;
    await this.db.delete(meetingSignals).where(or(eq(meetingSignals.toConnection, gone.connection), eq(meetingSignals.fromConnection, gone.connection)));
    await this.cancel([gone.relayUser]);
  }

  private async tell(room: string, identity: string, kind: string, body: string): Promise<boolean> {
    const [peer] = await this.db.select().from(meetingPeers).where(and(eq(meetingPeers.meetingId, this.meeting(room)), eq(meetingPeers.participantId, identity))).limit(1);
    return !!peer && this.send(peer.meetingId, null, [{ to: peer.connection, kind, body }]);
  }

  /** Their own page mutes them. Nothing in the middle could do it for them. */
  async mute(room: string, identity: string, source: "mic" | "camera") {
    return this.tell(room, identity, "mute", source);
  }

  /** Both pages read what is allowed from our server, and ignore anything sent without it. */
  async allow(room: string) {
    await this.nudge(room);
  }

  async mark(room: string, identity: string, attributes: Record<string, string>) {
    if (attributes.ask) await this.tell(room, identity, "ask", attributes.ask);
  }

  async nudge(room: string) {
    await this.db.update(meetings).set({ changes: sql`${meetings.changes} + 1` }).where(eq(meetings.roomName, room));
  }

  async people(room: string) {
    const rows = await this.db.select().from(meetingPeers).where(eq(meetingPeers.meetingId, this.meeting(room)));
    return rows.map((p) => ({ identity: p.participantId, sid: p.connection, joinedAt: p.joinedAt }));
  }

  async live() {
    const rows = await this.db.select({ meetingId: meetingPeers.meetingId }).from(meetingPeers).where(gt(meetingPeers.seenAt, new Date(this.now().getTime() - PEER_GONE_MS)));
    return { rooms: new Set(rows.map((r) => r.meetingId)).size, people: rows.length };
  }
}
