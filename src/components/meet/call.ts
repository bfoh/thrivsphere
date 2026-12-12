"use client";

import {
  ConnectionQuality,
  DisconnectReason,
  ExternalE2EEKeyProvider,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  VideoQuality,
  createLocalVideoTrack,
  isE2EESupported,
  type LocalAudioTrack,
  type LocalVideoTrack,
  type RemoteParticipant,
  type RemoteTrackPublication,
} from "livekit-client";
import { ApiError, post, type Pass } from "./api";
import { EMPTY_BOARD, apply, readOp, readState, type BoardState, type Op } from "./board";
import { fileProblem, safeName, typeFor } from "./files";
import { VOICE, applyBackground, type Choices } from "./media";

/**
 * One visit to a meeting, from pressing Join to leaving.
 *
 * Owns the LiveKit room and everything that must outlive any one part of the
 * screen: getting back in after a dropped connection, protecting the sound when
 * the connection is weak, the chat, the drawing, and letting go of the camera
 * and microphone at the end. The screen only shows what is here.
 */

export type Over = "left" | "ended" | "removed" | "elsewhere" | "closed" | "lost" | "insecure";
export type Quality = "full" | "low" | "sound";
export type ChatItem =
  | { id: string; kind: "text"; from: string; at: number; text: string }
  | { id: string; kind: "file"; from: string; at: number; name: string; size: number; progress: number; url: string | null; failed: string | null };
export type Notice = { id: number; tone: "info" | "warn"; text: string; action?: { label: string; run: () => void } };
export type Float = { id: number; emoji: string; from: string };

export type CallState = {
  phase: "joining" | "live" | "reconnecting" | "over";
  over: Over | null;
  message: string | null;
  quality: Quality;
  /** Whether the quality was chosen by the person or by us. */
  automatic: boolean;
  speakerSaid: string | undefined;
  chat: ChatItem[];
  unread: number;
  board: BoardState;
  notices: Notice[];
  floats: Float[];
  /** A host asking for the microphone or camera. Only this person can say yes. */
  ask: "mic" | "camera" | null;
  scrambled: boolean;
  /** Nothing has arrived for a few seconds, though the connection hasn't been given up on yet. */
  stalled: boolean;
  startedAt: number | null;
};

export const REACTIONS = ["👍", "❤️", "👏", "😊", "😂", "🎉"];
export const CHAT_LIMIT = 2000;
const RETRY = [0, 1000, 2000, 4000, 6000, 8000, 10_000];
const GIVE_UP_MS = 120_000;
const decode = new TextDecoder();
const encode = new TextEncoder();
const newId = () => crypto.randomUUID();

export class Call {
  readonly room: Room;
  private readonly keys = new ExternalE2EEKeyProvider();
  private readonly worker: Worker | null;
  private state: CallState = {
    phase: "joining", over: null, message: null, quality: "full", automatic: true, speakerSaid: undefined,
    chat: [], unread: 0, board: EMPTY_BOARD, notices: [], floats: [], ask: null, scrambled: false, stalled: false, startedAt: null,
  };
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  private pulse: ReturnType<typeof setInterval> | null = null;
  private heard = { count: -1, at: 0 };
  private finished = false;
  /** Whether this person wants their microphone and camera on, so a reconnection puts back what they had. */
  private want = { mic: false, camera: false };
  private seq = 0;
  private ticks = 0;
  private chatOpen = false;
  private lastAsk = "";
  private poorSince = 0;
  /** How many checks in a row have found other people's voices breaking up. */
  private choppy = 0;
  private goodSince = 0;
  private lock: { release(): Promise<void> } | null = null;
  private meter = { sid: "", joinMs: 0, reconnects: 0, reconnectMs: 0, downAt: 0, received: 0, sent: 0, lost: 0, packets: 0, rtt: 0, last: new Map<string, number>() };
  private isHost: (identity: string) => boolean = () => false;
  private onNudge: () => void = () => {};
  private onNoBackground: () => void = () => {};
  /**
   * `isHost` is from our server's list, never from anything a browser claims.
   * `onNudge` means the meeting changed: ask our server what's new.
   */
  wire(o: { isHost: (identity: string) => boolean; onNudge: () => void; onNoBackground: () => void }) {
    this.onNoBackground = o.onNoBackground;
    this.isHost = o.isHost;
    this.onNudge = o.onNudge;
  }

  constructor(
    private readonly id: string,
    private readonly choices: Choices
  ) {
    this.worker = isE2EESupported() ? new Worker(new URL("./e2ee.worker.ts", import.meta.url), { type: "module" }) : null;
    this.room = new Room({
      // Ask for no more picture than is being shown, and send no more than is being watched.
      adaptiveStream: { pixelDensity: "screen", pauseVideoInBackground: true },
      dynacast: true,
      disconnectOnPageLeave: true,
      stopLocalTrackOnUnpublish: true,
      audioCaptureDefaults: { ...VOICE, deviceId: choices.mic },
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution, deviceId: choices.camera },
      audioOutput: choices.speaker ? { deviceId: choices.speaker } : undefined,
      publishDefaults: {
        simulcast: true,
        videoCodec: "vp8",
        videoEncoding: VideoPresets.h720.encoding,
        videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
        // Sharing is mostly slides and documents: sharp and slow beats soft and smooth.
        screenShareEncoding: { maxBitrate: 1_800_000, maxFramerate: 10 },
        screenShareSimulcastLayers: [],
        dtx: true,
        degradationPreference: "balanced",
      },
      ...(this.worker ? { encryption: { keyProvider: this.keys, worker: this.worker } } : {}),
    });
    this.listen();
  }

  /* ------------------------------------------------------- for the screen */

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  get = () => this.state;
  private set(change: Partial<CallState>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((fn) => fn());
  }
  private after(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }
  notify(text: string, o: { tone?: Notice["tone"]; action?: Notice["action"]; ms?: number } = {}) {
    const n: Notice = { id: ++this.seq, tone: o.tone ?? "info", text, action: o.action };
    this.set({ notices: [...this.state.notices.filter((x) => x.text !== text), n].slice(-4) });
    this.after(o.ms ?? (o.action ? 15_000 : 6000), () => this.dismiss(n.id));
  }
  dismiss(id: number) {
    this.set({ notices: this.state.notices.filter((n) => n.id !== id) });
  }

  /* -------------------------------------------------------------- coming in */

  async start(tracks: { audio: LocalAudioTrack | null; video: LocalVideoTrack | null }): Promise<void> {
    const began = performance.now();
    this.want = { mic: !!tracks.audio, camera: !!tracks.video };
    const gotIn = await this.connect();
    if (!gotIn) {
      tracks.audio?.stop();
      if (tracks.video) void tracks.video.stopProcessor().catch(() => {}).finally(() => tracks.video!.stop());
      return;
    }
    this.meter.joinMs = performance.now() - began;
    const me = this.room.localParticipant;
    // Sound first, so nobody waits in silence for a camera.
    if (tracks.audio) await me.publishTrack(tracks.audio).catch(() => this.notify("Your microphone didn't connect. Press the microphone button to try again.", { tone: "warn" }));
    if (tracks.video) await me.publishTrack(tracks.video).catch(() => this.notify("Your camera didn't connect. Press the camera button to try again.", { tone: "warn" }));
    if (this.finished) this.release();
    this.ticker = setInterval(() => void this.tick(), 5000);
    this.pulse = setInterval(() => void this.listenForPulse(), 1000);
    void this.report();
  }

  /** Ask our server for a fresh pass and use it, trying again while that could still help. */
  private async connect(): Promise<boolean> {
    const until = Date.now() + GIVE_UP_MS;
    for (let i = 0; !this.finished; i++) {
      try {
        const pass: Pass = await post(this.id, "pass", {});
        if (this.finished) return false;
        if (pass.e2eeKey) {
          // Encryption is the meeting's, not the browser's, to decide. A browser
          // that can't do it doesn't get to join without it.
          if (!this.worker) return this.finish("insecure"), false;
          await this.keys.setKey(pass.e2eeKey);
          if (!(await this.encrypting())) return this.finish("insecure", "The part of the page that encrypts the call didn't load. Reload the page and try again."), false;
        }
        await this.room.connect(pass.url, pass.token, { maxRetries: 1, peerConnectionTimeout: 15_000 });
        if (this.finished) {
          await this.room.disconnect();
          return false;
        }
        this.meter.sid = this.room.localParticipant.sid;
        this.set({ phase: "live", message: null, startedAt: this.state.startedAt ?? Date.now() });
        void this.keepAwake();
        return true;
      } catch (err) {
        if (this.finished) return false;
        const status = err instanceof ApiError ? err.status : 0;
        if (status === 403 || status === 404) return this.finish("removed", err instanceof Error ? err.message : null), false;
        if (status === 409) return this.finish("ended", err instanceof Error ? err.message : null), false;
        if (Date.now() > until) return this.finish("lost"), false;
        this.set({ message: status >= 500 && err instanceof Error ? err.message : "Still trying to connect…" });
        await new Promise((r) => this.after(RETRY[Math.min(i + 1, RETRY.length - 1)], () => r(null)));
      }
    }
    return false;
  }

  /**
   * Switch encryption on, and wait until it really is.
   *
   * LiveKit's own call returns before its worker has answered, and until then
   * it would send chat and files readable. So nothing connects before it has.
   */
  private encrypting(): Promise<boolean> {
    if (this.room.isE2EEEnabled) return Promise.resolve(true);
    // It already failed to load, before we were listening here.
    if (this.state.scrambled) return Promise.resolve(false);
    return new Promise((resolve) => {
      const settle = (ok: boolean) => {
        clearTimeout(t);
        this.room.off(RoomEvent.ParticipantEncryptionStatusChanged, changed);
        this.room.off(RoomEvent.EncryptionError, failed);
        resolve(ok);
      };
      const changed = () => this.room.isE2EEEnabled && settle(true);
      const failed = () => settle(false);
      const t = setTimeout(failed, 15_000);
      this.room.on(RoomEvent.ParticipantEncryptionStatusChanged, changed);
      this.room.on(RoomEvent.EncryptionError, failed);
      this.room.setE2EEEnabled(true).then(changed, failed);
    });
  }

  private async comeBack(): Promise<void> {
    this.set({ phase: "reconnecting" });
    if (!(await this.connect())) return;
    this.meter.reconnects++;
    if (this.meter.downAt) this.meter.reconnectMs = performance.now() - this.meter.downAt;
    this.meter.downAt = 0;
    const me = this.room.localParticipant;
    if (this.want.mic) await me.setMicrophoneEnabled(true).catch(() => {});
    if (this.want.camera) await this.setCamera(true).catch(() => {});
    this.applyQuality();
    this.onNudge();
  }

  private listen() {
    const r = this.room;
    const down = () => {
      this.meter.downAt ||= performance.now();
      this.set({ phase: "reconnecting" });
    };
    r.on(RoomEvent.SignalReconnecting, () => (this.meter.downAt ||= performance.now()));
    r.on(RoomEvent.Reconnecting, down);
    r.on(RoomEvent.Reconnected, () => {
      this.meter.reconnects++;
      if (this.meter.downAt) this.meter.reconnectMs = performance.now() - this.meter.downAt;
      this.meter.downAt = 0;
      this.set({ phase: "live", message: null });
      this.onNudge();
    });
    r.on(RoomEvent.Disconnected, (reason) => {
      if (this.finished) return;
      switch (reason) {
        case DisconnectReason.CLIENT_INITIATED:
          return;
        case DisconnectReason.DUPLICATE_IDENTITY:
          return void this.finish("elsewhere");
        case DisconnectReason.PARTICIPANT_REMOVED:
          return void this.finish("removed");
        case DisconnectReason.ROOM_DELETED:
        case DisconnectReason.ROOM_CLOSED:
          return void this.finish("ended");
        default:
          // Anything else is the connection's fault, not the meeting's. Our
          // server still decides whether they may come back.
          if (this.state.phase !== "joining") {
            this.meter.downAt ||= performance.now();
            void this.comeBack();
          }
      }
    });
    r.on(RoomEvent.RoomMetadataChanged, () => this.onNudge());
    r.on(RoomEvent.ParticipantConnected, () => this.onNudge());
    r.on(RoomEvent.ParticipantDisconnected, () => this.onNudge());
    r.on(RoomEvent.ParticipantActive, (p) => void this.shareBoard(p as RemoteParticipant));
    r.on(RoomEvent.TrackSubscribed, () => this.applyQuality());
    r.on(RoomEvent.EncryptionError, () => this.set({ scrambled: true }));
    r.on(RoomEvent.ParticipantAttributesChanged, (_, p) => {
      if (p.identity !== r.localParticipant.identity) return;
      const ask = p.attributes.ask ?? "";
      if (!ask || ask === this.lastAsk) return;
      this.lastAsk = ask;
      const kind = ask.startsWith("camera") ? "camera" : "mic";
      if (!(kind === "mic" ? p.isMicrophoneEnabled : p.isCameraEnabled)) this.set({ ask: kind });
    });
    r.on(RoomEvent.TrackMuted, (pub, p) => {
      // Muted by someone else: we didn't ask for it.
      if (p.identity === r.localParticipant.identity && pub.source === Track.Source.Microphone && this.want.mic) {
        this.want.mic = false;
        this.notify("The host muted your microphone.");
      }
      if (p.identity === r.localParticipant.identity && pub.source === Track.Source.Camera && this.want.camera) {
        this.want.camera = false;
        this.notify("The host turned your camera off.");
      }
    });
    r.on(RoomEvent.MediaDevicesError, () => this.notify("Your microphone or camera stopped. Check it's plugged in, then switch it on again.", { tone: "warn" }));
    r.on(RoomEvent.LocalTrackUnpublished, (pub) => {
      if (pub.source === Track.Source.ScreenShare) this.clearSurface(pub.trackSid);
    });
    r.on(RoomEvent.TrackUnpublished, (pub) => {
      if (pub.source === Track.Source.ScreenShare) this.clearSurface(pub.trackSid);
    });

    r.registerTextStreamHandler("chat", async (reader, from) => {
      if ((reader.info.size ?? 0) > CHAT_LIMIT * 4) return;
      const text = (await reader.readAll()).slice(0, CHAT_LIMIT).trim();
      if (text) this.addChat({ id: newId(), kind: "text", from: from.identity, at: Date.now(), text });
    });
    r.registerTextStreamHandler("react", async (reader, from) => {
      if ((reader.info.size ?? 0) > 64) return;
      const emoji = await reader.readAll();
      if (REACTIONS.includes(emoji)) this.float(emoji, from.identity);
    });
    r.registerTextStreamHandler("board", async (reader, from) => {
      if (!this.isHost(from.identity) || (reader.info.size ?? 0) > 4_000_000) return;
      const state = readState(parse(await reader.readAll()));
      if (state && this.state.board.strokes.length === 0) this.set({ board: state });
    });
    r.registerByteStreamHandler("file", async (reader, from) => {
      const name = safeName(reader.info.name);
      const size = reader.info.size ?? 0;
      const id = newId();
      const item = { id, kind: "file" as const, from: from.identity, at: Date.now(), name, size, progress: 0, url: null, failed: fileProblem(name, reader.info.size) };
      this.addChat(item);
      if (item.failed) return;
      reader.onProgress = (p) => this.changeFile(id, { progress: p ?? 0 });
      try {
        const parts = await reader.readAll();
        // Our own idea of its type, so a page dressed as a picture stays a picture.
        const blob = new Blob(parts as BlobPart[], { type: typeFor(name) });
        this.changeFile(id, { progress: 1, url: URL.createObjectURL(blob) });
      } catch {
        this.changeFile(id, { failed: "It didn't arrive. Ask them to send it again." });
      }
    });
    r.on(RoomEvent.DataReceived, (bytes, from, _, topic) => {
      if (topic !== "draw" || !from || bytes.byteLength > 16_000) return;
      const op = readOp(parse(decode.decode(bytes)));
      if (op) this.set({ board: apply(this.state.board, op, from.identity, this.isHost(from.identity)) });
    });
  }

  /* ------------------------------------------------------ microphone, camera */

  async setMic(on: boolean): Promise<void> {
    this.want.mic = on;
    if (this.state.ask === "mic") this.set({ ask: null });
    try {
      await this.room.localParticipant.setMicrophoneEnabled(on);
    } catch (err) {
      this.want.mic = false;
      throw err;
    }
  }

  async setCamera(on: boolean): Promise<void> {
    this.want.camera = on;
    if (this.state.ask === "camera") this.set({ ask: null });
    // Turning a camera on is a clear wish to be seen, even if we'd dropped to sound only.
    if (on && this.state.quality === "sound") this.setQuality("low", this.state.automatic);
    try {
      const me = this.room.localParticipant;
      if (on && this.choices.background !== "none" && !me.getTrackPublication(Track.Source.Camera)) {
        // Blurred before anyone sees it: their room never shows, even for a moment.
        const track = await createLocalVideoTrack({ resolution: VideoPresets.h720.resolution, deviceId: this.choices.camera });
        await applyBackground(track, this.choices.background, () => this.onNoBackground());
        if (this.finished || !this.want.camera || me.getTrackPublication(Track.Source.Camera)) {
          await track.stopProcessor().catch(() => {});
          return track.stop();
        }
        await me.publishTrack(track).catch((err) => {
          void track.stopProcessor().catch(() => {}).finally(() => track.stop());
          throw err;
        });
      } else await me.setCameraEnabled(on);
      if (on) this.applyQuality();
    } catch (err) {
      this.want.camera = false;
      throw err;
    }
  }

  refuseAsk() {
    this.set({ ask: null });
  }

  async choose(c: Partial<Choices>): Promise<void> {
    Object.assign(this.choices, c);
    const r = this.room;
    if (c.mic) await r.switchActiveDevice("audioinput", c.mic);
    if (c.camera) await r.switchActiveDevice("videoinput", c.camera);
    if (c.speaker) await r.switchActiveDevice("audiooutput", c.speaker);
    const camera = r.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined;
    if (c.background !== undefined && camera) await applyBackground(camera, c.background, () => this.onNoBackground());
  }

  noBackground() {
    this.choices.background = "none";
    this.notify("Your device couldn't hide your background, so your real one is showing. You can turn your camera off.", { tone: "warn", ms: 15_000 });
  }

  async flipCamera(): Promise<void> {
    const track = this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined;
    if (!track) return;
    const facing = track.mediaStreamTrack.getSettings().facingMode === "environment" ? "user" : "environment";
    await track.restartTrack({ facingMode: facing, resolution: VideoPresets.h720.resolution });
  }

  async share(on: boolean): Promise<void> {
    try {
      await this.room.localParticipant.setScreenShareEnabled(on, { audio: true, contentHint: "detail", resolution: { width: 1920, height: 1080, frameRate: 10 }, selfBrowserSurface: "exclude", surfaceSwitching: "include" });
    } catch (err) {
      // Closing the browser's own window picker is a change of mind, not a fault.
      if ((err as Error)?.name === "NotAllowedError") return;
      this.notify("Your screen couldn't be shared. Please try again.", { tone: "warn" });
    }
  }

  /* ------------------------------------------------------- weak connections */

  setQuality(q: Quality, automatic = false) {
    this.poorSince = this.goodSince = 0;
    if (q === this.state.quality) return this.set({ automatic });
    const was = this.state.quality;
    this.set({ quality: q, automatic });
    if (q === "sound" && this.want.camera) {
      void this.setCamera(false).then(() => (this.want.camera = false));
    }
    if (was !== q) this.applyQuality();
  }

  /** Cameras give way; voices and shared screens are kept. */
  private applyQuality() {
    const q = this.state.quality;
    for (const p of this.room.remoteParticipants.values()) {
      for (const pub of p.trackPublications.values()) {
        const t = pub as RemoteTrackPublication;
        if (t.source !== Track.Source.Camera || !t.isSubscribed) continue;
        t.setEnabled(q !== "sound");
        if (q !== "sound") t.setVideoQuality(q === "low" ? VideoQuality.LOW : VideoQuality.HIGH);
      }
    }
    const mine = this.room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined;
    if (mine && !mine.isMuted && mine.sender) void limitSender(mine.sender, q === "low");
  }

  private watchConnection() {
    if (!this.state.automatic || this.state.phase !== "live") return;
    const mine = this.room.localParticipant.connectionQuality;
    const now = Date.now();
    if (mine === ConnectionQuality.Poor || mine === ConnectionQuality.Lost || this.choppy > 0) {
      this.goodSince = 0;
      this.poorSince ||= now;
      if (this.state.quality === "full" && (this.choppy >= 2 || now - this.poorSince >= 8000)) {
        this.choppy = 0;
        this.setQuality("low", true);
        this.notify("Your connection is weak, so we've lowered the picture to keep the sound clear.", { action: { label: "Turn back up", run: () => this.setQuality("full", false) } });
      } else if (this.state.quality === "low" && this.choppy >= 3) {
        // Small pictures weren't enough: being heard matters more than being seen.
        this.choppy = 0;
        this.setQuality("sound", true);
        this.notify("Your connection can't carry pictures just now, so this is sound only.", { tone: "warn", ms: 15_000, action: { label: "Try pictures again", run: () => this.setQuality("low", true) } });
      } else if (this.state.quality === "low" && now - this.poorSince >= 20_000) {
        this.poorSince = now + 60_000;
        this.notify("Your connection is still struggling.", { tone: "warn", action: { label: "Use sound only", run: () => this.setQuality("sound", true) } });
      }
    } else {
      this.poorSince = 0;
      this.goodSince ||= now;
      if (this.state.quality === "low" && now - this.goodSince >= 60_000) this.setQuality("full", true);
    }
  }

  /* ------------------------------------------------------- chat and reactions */

  private addChat(item: ChatItem) {
    this.set({ chat: [...this.state.chat, item].slice(-500), unread: this.chatOpen ? 0 : this.state.unread + 1 });
  }
  private changeFile(id: string, change: Partial<Extract<ChatItem, { kind: "file" }>>) {
    this.set({ chat: this.state.chat.map((c) => (c.id === id && c.kind === "file" ? { ...c, ...change } : c)) });
  }
  setChatOpen(open: boolean) {
    this.chatOpen = open;
    if (open && this.state.unread) this.set({ unread: 0 });
  }
  async say(text: string): Promise<void> {
    const t = text.trim().slice(0, CHAT_LIMIT);
    if (!t) return;
    await this.room.localParticipant.sendText(t, { topic: "chat" });
    this.set({ chat: [...this.state.chat, { id: newId(), kind: "text", from: this.room.localParticipant.identity, at: Date.now(), text: t }] });
  }
  async sendFile(file: File): Promise<void> {
    const name = safeName(file.name);
    const problem = fileProblem(name, file.size);
    if (problem) return this.notify(problem, { tone: "warn" });
    const id = newId();
    this.set({ chat: [...this.state.chat, { id, kind: "file", from: this.room.localParticipant.identity, at: Date.now(), name, size: file.size, progress: 0, url: URL.createObjectURL(file), failed: null }] });
    try {
      await this.room.localParticipant.sendFile(new File([file], name, { type: typeFor(name) }), { topic: "file", mimeType: typeFor(name), onProgress: (p) => this.changeFile(id, { progress: p }) });
      this.changeFile(id, { progress: 1 });
    } catch {
      this.changeFile(id, { failed: "It didn't send. Please try again." });
    }
  }
  async react(emoji: string): Promise<void> {
    this.float(emoji, this.room.localParticipant.identity);
    await this.room.localParticipant.sendText(emoji, { topic: "react" }).catch(() => {});
  }
  private float(emoji: string, from: string) {
    const f = { id: ++this.seq, emoji, from };
    this.set({ floats: [...this.state.floats, f].slice(-12) });
    this.after(3600, () => this.set({ floats: this.state.floats.filter((x) => x.id !== f.id) }));
  }

  /* --------------------------------------------------------------- drawing */

  draw(op: Op) {
    const me = this.room.localParticipant;
    this.set({ board: apply(this.state.board, op, me.identity, this.isHost(me.identity)) });
    void me.publishData(encode.encode(JSON.stringify(op)), { reliable: true, topic: "draw" }).catch(() => {});
  }
  private clearSurface(s: string) {
    if (this.state.board.strokes.some((k) => k.s === s)) this.set({ board: { ...this.state.board, strokes: this.state.board.strokes.filter((k) => k.s !== s) } });
  }
  /** A host's browser brings newcomers up to date with the drawing so far. */
  private async shareBoard(p: RemoteParticipant) {
    const me = this.room.localParticipant;
    const { board } = this.state;
    if (p.identity === me.identity || !this.isHost(me.identity) || (!board.open && board.strokes.length === 0)) return;
    await me.sendText(JSON.stringify(board), { topic: "board", destinationIdentities: [p.identity] }).catch(() => {});
  }

  /* ------------------------------------------------------------- measuring */

  private async tick() {
    await this.measure();
    this.watchConnection();
    if (this.state.quality === "low") this.applyQuality();
    if (++this.ticks % 6 === 0) void this.report();
  }

  /**
   * Notice a frozen call quickly.
   *
   * The connection itself is only given up on after some fifteen seconds. Until
   * then everyone sees a still picture and wonders, so say so after five. Even
   * with everyone muted the network answers every couple of seconds.
   */
  private async listenForPulse() {
    if (this.state.phase !== "live") return;
    const tracks = [...this.room.remoteParticipants.values(), this.room.localParticipant].flatMap((p) => [...p.trackPublications.values()]).map((pub) => pub.track as { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | undefined);
    const stats = await tracks.find((t) => t?.getRTCStatsReport)?.getRTCStatsReport?.().catch(() => undefined);
    let count = -1;
    stats?.forEach((s) => {
      if (s.type === "transport") count += 1 + (s.packetsReceived ?? 0);
      else if (s.type === "candidate-pair") count += s.responsesReceived ?? 0;
    });
    const now = Date.now();
    if (count < 0 || count !== this.heard.count) this.heard = { count, at: now };
    const stalled = this.state.phase === "live" && now - this.heard.at >= 5000;
    if (stalled !== this.state.stalled) this.set({ stalled });
  }

  private async measure() {
    const m = this.meter;
    const add = (key: string, value: number) => {
      const before = m.last.get(key) ?? 0;
      m.last.set(key, value);
      return value >= before ? value - before : value;
    };
    let [voiceIn, voiceLost] = [0, 0];
    const pubs = [...this.room.localParticipant.trackPublications.values(), ...[...this.room.remoteParticipants.values()].flatMap((p) => [...p.trackPublications.values()])];
    for (const pub of pubs) {
      const track = pub.track as { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | undefined;
      const stats = await track?.getRTCStatsReport?.().catch(() => undefined);
      stats?.forEach((s) => {
        const key = `${pub.trackSid}:${s.id}`;
        if (s.type === "inbound-rtp") {
          m.received += add(`${key}:b`, (s.bytesReceived ?? 0) + (s.headerBytesReceived ?? 0));
          const [got, lost] = [add(`${key}:p`, s.packetsReceived ?? 0), add(`${key}:l`, Math.max(0, s.packetsLost ?? 0))];
          m.packets += got;
          m.lost += lost;
          if (s.kind === "audio") {
            voiceIn += got;
            voiceLost += lost;
          }
        } else if (s.type === "outbound-rtp") {
          m.sent += add(`${key}:b`, (s.bytesSent ?? 0) + (s.headerBytesSent ?? 0));
        } else if (s.type === "candidate-pair" && s.nominated && s.currentRoundTripTime !== undefined) {
          m.rtt = s.currentRoundTripTime * 1000;
        }
      });
    }
    // More than one voice packet in ten missing is when words start to go.
    const voices = voiceIn + voiceLost;
    this.choppy = voices > 20 && voiceLost / voices > 0.1 ? this.choppy + 1 : 0;
  }

  measurements() {
    const m = this.meter;
    const total = m.packets + m.lost;
    return {
      joinMs: m.joinMs, reconnects: m.reconnects, reconnectMs: m.reconnectMs, rttMs: m.rtt,
      packetLoss: total ? (m.lost / total) * 100 : 0, receivedMb: m.received / 1e6, sentMb: m.sent / 1e6,
    };
  }

  private async report(left = false) {
    if (!/^PA_/.test(this.meter.sid)) return;
    await post(this.id, "report", { sid: this.meter.sid, ...(left ? { left } : {}), ...this.measurements() }, { keepalive: left }).catch(() => {});
  }

  /** Stop the phone's screen going dark in the middle of someone's sentence. */
  private async keepAwake() {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
      await this.lock?.release().catch(() => {});
      this.lock = (await nav.wakeLock?.request("screen")) ?? null;
    } catch {
      // Not every browser allows it.
    }
  }
  /** Phones drop the wake lock when the page is hidden. */
  resumed() {
    if (!this.finished && this.state.phase === "live") void this.keepAwake();
  }

  /* ------------------------------------------------------------- going out */

  /** Tell our server before the page goes. Safe to call more than once. */
  pageGone() {
    if (!this.finished) void this.report(true);
  }

  leave() {
    this.finish("left");
  }

  private finish(over: Over, message: string | null = null) {
    if (this.finished) return;
    this.finished = true;
    void this.report(true);
    this.set({ phase: "over", over, message, ask: null });
    this.release();
  }

  /** Let go of everything: camera, microphone, screen, connection, timers, memory. */
  private release() {
    for (const pub of this.room.localParticipant.trackPublications.values()) {
      const t = pub.track;
      if (t?.kind === Track.Kind.Video) void (t as LocalVideoTrack).stopProcessor().catch(() => {});
      t?.stop();
    }
    void this.room.disconnect(true).catch(() => {}).finally(() => this.worker?.terminate());
    if (this.ticker) clearInterval(this.ticker);
    if (this.pulse) clearInterval(this.pulse);
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    void this.lock?.release().catch(() => {});
    this.lock = null;
    for (const c of this.state.chat) if (c.kind === "file" && c.url) URL.revokeObjectURL(c.url);
    this.set({ chat: [], board: EMPTY_BOARD, notices: [], floats: [] });
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** In low-data mode our own camera sends only the smallest of its sizes. Repeated, as dynacast may switch the others back on. */
async function limitSender(sender: RTCRtpSender, low: boolean) {
  const p = sender.getParameters();
  if (!p.encodings?.length) return;
  // Smallest first. Dynacast switches whole sizes on and off; this limits what each may use.
  const FULL = [160_000, 450_000, VideoPresets.h720.encoding.maxBitrate];
  p.encodings.forEach((e, i) => {
    e.maxBitrate = low ? 130_000 : p.encodings.length === 1 ? FULL[2] : FULL[i];
    e.maxFramerate = low ? 15 : 30;
    e.active = low ? i === 0 : true;
  });
  await sender.setParameters(p).catch(() => {});
}
