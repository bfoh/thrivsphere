import type { LocalAudioTrack, LocalVideoTrack } from "livekit-client";
import type { Pass } from "./api";
import type { Choices } from "./media";

/**
 * What the meeting needs from whatever carries its sound and picture.
 *
 * Two things do this: LiveKit (./engine-livekit) and a direct call between two
 * browsers (./engine-direct). Our server says which, and only that one is ever
 * loaded. Everything else, from the chat to the buttons, is written once
 * against this file and can't tell them apart.
 */

/** A camera, screen or voice that can be shown or played. The same thing keeps the same id. */
export type Feed = { id: string; attach(el: HTMLMediaElement): () => void };

/** 3 strong, 2 good, 1 weak, 0 lost. Null until it is known. */
export type Signal = 0 | 1 | 2 | 3 | null;

/** Someone in the call, as the screen needs to know them. Names and roles come from our server, not from here. */
export type Member = {
  id: string;
  me: boolean;
  /** In the meeting, but the two browsers haven't found each other yet. */
  joining: boolean;
  speaking: boolean;
  signal: Signal;
  mic: boolean;
  camera: Feed | null;
  /** Their camera is on, but held back for now so that their voice gets through. */
  held: boolean;
  screen: Feed | null;
  /** To be played, never shown. Empty for yourself. */
  sounds: Feed[];
};

export type Source = "mic" | "camera";
export type Tracks = { audio: LocalAudioTrack | null; video: LocalVideoTrack | null };
export type Quality = "full" | "low" | "sound";

/** Small messages between the people in a call. Never anything that gives someone power. */
export type Topic = "chat" | "react" | "board" | "draw" | "together";
export type IncomingFile = { from: string; name: string; size: number | undefined; read(onProgress: (p: number) => void): Promise<BlobPart[]> };

/**
 * Why a connection stopped for good. "elsewhere" is another tab or device;
 * "lost" is worth trying again, and our server will say if it isn't.
 */
export type Stopped = "elsewhere" | "removed" | "lost";

export type Events = {
  /** Who is here, or what they are sending, is different. */
  changed(): void;
  message(topic: Topic, text: string, from: string): void;
  file(file: IncomingFile): void;
  /** Something about the meeting itself changed: ask our server. */
  nudge(): void;
  /** Trouble, which may mend itself; and mended. `theirs` when it is the other person who has gone quiet. */
  down(theirs: boolean): void;
  up(): void;
  /** The other person has gone, so there is nothing left to mend. */
  alone(): void;
  stopped(why: Stopped): void;
  arrived(id: string): void;
  /** The host muted this person, or asks them to switch something on. */
  muted(source: Source): void;
  asked(source: Source): void;
  deviceStopped(): void;
  screenGone(id: string): void;
  /** Something couldn't be unscrambled. */
  scrambled(): void;
};

export interface Engine {
  readonly name: Pass["engine"];
  /** How this engine looks after the picture by itself, so nothing else does it twice. */
  readonly paces: boolean;
  /** Resolves with this connection's id once it is up. May be called again after it has stopped. */
  connect(pass: Pass): Promise<string>;
  /** The microphone and camera from the preview. Throws the first problem, having tried both. */
  put(tracks: Tracks): Promise<{ audio: boolean; video: boolean }>;
  /** The microphone and camera back again, still running, to carry over to the next connection. */
  give(): Tracks;
  members(): Member[];
  mine(): { mic: boolean; camera: boolean; screen: boolean };
  track(source: "camera"): LocalVideoTrack | undefined;
  track(source: "mic"): LocalAudioTrack | undefined;
  setMic(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setScreen(on: boolean): Promise<void>;
  choose(c: Partial<Choices>): Promise<void>;
  /** How much picture this person's connection can take. */
  receive(q: Quality): void;
  send(topic: Topic, text: string, to?: string): Promise<void>;
  sendFile(file: File, type: string, onProgress: (p: number) => void): Promise<void>;
  /** Whether nobody but the people in the call can see or hear it, as far as this browser can tell. */
  secure(): boolean;
  canPlay(): boolean;
  play(): Promise<void>;
  /** The browser's own figures, keyed so that each can be followed over time. `quick` is enough to tell whether anything is arriving. */
  stats(quick?: boolean): Promise<[string, RTCStatsReport][]>;
  route(): "direct" | "relay" | undefined;
  /** The phone has come back from being locked, or the network has changed. */
  resumed(): void;
  /** Let go of everything. Not used again. */
  close(): void;
}

/** A family and whether it is a phone, so that a fault with one browser shows up. Nothing that would pick a person out. */
export function browserKind(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): string {
  const family = /SamsungBrowser/.test(ua) ? "samsung" : /Edg/.test(ua) ? "edge" : /Firefox|FxiOS/.test(ua) ? "firefox" : /Chrome|CriOS/.test(ua) ? "chrome" : /Safari/.test(ua) ? "safari" : "other";
  return /Mobi|Android|iPhone|iPad/.test(ua) ? `${family} phone` : family;
}
