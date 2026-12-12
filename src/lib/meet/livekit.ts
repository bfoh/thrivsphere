import { AccessToken, RoomServiceClient, TrackSource, TrackType, WebhookReceiver, type WebhookEvent } from "livekit-server-sdk";
import type { Allowed, MeetingRole } from "./rules";

/**
 * The only file that speaks to LiveKit from the server.
 *
 * LiveKit is told a random room name and a random id for each person. It is
 * never told who they are, what the meeting is, or the encryption key. Browsers
 * are never given the key and secret here, nor any power over a room: host
 * controls go through our own server, which checks them first.
 *
 * Moving to another LiveKit plan, or to a server of our own, only changes the
 * three environment variables.
 */

export type LiveKitConfig = {
  /** wss://… as the browser needs it. */
  url: string;
  apiKey: string;
  apiSecret: string;
};

export function liveKitConfig(env: Record<string, string | undefined> = process.env): LiveKitConfig | null {
  const url = env.LIVEKIT_URL?.trim().replace(/\/+$/, "");
  const apiKey = env.LIVEKIT_API_KEY?.trim();
  const apiSecret = env.LIVEKIT_API_SECRET?.trim();
  if (!url || !apiKey || !apiSecret) return null;
  // Sound and picture must never leave a browser unencrypted. ws:// is for a
  // LiveKit server running on the developer's own computer only.
  if (!/^wss:\/\//.test(url) && !/^ws:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) return null;
  return { url, apiKey, apiSecret };
}

/** Passes are used within seconds. One copied from a browser is worthless soon after. */
export const PASS_SECONDS = 60;

const SOURCES = (a: Allowed) => [
  TrackSource.CAMERA,
  TrackSource.MICROPHONE,
  ...(a.share ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : []),
];

/** A pass for one person into one room, with the least it needs. Never admin. */
export async function roomPass(config: LiveKitConfig, o: { room: string; identity: string; role: MeetingRole; allowed: Allowed }): Promise<string> {
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: o.identity,
    ttl: PASS_SECONDS,
    attributes: { role: o.role },
  });
  token.addGrant({
    roomJoin: true,
    room: o.room,
    canPublish: true,
    canPublishSources: SOURCES(o.allowed),
    canSubscribe: true,
    canPublishData: o.allowed.chat,
    canUpdateOwnMetadata: false,
  });
  return token.toJwt();
}

export type LiveParticipant = { identity: string; sid: string; joinedAt: Date | null };

/** What the service needs from a room. Tests use a pretend one. */
export interface Rooms {
  open(room: string, mostPeople?: number): Promise<void>;
  close(room: string): Promise<void>;
  remove(room: string, identity: string): Promise<void>;
  mute(room: string, identity: string, source: "mic" | "camera"): Promise<boolean>;
  allow(room: string, identity: string, allowed: Allowed): Promise<void>;
  /** Small public facts about a person: a raised hand, a request to unmute. */
  mark(room: string, identity: string, attributes: Record<string, string>): Promise<void>;
  /** Tells everyone in the room to ask us again. Carries nothing itself. */
  nudge(room: string): Promise<void>;
  people(room: string): Promise<LiveParticipant[]>;
  live(): Promise<{ rooms: number; people: number }>;
}

/** LiveKit's answer when the person or room has already gone, which is fine. */
function gone(err: unknown): boolean {
  const e = err as { code?: string; status?: number };
  return e?.code === "not_found" || e?.status === 404;
}

export function liveKitRooms(config: LiveKitConfig): Rooms {
  const client = new RoomServiceClient(config.url.replace(/^ws/, "http"), config.apiKey, config.apiSecret, { requestTimeout: 8 });
  const unlessGone = async <T>(p: Promise<T>): Promise<T | null> => {
    try {
      return await p;
    } catch (err) {
      if (gone(err)) return null;
      throw err;
    }
  };
  return {
    async open(room, mostPeople = 20) {
      // Harmless when it already exists. Closes itself a minute after the last person goes.
      await client.createRoom({ name: room, emptyTimeout: 300, departureTimeout: 60, maxParticipants: mostPeople });
    },
    async close(room) {
      await unlessGone(client.deleteRoom(room));
    },
    async remove(room, identity) {
      // LiveKit Cloud then refuses passes from before this time. It counts whole
      // seconds, so the next one is used: a pass made earlier in this one counts too.
      await unlessGone(client.removeParticipant(room, identity, { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 1) }));
    },
    async mute(room, identity, source) {
      const p = await unlessGone(client.getParticipant(room, identity));
      const want = source === "mic" ? TrackSource.MICROPHONE : TrackSource.CAMERA;
      const track = p?.tracks.find((t) => t.source === want && !t.muted && t.type !== TrackType.DATA);
      if (!track) return false;
      await unlessGone(client.mutePublishedTrack(room, identity, track.sid, true));
      return true;
    },
    async allow(room, identity, a) {
      await unlessGone(
        client.updateParticipant(room, identity, {
          permission: { canPublish: true, canPublishSources: SOURCES(a), canSubscribe: true, canPublishData: a.chat, canUpdateMetadata: false, hidden: false },
        })
      );
    },
    async mark(room, identity, attributes) {
      await unlessGone(client.updateParticipant(room, identity, { attributes }));
    },
    async nudge(room) {
      await unlessGone(client.updateRoomMetadata(room, String(Date.now())));
    },
    async people(room) {
      const list = (await unlessGone(client.listParticipants(room))) ?? [];
      return list.map((p) => ({ identity: p.identity, sid: p.sid, joinedAt: p.joinedAt ? new Date(Number(p.joinedAt) * 1000) : null }));
    },
    async live() {
      const rooms = await client.listRooms();
      return { rooms: rooms.filter((r) => r.numParticipants > 0).length, people: rooms.reduce((n, r) => n + r.numParticipants, 0) };
    },
  };
}

/** A webhook's contents, once its signature has been checked. Throws if it isn't LiveKit's. */
export function readWebhook(config: LiveKitConfig, body: string, authorization: string | null): Promise<WebhookEvent> {
  return new WebhookReceiver(config.apiKey, config.apiSecret).receive(body, authorization ?? undefined);
}
