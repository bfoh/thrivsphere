import {
  ConnectionQuality,
  DisconnectReason,
  ExternalE2EEKeyProvider,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  VideoQuality,
  isE2EESupported,
  type LocalAudioTrack,
  type LocalVideoTrack,
  type Participant,
  type RemoteTrackPublication,
  type TrackPublication,
} from "livekit-client";
import type { Pass } from "./api";
import type { Engine, Events, Feed, Member, Quality, Signal, Topic, Tracks } from "./engine";
import { VOICE, letGo, type Choices } from "./media";

/**
 * A call through LiveKit's servers: any number of people.
 *
 * LiveKit carries everything already encrypted with the meeting's own key, so
 * it can pass it on but not open it.
 */

const SIGNAL: Partial<Record<ConnectionQuality, Signal>> = { [ConnectionQuality.Excellent]: 3, [ConnectionQuality.Good]: 2, [ConnectionQuality.Poor]: 1, [ConnectionQuality.Lost]: 0 };
/** The most a message of each kind can be, in bytes. */
const MOST: Record<Topic, number> = { chat: 8000, react: 64, board: 4_000_000, draw: 16_000, together: 4000 };
const decode = new TextDecoder();
const encode = new TextEncoder();

/** A browser that can't encrypt the call. It isn't let in without. */
export class Insecure extends Error {
  override name = "Insecure";
}

export class LiveKitEngine implements Engine {
  readonly name = "livekit";
  readonly paces = true;
  private readonly room: Room;
  private readonly keys = new ExternalE2EEKeyProvider();
  private readonly worker: Worker | null;
  private readonly feeds = new WeakMap<Track, Feed>();
  private scrambled = false;
  private joined = false;
  private closed = false;
  private lastAsk = "";
  private quality: Quality = "full";
  /** Ours, whatever happens to the connection: kept running across a reconnection or a move. */
  private held: Tracks = { audio: null, video: null };
  private screens: { stop(): void }[] = [];

  constructor(
    choices: Choices,
    private readonly on: Events
  ) {
    this.worker = isE2EESupported() ? new Worker(new URL("./e2ee.worker.ts", import.meta.url), { type: "module" }) : null;
    this.room = new Room({
      // Ask for no more picture than is being shown, and send no more than is being watched.
      adaptiveStream: { pixelDensity: "screen", pauseVideoInBackground: true },
      dynacast: true,
      disconnectOnPageLeave: true,
      stopLocalTrackOnUnpublish: false,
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

  /* -------------------------------------------------------------- coming in */

  async connect(pass: Pass): Promise<string> {
    if (pass.engine !== "livekit") throw new Error("wrong engine");
    if (pass.e2eeKey) {
      // Encryption is the meeting's, not the browser's, to decide. A browser
      // that can't do it doesn't get to join without it.
      if (!this.worker) throw new Insecure();
      await this.keys.setKey(pass.e2eeKey);
      if (!(await this.encrypting())) throw new Insecure("The part of the page that encrypts the call didn't load. Reload the page and try again.");
    }
    await this.room.connect(pass.url, pass.token, { maxRetries: 1, peerConnectionTimeout: 15_000 });
    if (this.closed) {
      await this.room.disconnect();
      throw new Error("closed");
    }
    this.joined = true;
    return this.room.localParticipant.sid;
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
    if (this.scrambled) return Promise.resolve(false);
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

  private listen() {
    const r = this.room;
    const me = () => r.localParticipant.identity;
    const changed = () => this.on.changed();
    for (const e of [
      RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackUnpublished,
      RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ConnectionQualityChanged, RoomEvent.AudioPlaybackStatusChanged, RoomEvent.ParticipantEncryptionStatusChanged,
    ] as const) r.on(e, changed);

    r.on(RoomEvent.Reconnecting, () => this.on.down(false));
    r.on(RoomEvent.Reconnected, () => this.on.up());
    r.on(RoomEvent.Disconnected, (reason) => {
      if (this.closed || !this.joined) return;
      this.joined = false;
      this.screens.splice(0).forEach((t) => t.stop());
      if (reason === DisconnectReason.CLIENT_INITIATED) return;
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) this.on.stopped("elsewhere");
      else if (reason === DisconnectReason.PARTICIPANT_REMOVED) this.on.stopped("removed");
      // A room closes when the meeting ends, and also when it moves to the
      // other engine. Our server knows which, so it is asked.
      else this.on.stopped("lost");
    });
    r.on(RoomEvent.RoomMetadataChanged, () => this.on.nudge());
    r.on(RoomEvent.ParticipantConnected, () => this.on.nudge());
    r.on(RoomEvent.ParticipantDisconnected, () => this.on.nudge());
    r.on(RoomEvent.ParticipantActive, (p) => void (p.identity !== me() && this.on.arrived(p.identity)));
    r.on(RoomEvent.TrackSubscribed, () => this.receive(this.quality));
    r.on(RoomEvent.EncryptionError, () => {
      this.scrambled = true;
      this.on.scrambled();
    });
    r.on(RoomEvent.ParticipantAttributesChanged, (_, p) => {
      if (p.identity !== me()) return;
      const ask = p.attributes.ask ?? "";
      if (!ask || ask === this.lastAsk) return;
      this.lastAsk = ask;
      const source = ask.startsWith("camera") ? "camera" : "mic";
      if (!this.mine()[source]) this.on.asked(source);
    });
    r.on(RoomEvent.TrackMuted, (pub, p) => {
      if (p.identity !== me()) return;
      if (pub.source === Track.Source.Microphone) this.on.muted("mic");
      if (pub.source === Track.Source.Camera) this.on.muted("camera");
    });
    r.on(RoomEvent.MediaDevicesError, () => this.on.deviceStopped());
    r.on(RoomEvent.LocalTrackPublished, (pub) => {
      const t = pub.track;
      if (!t) return;
      if (pub.source === Track.Source.Microphone) this.keep("audio", t as LocalAudioTrack);
      else if (pub.source === Track.Source.Camera) this.keep("video", t as LocalVideoTrack);
      else this.screens.push(t);
    });
    r.on(RoomEvent.LocalTrackUnpublished, (pub) => {
      if (pub.source === Track.Source.ScreenShare) this.screens.splice(0).forEach((t) => t.stop());
    });
    const screenGone = (pub: TrackPublication) => void (pub.source === Track.Source.ScreenShare && this.on.screenGone(pub.trackSid));
    r.on(RoomEvent.LocalTrackUnpublished, screenGone);
    r.on(RoomEvent.TrackUnpublished, screenGone);

    for (const topic of ["chat", "react", "board", "together"] as const) {
      r.registerTextStreamHandler(topic, async (reader, from) => {
        if ((reader.info.size ?? 0) > MOST[topic]) return;
        this.on.message(topic, (await reader.readAll()).slice(0, MOST[topic]), from.identity);
      });
    }
    r.registerByteStreamHandler("file", (reader, from) => {
      this.on.file({
        from: from.identity,
        name: reader.info.name,
        size: reader.info.size,
        read: (onProgress) => {
          reader.onProgress = (p) => onProgress(p ?? 0);
          return reader.readAll() as Promise<BlobPart[]>;
        },
      });
    });
    r.on(RoomEvent.DataReceived, (bytes, from, _, topic) => {
      if (topic === "draw" && from && bytes.byteLength <= MOST.draw) this.on.message("draw", decode.decode(bytes), from.identity);
    });
  }

  private keep<K extends keyof Tracks>(what: K, track: NonNullable<Tracks[K]>) {
    if (this.held[what] !== track) letGo(this.held[what]);
    this.held[what] = track as Tracks[K];
  }

  /* --------------------------------------------------------------- the people */

  /** `quiet`: give it even while muted, so that a voice is already connected when it comes back. */
  private feed(pub: TrackPublication | undefined, quiet = false): Feed | null {
    if (!pub?.track || (!quiet && (pub.isMuted || (pub as RemoteTrackPublication).isEnabled === false))) return null;
    const { track } = pub;
    let feed = this.feeds.get(track);
    if (!feed) {
      // Through LiveKit, so that it can see how large the picture is and ask for no more.
      feed = {
        id: pub.trackSid,
        attach: (el) => {
          track.attach(el);
          return () => void track.detach(el);
        },
      };
      this.feeds.set(track, feed);
    }
    return feed;
  }

  members(): Member[] {
    const r = this.room;
    const one = (p: Participant, me: boolean): Member => ({
      id: p.identity,
      me,
      joining: false,
      speaking: p.isSpeaking,
      signal: SIGNAL[p.connectionQuality] ?? null,
      mic: p.isMicrophoneEnabled,
      camera: this.feed(p.getTrackPublication(Track.Source.Camera)),
      held: false,
      screen: this.feed(p.getTrackPublication(Track.Source.ScreenShare)),
      sounds: me ? [] : [Track.Source.Microphone, Track.Source.ScreenShareAudio].flatMap((s) => this.feed(p.getTrackPublication(s), true) ?? []),
    });
    return [one(r.localParticipant, true), ...[...r.remoteParticipants.values()].map((p) => one(p, false))];
  }

  mine() {
    const me = this.room.localParticipant;
    return { mic: me.isMicrophoneEnabled, camera: me.isCameraEnabled, screen: me.isScreenShareEnabled };
  }

  track(source: "camera"): LocalVideoTrack | undefined;
  track(source: "mic"): LocalAudioTrack | undefined;
  track(source: "camera" | "mic") {
    return this.room.localParticipant.getTrackPublication(source === "camera" ? Track.Source.Camera : Track.Source.Microphone)?.track as LocalVideoTrack & LocalAudioTrack;
  }

  /* ------------------------------------------------------ microphone, camera */

  async put(tracks: Tracks) {
    if (tracks.audio) this.keep("audio", tracks.audio);
    if (tracks.video) this.keep("video", tracks.video);
    const send = async (t: LocalAudioTrack | LocalVideoTrack | null) => (t ? this.room.localParticipant.publishTrack(t).then(() => true, () => false) : true);
    // Sound first, so nobody waits in silence for a camera.
    const audio = await send(tracks.audio);
    return { audio, video: await send(tracks.video) };
  }

  give() {
    const { held } = this;
    this.held = { audio: null, video: null };
    return held;
  }

  async setMic(on: boolean) {
    // One that didn't connect the first time is tried again, not opened twice.
    if (on && this.held.audio && !this.track("mic")) await this.room.localParticipant.publishTrack(this.held.audio);
    await this.room.localParticipant.setMicrophoneEnabled(on);
  }
  async setCamera(on: boolean) {
    if (on && this.held.video && !this.track("camera")) await this.room.localParticipant.publishTrack(this.held.video);
    await this.room.localParticipant.setCameraEnabled(on);
  }
  async setScreen(on: boolean) {
    await this.room.localParticipant.setScreenShareEnabled(on, { audio: true, contentHint: "detail", resolution: { width: 1920, height: 1080, frameRate: 10 }, selfBrowserSurface: "exclude", surfaceSwitching: "include" });
  }

  async choose(c: Partial<Choices>) {
    if (c.mic) await this.room.switchActiveDevice("audioinput", c.mic);
    if (c.camera) await this.room.switchActiveDevice("videoinput", c.camera);
    if (c.speaker) await this.room.switchActiveDevice("audiooutput", c.speaker);
  }

  /** Cameras give way; voices and shared screens are kept. */
  receive(q: Quality) {
    this.quality = q;
    let turned = false;
    for (const p of this.room.remoteParticipants.values()) {
      for (const pub of p.trackPublications.values()) {
        const t = pub as RemoteTrackPublication;
        if (t.source !== Track.Source.Camera || !t.isSubscribed) continue;
        turned ||= t.isEnabled !== (q !== "sound");
        t.setEnabled(q !== "sound");
        if (q !== "sound") t.setVideoQuality(q === "low" ? VideoQuality.LOW : VideoQuality.HIGH);
      }
    }
    const mine = this.track("camera");
    if (mine && !mine.isMuted && mine.sender) void limitSender(mine.sender, q === "low");
    if (turned) this.on.changed();
  }

  /* ---------------------------------------------------------------- messages */

  async send(topic: Topic, text: string, to?: string) {
    const me = this.room.localParticipant;
    if (topic === "draw") await me.publishData(encode.encode(text), { reliable: true, topic });
    else await me.sendText(text, { topic, ...(to ? { destinationIdentities: [to] } : {}) });
  }
  async sendFile(file: File, type: string, onProgress: (p: number) => void) {
    await this.room.localParticipant.sendFile(file, { topic: "file", mimeType: type, onProgress });
  }

  secure() {
    return this.room.isE2EEEnabled && !this.scrambled;
  }
  canPlay() {
    return this.room.canPlaybackAudio;
  }
  async play() {
    await this.room.startAudio();
  }

  async stats(quick = false): Promise<[string, RTCStatsReport][]> {
    const pubs = [...this.room.remoteParticipants.values(), this.room.localParticipant].flatMap((p) => [...p.trackPublications.values()]);
    const out: [string, RTCStatsReport][] = [];
    for (const pub of pubs) {
      const report = await (pub.track as { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | undefined)?.getRTCStatsReport?.().catch(() => undefined);
      if (report) out.push([pub.trackSid, report]);
      if (report && quick) break;
    }
    return out;
  }

  route() {
    return undefined;
  }
  // LiveKit watches for both by itself.
  resumed() {}

  close() {
    if (this.closed) return;
    this.closed = true;
    this.joined = false;
    letGo(this.held.audio);
    letGo(this.held.video);
    this.screens.splice(0).forEach((t) => t.stop());
    void this.room.disconnect(false).catch(() => {}).finally(() => {
      this.room.removeAllListeners();
      this.worker?.terminate();
    });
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
