"use client";

import { VideoPresets, createLocalVideoTrack, type LocalAudioTrack, type LocalVideoTrack } from "livekit-client";
import { ApiError, post, type Pass } from "./api";
import { EMPTY_BOARD, apply, readOp, readState, type BoardState, type Op } from "./board";
import { browserKind, type Engine, type Events, type IncomingFile, type Member, type Quality, type Source, type Stopped, type Topic, type Tracks } from "./engine";
import { fileProblem, safeName, typeFor } from "./files";
import { applyBackground, letGo, type Choices } from "./media";
import { MicWatch } from "./mic-watch";
import { Pacer, applyTogether, readTogether, type Activity, type Together, type TogetherMessage } from "./activities";

/**
 * One visit to a meeting, from pressing Join to leaving.
 *
 * Owns whichever engine carries the sound and picture, and everything that must
 * outlive any one part of the screen: getting back in after a dropped
 * connection, moving to the other engine, protecting the sound when the
 * connection is weak, the chat, the drawing, and letting go of the camera and
 * microphone at the end. The screen only shows what is here, and neither knows
 * which engine it is.
 */

export type { Quality } from "./engine";
export type Over = "left" | "ended" | "removed" | "elsewhere" | "closed" | "lost" | "insecure";
export type ChatItem =
  | { id: string; kind: "text"; from: string; at: number; text: string }
  | { id: string; kind: "file"; from: string; at: number; name: string; size: number; progress: number; url: string | null; failed: string | null };
export type Notice = { id: number; tone: "info" | "warn"; text: string; action?: { label: string; run: () => void } };
export type Float = { id: number; emoji: string; from: string };
/** The browser's own figures over the last few seconds, for the connection details. */
export type Facts = { rttMs: number; jitterMs: number; loss: number; downKbps: number; upKbps: number; height: number; route: "direct" | "relay" | undefined };

export type CallState = {
  phase: "joining" | "live" | "reconnecting" | "over";
  over: Over | null;
  message: string | null;
  engine: Pass["engine"] | null;
  members: Member[];
  mine: { mic: boolean; camera: boolean; screen: boolean };
  /** False while the browser is holding the sound back until something is pressed. */
  canPlay: boolean;
  secure: boolean;
  quality: Quality;
  /** Whether the quality was chosen by the person or by us. */
  automatic: boolean;
  speakerSaid: string | undefined;
  chat: ChatItem[];
  unread: number;
  board: BoardState;
  together: Together;
  notices: Notice[];
  floats: Float[];
  /** A host asking for the microphone or camera. Only this person can say yes. */
  ask: Source | null;
  scrambled: boolean;
  /** Nothing has arrived for a few seconds, though the connection hasn't been given up on yet. */
  stalled: boolean;
  /** The trouble is the other person's: ours is fine, and there is nothing to do but wait. */
  theirs: boolean;
  /** It has been failing long enough to be worth trying the other engine. */
  struggling: boolean;
  moving: boolean;
  facts: Facts | null;
  startedAt: number | null;
};

export const REACTIONS = ["👍", "❤️", "👏", "😊", "😂", "🎉"];
export const CHAT_LIMIT = 2000;
const RETRY = [0, 1000, 2000, 4000, 6000, 8000, 10_000];
const GIVE_UP_MS = 120_000;
/** When to offer the other engine, and when to go there without being asked. */
const OFFER_MS = 8000;
const MOVE_MS = 22_000;
/** How long a move may take before it counts as more trouble. */
const STUCK_MS = 12_000;
const newId = () => crypto.randomUUID();

const blank = () => ({ sid: "", joinMs: 0, reconnects: 0, reconnectMs: 0, received: 0, sent: 0, lost: 0, packets: 0, rtt: 0, jitter: 0, freezes: 0, dropped: 0, height: 0, last: new Map<string, number>() });

export class Call {
  private engine: Engine | null = null;
  /** The microphone and camera, whenever no engine has them. */
  private spare: Tracks = { audio: null, video: null };
  /** Being handed to the connection just now, which can take seconds on a slow line. */
  private placing: Tracks = { audio: null, video: null };
  /** Which move of the meeting this browser last had a pass for, and the latest our server has spoken of. */
  private version = -1;
  private seen = -1;
  /** The service in use when last connected, to know whether a new one needs mentioning. */
  private was: Engine["name"] | null = null;
  /** Ends the wait before the next attempt. */
  private wake: (() => void) | null = null;
  private me = "";
  private state: CallState = {
    phase: "joining", over: null, message: null, engine: null, members: [], mine: { mic: false, camera: false, screen: false }, canPlay: true, secure: false,
    quality: "full", automatic: true, speakerSaid: undefined, chat: [], unread: 0, board: EMPTY_BOARD, together: null, notices: [], floats: [], ask: null,
    scrambled: false, stalled: false, theirs: false, struggling: false, moving: false, facts: null, startedAt: null,
  };
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private tickers: ReturnType<typeof setInterval>[] = [];
  private heard = { count: -1, at: 0 };
  private finished = false;
  private connecting = false;
  /** Whether this person wants their microphone and camera on, so a reconnection puts back what they had. */
  private want = { mic: false, camera: false };
  private seq = 0;
  private ticks = 0;
  private chatOpen = false;
  private poorSince = 0;
  /** How many checks in a row have found other people's voices breaking up. */
  private choppy = 0;
  private goodSince = 0;
  /** When the trouble began, or 0. */
  private downAt = 0;
  private canMove = false;
  private movedAt = 0;
  private lock: { release(): Promise<void> } | null = null;
  private meter = blank();
  private began = 0;
  private first = { at: 0, audio: 0, video: 0 };
  private measuredAt = 0;
  private watching = false;
  private watch: MicWatch | null = null;
  private readonly talk = new Pacer(15, 20_000);
  private readonly listen = new Pacer(40, 10_000);
  private queued = false;
  private isHost: (identity: string) => boolean = () => false;
  private may: (identity: string, what: "chat" | "share") => boolean = () => true;
  private onNudge: () => void = () => {};
  private onNoBackground: () => void = () => {};
  /**
   * `isHost` is from our server's list, never from anything a browser claims.
   * `may` is whether the host lets them chat or share. In a direct call nothing
   * stands between the two browsers, so what isn't allowed is refused here.
   * `onNudge` means the meeting changed: ask our server what's new.
   */
  wire(o: { isHost: (identity: string) => boolean; may: (identity: string, what: "chat" | "share") => boolean; onNudge: () => void; onNoBackground: () => void }) {
    this.onNoBackground = o.onNoBackground;
    this.isHost = o.isHost;
    this.may = o.may;
    this.onNudge = o.onNudge;
  }

  constructor(
    private readonly id: string,
    private readonly choices: Choices
  ) {}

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
  /** Who is here and what they are sending. Many things can change at once, so it is read once for all of them. */
  private look() {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      const { engine } = this;
      if (!engine || this.finished) return;
      const members = engine.members().map((m) => (m.me || !m.screen || this.may(m.id, "share") ? m : { ...m, screen: null }));
      if (members.length > 1 && !this.first.at) this.first = { at: performance.now(), audio: 0, video: 0 };
      this.set({ members, mine: this.mine(), canPlay: engine.canPlay(), secure: engine.secure() });
    });
  }
  private mine() {
    const { audio, video } = this.spare;
    const m = this.engine?.mine() ?? { mic: false, camera: false, screen: false };
    return { mic: m.mic || (!!audio && !audio.isMuted), camera: m.camera || (!!video && !video.isMuted), screen: m.screen };
  }

  /* -------------------------------------------------------------- coming in */

  async start(tracks: Tracks): Promise<void> {
    this.began = performance.now();
    this.downAt = this.began;
    this.want = { mic: !!tracks.audio, camera: !!tracks.video };
    this.spare = tracks;
    this.tickers = [setInterval(() => void this.tick(), 5000), setInterval(() => void this.pulse(), 1000)];
    this.watch = new MicWatch(() => this.engine?.track("mic"), {
      talkingMuted: () => this.state.phase === "live" && this.notify("You're muted, so nobody can hear you.", { action: { label: "Unmute", run: () => void this.setMic(true).catch(() => {}) } }),
      silent: () => this.state.phase === "live" && this.notify("Nothing is coming from your microphone. Check it isn't switched off, or choose another in settings.", { tone: "warn", ms: 15_000 }),
    });
    if (await this.connect()) void this.report();
  }

  /** The right engine for this pass, and only that one. The other is let go of first. */
  private async use(pass: Pass): Promise<Engine> {
    if (this.engine?.name === pass.engine) return this.engine;
    this.drop();
    const on = this.events();
    const engine: Engine = pass.engine === "livekit" ? new (await import("./engine-livekit")).LiveKitEngine(this.choices, on.events) : new (await import("./engine-direct")).DirectEngine(this.id, this.choices, on.events);
    on.from(engine);
    if (this.finished) {
      engine.close();
      throw new Error("closed");
    }
    this.engine = engine;
    this.set({ engine: pass.engine, scrambled: false });
    return engine;
  }
  private drop() {
    const { engine } = this;
    if (!engine) return;
    this.hold(engine);
    this.engine = null;
    engine.close();
  }
  /** Take the microphone and camera back, still running, so moving or reconnecting doesn't ask for them again. */
  private hold(engine: Engine) {
    const { audio, video } = engine.give();
    this.spare = { audio: audio ?? this.spare.audio, video: video ?? this.spare.video };
  }

  /** Ask our server for a fresh pass and use it, trying again while that could still help. */
  private async connect(): Promise<boolean> {
    if (this.connecting) return false;
    this.connecting = true;
    const until = Date.now() + GIVE_UP_MS;
    try {
      for (let i = 0; !this.finished; i++) {
        try {
          const pass: Pass = await post(this.id, "pass", {});
          if (this.finished) return false;
          const engine = await this.use(pass);
          this.version = pass.version;
          this.me = pass.identity;
          const sid = await engine.connect(pass);
          if (this.finished) return false;
          if (this.engine !== engine) throw new Error("replaced");
          this.settled(engine, sid);
          const tracks = this.spare;
          this.spare = { audio: null, video: null };
          this.placing = tracks;
          const sent = await engine.put(tracks);
          if (!sent.audio) this.notify("Your microphone didn't connect. Press the microphone button to try again.", { tone: "warn" });
          if (!sent.video) this.notify("Your camera didn't connect. Press the camera button to try again.", { tone: "warn" });
          if (this.finished) return engine.close(), false;
          // Pressed while there was nothing to press it for. Looked at again
          // after each change, as they may have pressed it once more meanwhile.
          for (let n = 0; n < 4 && this.engine === engine; n++) {
            const mine = engine.mine();
            const { mic, camera } = this.want;
            if (mic !== mine.mic && (mic || tracks.audio)) await engine.setMic(mic).catch(() => void (this.want.mic = false));
            else if (camera !== mine.camera && (camera || tracks.video)) await this.setCamera(camera).catch(() => {});
            else break;
          }
          engine.receive(this.state.quality);
          this.look();
          return true;
        } catch (err) {
          if (this.finished) return false;
          const status = err instanceof ApiError ? err.status : 0;
          const name = (err as Error)?.name;
          if (isInsecure(err)) return this.finish("insecure", (err as Error).message || null), false;
          if (status === 403 || status === 404) return this.finish("removed", (err as Error).message), false;
          if (status === 409) return this.finish("ended", (err as Error).message), false;
          if (Date.now() > until) return this.finish("lost"), false;
          this.set({ message: status >= 500 && err instanceof Error ? err.message : name === "ChunkLoadError" ? "Part of the page didn't load. Trying again…" : "Still trying to connect…" });
          await new Promise<void>((r) => this.after(RETRY[Math.min(i + 1, RETRY.length - 1)], (this.wake = r)));
          this.wake = null;
        }
      }
      return false;
    } finally {
      this.connecting = false;
      this.placing = { audio: null, video: null };
    }
  }

  /** In. Each connection is measured by itself, so that nothing is counted twice. */
  private settled(engine: Engine, sid: string) {
    const again = this.meter.sid !== "";
    const took = performance.now() - (this.downAt || this.began);
    this.meter = blank();
    this.meter.sid = sid;
    if (again) {
      this.meter.reconnects = 1;
      this.meter.reconnectMs = took;
    } else this.meter.joinMs = performance.now() - this.began;
    this.heard = { count: -1, at: Date.now() };
    const { moving } = this.state;
    // A direct call is in once our server knows it is; whether the two can hear each other comes after.
    const waiting = engine.name === "direct" && again && engine.members().length > 1;
    this.set({ phase: waiting ? "reconnecting" : "live", message: null, moving: waiting && moving, startedAt: this.state.startedAt ?? Date.now() });
    if (!waiting) this.mended();
    void this.keepAwake();
    if (again) this.onNudge();
  }

  /** The connection has gone for good. Our server still decides whether they may have another. */
  private async comeBack(): Promise<void> {
    this.downAt ||= performance.now();
    void this.report(true);
    if (this.engine) this.hold(this.engine);
    // Usually the meeting has ended, and our server says so before anyone needs to see a warning.
    const t = setTimeout(() => !this.finished && this.connecting && this.set({ phase: "reconnecting" }), 600);
    const back = await this.connect();
    clearTimeout(t);
    if (back) void this.report();
  }

  /** Nothing is wrong any more. `alone`: because there is nobody to be connected to, so nothing was restored. */
  private mended(alone = false) {
    const was = this.downAt;
    this.downAt = 0;
    const { moving, phase, theirs } = this.state;
    this.heard = { count: -1, at: Date.now() };
    this.set({ phase: "live", message: null, theirs: false, struggling: false, moving: false, stalled: false });
    const name = this.engine?.name ?? null;
    if (moving || (this.was && name !== this.was)) this.notify("You're connected, using our other video service.");
    else if (was && !alone && !theirs && phase === "reconnecting") this.notify("Connection restored.", { ms: 4000 });
    this.was = name;
  }

  private events() {
    let engine: Engine | null = null;
    // An engine that has been replaced has nothing more to say.
    const mine = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
      if (!this.finished && engine && this.engine === engine) fn(...a);
    };
    const events: Events = {
      changed: mine(() => this.look()),
      message: mine((topic, text, from) => this.told(topic, text, from)),
      file: mine((f) => void this.arriving(f)),
      nudge: mine(() => this.onNudge()),
      down: mine((theirs) => {
        // The time they were away was theirs. Finding each other again starts now.
        if (this.state.theirs && !theirs) this.downAt = 0;
        this.downAt ||= performance.now();
        if (this.state.phase !== "joining") this.set({ phase: "reconnecting", theirs });
      }),
      up: mine(() => {
        if (!this.downAt || this.state.phase === "joining") return;
        // Mended without starting again.
        if (this.meter.sid && !this.connecting) {
          this.meter.reconnects++;
          this.meter.reconnectMs = performance.now() - this.downAt;
        }
        this.mended();
        this.onNudge();
      }),
      alone: mine(() => {
        if (this.downAt && this.state.phase !== "joining") this.mended(true);
      }),
      stopped: mine((why: Stopped) => {
        if (why === "lost") {
          if (this.state.phase !== "joining") void this.comeBack();
        } else this.finish(why);
      }),
      arrived: mine((id) => this.catchUp(id)),
      muted: mine((source) => {
        // Not us, so someone else did it.
        if (!this.want[source]) return;
        this.want[source] = false;
        this.notify(source === "mic" ? "The host muted your microphone." : "The host turned your camera off.");
      }),
      asked: mine((source) => this.set({ ask: source })),
      deviceStopped: mine(() => this.notify("Your microphone or camera stopped. Check it's plugged in, then switch it on again.", { tone: "warn" })),
      screenGone: mine((id) => {
        const { board } = this.state;
        if (board.strokes.some((k) => k.s === id)) this.set({ board: { ...board, strokes: board.strokes.filter((k) => k.s !== id) } });
      }),
      scrambled: mine(() => this.set({ scrambled: true })),
    };
    return { events, from: (e: Engine) => void (engine = e) };
  }

  /** The server's list of people has changed, so what they may do might have too. */
  recheck() {
    this.look();
  }

  /* ---------------------------------------------------------- the other engine */

  /** What our server last said: whether the meeting has moved, and whether it could. */
  follow(engine: { version: number; canMove: boolean } | null) {
    this.canMove = !!engine?.canMove;
    if (!engine || this.finished) return;
    const known = Math.max(this.seen, this.version);
    this.seen = engine.version;
    if (known < 0 || engine.version <= known) return;
    this.movedAt = performance.now();
    this.set({ moving: true, struggling: false });
    if (this.connecting) this.again();
    else if (this.engine) void this.comeBack();
  }

  /** Still trying the old one: stop, and ask for the new one now. */
  private again() {
    this.drop();
    this.wake?.();
  }

  /** Move the meeting, for everyone in it, to the other engine. Our server decides whether it may. */
  async tryBackup(): Promise<void> {
    if (this.state.moving || this.finished) return;
    this.movedAt = performance.now();
    this.set({ moving: true });
    try {
      // A failure on the one we're leaving, so that the next meeting can be given the better of the two.
      await post(this.id, "trouble", { stage: this.state.phase === "joining" ? "join" : "lost", browser: browserKind() }).catch(() => {});
      await post(this.id, "move", { version: Math.max(0, this.version, this.seen) });
      // Already asking for a pass: the next one will be for the new engine.
      if (!this.connecting) await this.comeBack();
      else this.again();
    } catch (err) {
      this.set({ moving: false, struggling: false });
      if (err instanceof ApiError && err.status === 409) this.canMove = false;
      this.notify((err as Error).message, { tone: "warn" });
    }
  }

  /** How long it has been failing decides what to offer. */
  private watchTrouble() {
    const { phase, theirs, moving } = this.state;
    const ms = this.downAt && phase !== "live" ? performance.now() - this.downAt : 0;
    // The new one isn't answering either, so it may be worth going back.
    const stuck = moving && performance.now() - this.movedAt > STUCK_MS;
    if (stuck) this.set({ moving: false });
    const struggling = ms > OFFER_MS && !theirs && (!moving || stuck);
    if (struggling !== this.state.struggling) {
      this.set({ struggling });
      // Our server may have something new to say about what else could be tried.
      if (struggling) this.onNudge();
    }
    if (struggling && this.canMove && ms > MOVE_MS && performance.now() - this.movedAt > 30_000) void this.tryBackup();
    // `connect` gives up by itself; this is for a direct call that reaches us but never the other person.
    if (ms > GIVE_UP_MS && !theirs && !this.connecting) this.finish("lost");
  }

  /* ------------------------------------------------------ microphone, camera */

  async setMic(on: boolean): Promise<void> {
    this.want.mic = on;
    if (this.state.ask === "mic") this.set({ ask: null });
    try {
      const { engine } = this;
      // Between connections, or on its way into one: the microphone itself is
      // switched, at once, and the connection is put right when it is there.
      const audio = this.spare.audio ?? (engine?.track("mic") ? null : this.placing.audio);
      if (audio) await (on ? audio.unmute() : audio.mute());
      else if (!this.connecting || engine?.track("mic")) await engine?.setMic(on);
    } catch (err) {
      this.want.mic = false;
      throw err;
    } finally {
      this.look();
    }
  }

  async setCamera(on: boolean): Promise<void> {
    this.want.camera = on;
    if (this.state.ask === "camera") this.set({ ask: null });
    // Turning a camera on is a clear wish to be seen, even if we'd dropped to sound only.
    if (on && this.state.quality === "sound") this.setQuality("low", this.state.automatic);
    try {
      const { engine } = this;
      const video = this.spare.video ?? (engine?.track("camera") ? null : this.placing.video);
      if (video) await (on ? video.unmute() : video.mute());
      else if (on && engine && this.choices.background !== "none" && !engine.track("camera")) {
        // Blurred before anyone sees it: their room never shows, even for a moment.
        const track = await createLocalVideoTrack({ resolution: VideoPresets.h720.resolution, deviceId: this.choices.camera });
        await applyBackground(track, this.choices.background, () => this.onNoBackground());
        if (this.finished || !this.want.camera || this.engine !== engine || engine.track("camera")) return letGo(track);
        if (!(await engine.put({ audio: null, video: track })).video) throw new Error("camera");
      } else await engine?.setCamera(on);
      if (on) engine?.receive(this.state.quality);
    } catch (err) {
      this.want.camera = false;
      throw err;
    } finally {
      this.look();
    }
  }

  refuseAsk() {
    this.set({ ask: null });
  }

  async choose(c: Partial<Choices>): Promise<void> {
    Object.assign(this.choices, c);
    await this.engine?.choose(c);
    const camera = this.camera();
    if (c.background !== undefined && camera) await applyBackground(camera, c.background, () => this.onNoBackground());
  }
  private camera(): LocalVideoTrack | undefined {
    return this.engine?.track("camera") ?? this.spare.video ?? undefined;
  }
  microphone(): LocalAudioTrack | undefined {
    return this.engine?.track("mic") ?? this.spare.audio ?? undefined;
  }

  noBackground() {
    this.choices.background = "none";
    this.notify("Your device couldn't hide your background, so your real one is showing. You can turn your camera off.", { tone: "warn", ms: 15_000 });
  }

  async flipCamera(): Promise<void> {
    const track = this.camera();
    if (!track) return;
    const facing = track.mediaStreamTrack.getSettings().facingMode === "environment" ? "user" : "environment";
    await track.restartTrack({ facingMode: facing, resolution: VideoPresets.h720.resolution });
    this.look();
  }
  /** Whether the camera in use faces away from them, when it would be wrong to show it as in a mirror. */
  facesAway() {
    return this.camera()?.getSourceTrackSettings?.().facingMode === "environment";
  }

  async share(on: boolean): Promise<void> {
    try {
      await this.engine?.setScreen(on);
    } catch (err) {
      // Closing the browser's own window picker is a change of mind, not a fault.
      if ((err as Error)?.name === "NotAllowedError") return;
      this.notify("Your screen couldn't be shared. Please try again.", { tone: "warn" });
    }
  }

  async play() {
    await this.engine?.play();
    this.look();
  }

  /* ------------------------------------------------------- weak connections */

  setQuality(q: Quality, automatic = false) {
    this.poorSince = this.goodSince = 0;
    if (q === this.state.quality) return this.set({ automatic });
    this.set({ quality: q, automatic });
    if (q === "sound" && this.want.camera) void this.setCamera(false).catch(() => {});
    this.engine?.receive(q);
  }

  private watchConnection() {
    if (!this.state.automatic || this.state.phase !== "live") return;
    // A direct call chooses its own picture size, moment by moment.
    if (!this.engine?.paces) return;
    const mine = this.engine.members()[0]?.signal ?? 3;
    const now = Date.now();
    if (mine <= 1 || this.choppy > 0) {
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

  /* -------------------------------------------------- what others send to us */

  /** Nothing here is trusted: who sent it is known from the connection, and the rest is checked. */
  private told(topic: Topic, text: string, from: string) {
    if (!this.may(from, "chat")) return;
    if (topic !== "draw" && !this.listen.allow(`${topic}:${from}`)) return;
    if (topic === "chat") {
      const t = text.slice(0, CHAT_LIMIT).trim();
      if (t) this.addChat({ id: newId(), kind: "text", from, at: Date.now(), text: t });
    } else if (topic === "react") {
      if (REACTIONS.includes(text)) this.float(text, from);
    } else if (topic === "draw") {
      const op = readOp(parse(text));
      if (op) this.set({ board: apply(this.state.board, op, from, this.isHost(from)) });
    } else if (topic === "board") {
      const state = this.isHost(from) ? readState(parse(text)) : null;
      if (state && this.state.board.strokes.length === 0) this.set({ board: state });
    } else if (topic === "together") {
      const m = readTogether(parse(text));
      if (m) this.set({ together: applyTogether(this.state.together, m, from, this.isHost(from), Date.now()) });
    }
  }

  private async arriving(f: IncomingFile) {
    if (!this.may(f.from, "chat")) return;
    const name = safeName(f.name);
    const id = newId();
    const problem = fileProblem(name, f.size);
    this.addChat({ id, kind: "file", from: f.from, at: Date.now(), name, size: f.size ?? 0, progress: 0, url: null, failed: problem });
    if (problem) return;
    try {
      const parts = await f.read((p) => this.changeFile(id, { progress: p }));
      if (this.finished) return;
      // Our own idea of its type, so a page dressed as a picture stays a picture.
      this.changeFile(id, { progress: 1, url: URL.createObjectURL(new Blob(parts, { type: typeFor(name) })) });
    } catch {
      this.changeFile(id, { failed: "It didn't arrive. Ask them to send it again." });
    }
  }

  /** A host's browser brings newcomers up to date with the drawing, and anything being done together. */
  private catchUp(who: string) {
    const { board, together } = this.state;
    if (who === this.me || !this.isHost(this.me)) return;
    if (board.open || board.strokes.length) void this.engine?.send("board", JSON.stringify(board), who).catch(() => {});
    if (together?.by === this.me) void this.engine?.send("together", JSON.stringify({ do: "start", id: together.id, age: Date.now() - together.began, what: together.what } satisfies TogetherMessage), who).catch(() => {});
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
    if (!this.talk.allow("me")) throw new Error("That's a lot of messages at once. Please wait a few seconds.");
    if (!this.engine) throw new Error("That message didn't send. Please try again.");
    await this.engine.send("chat", t).catch(() => {
      throw new Error("That message didn't send. Please try again.");
    });
    this.set({ chat: [...this.state.chat, { id: newId(), kind: "text", from: this.me, at: Date.now(), text: t }] });
  }
  async sendFile(file: File): Promise<void> {
    const name = safeName(file.name);
    const problem = fileProblem(name, file.size);
    if (problem) return this.notify(problem, { tone: "warn" });
    const id = newId();
    this.set({ chat: [...this.state.chat, { id, kind: "file", from: this.me, at: Date.now(), name, size: file.size, progress: 0, url: URL.createObjectURL(file), failed: null }] });
    try {
      if (!this.engine) throw new Error("no connection");
      await this.engine.sendFile(new File([file], name, { type: typeFor(name) }), typeFor(name), (p) => this.changeFile(id, { progress: p }));
      this.changeFile(id, { progress: 1 });
    } catch {
      this.changeFile(id, { failed: "It didn't send. Please try again." });
    }
  }
  async react(emoji: string): Promise<void> {
    if (!this.talk.allow("react")) return;
    this.float(emoji, this.me);
    await this.engine?.send("react", emoji).catch(() => {});
  }
  private float(emoji: string, from: string) {
    const f = { id: ++this.seq, emoji, from };
    this.set({ floats: [...this.state.floats, f].slice(-12) });
    this.after(3600, () => this.set({ floats: this.state.floats.filter((x) => x.id !== f.id) }));
  }

  /* ---------------------------------------------------- drawing, and together */

  draw(op: Op) {
    this.set({ board: apply(this.state.board, op, this.me, this.isHost(this.me)) });
    void this.engine?.send("draw", JSON.stringify(op)).catch(() => {});
  }

  begin(what: Activity) {
    this.together({ do: "start", id: newId(), age: 0, what });
  }
  stopTogether() {
    this.together({ do: "stop" });
  }
  vote(choice: number) {
    const { together } = this.state;
    if (together) this.together({ do: "vote", id: together.id, choice });
  }
  private together(m: TogetherMessage) {
    this.set({ together: applyTogether(this.state.together, m, this.me, this.isHost(this.me), Date.now()) });
    void this.engine?.send("together", JSON.stringify(m)).catch(() => {});
  }

  /* ------------------------------------------------------------- measuring */

  private async tick() {
    if (this.finished) return;
    this.watchTrouble();
    if (this.state.phase === "joining") return;
    await this.measure();
    this.watchConnection();
    if (this.state.quality === "low") this.engine?.receive("low");
    if (++this.ticks % 6 === 0) void this.report();
  }

  /** While someone is looking at the connection details. */
  watchFacts(on: boolean) {
    this.watching = on;
    if (on) void this.measure();
    else if (this.state.facts) this.set({ facts: null });
  }

  /**
   * Notice a frozen call quickly.
   *
   * The connection itself is only given up on after some fifteen seconds. Until
   * then everyone sees a still picture and wonders, so say so after five. Even
   * with everyone muted the network answers every couple of seconds.
   */
  private async pulse() {
    const { engine, first } = this;
    this.watchTrouble();
    if (!engine || this.state.phase !== "live") return;
    // Timing the first sound and picture needs everything; afterwards a glance will do.
    const timing = first.at > 0 && (!first.audio || !first.video) && performance.now() - first.at < 60_000;
    let count = -1;
    for (const [, stats] of await engine.stats(!timing)) {
      stats.forEach((s) => {
        if (s.type === "transport") count += 1 + (s.packetsReceived ?? 0);
        else if (s.type === "candidate-pair") count += s.responsesReceived ?? 0;
        else if (s.type === "inbound-rtp" && first.at) {
          if (s.kind === "audio" && !first.audio && (s.packetsReceived ?? 0) > 0) first.audio = performance.now() - first.at;
          if (s.kind === "video" && !first.video && (s.framesDecoded ?? 0) > 0) first.video = performance.now() - first.at;
        }
      });
    }
    const now = Date.now();
    if (count < 0 || count !== this.heard.count) this.heard = { count, at: now };
    const stalled = this.state.phase === "live" && now - this.heard.at >= 5000;
    if (stalled !== this.state.stalled) this.set({ stalled });
    if (this.watching && now - this.measuredAt > 1900) void this.measure();
  }

  private async measure() {
    const { engine, meter: m } = this;
    if (!engine) return;
    const since = this.measuredAt;
    this.measuredAt = Date.now();
    const before = { received: m.received, sent: m.sent, packets: m.packets, lost: m.lost };
    const add = (key: string, value: number) => {
      const was = m.last.get(key) ?? 0;
      m.last.set(key, value);
      return value >= was ? value - was : value;
    };
    let [voiceIn, voiceLost, jitter, height] = [0, 0, 0, 0];
    for (const [id, stats] of await engine.stats()) {
      stats.forEach((s) => {
        const key = `${id}:${s.id}`;
        if (s.type === "inbound-rtp") {
          m.received += add(`${key}:b`, (s.bytesReceived ?? 0) + (s.headerBytesReceived ?? 0));
          const [got, lost] = [add(`${key}:p`, s.packetsReceived ?? 0), add(`${key}:l`, Math.max(0, s.packetsLost ?? 0))];
          m.packets += got;
          m.lost += lost;
          if (s.kind === "audio") {
            voiceIn += got;
            voiceLost += lost;
            if (got) jitter = Math.max(jitter, (s.jitter ?? 0) * 1000);
          } else {
            m.freezes += add(`${key}:f`, s.freezeCount ?? 0);
            m.dropped += add(`${key}:d`, s.framesDropped ?? 0);
            if (got) height = Math.max(height, Math.min(s.frameHeight ?? 0, s.frameWidth ?? 0));
          }
        } else if (s.type === "outbound-rtp") {
          m.sent += add(`${key}:b`, (s.bytesSent ?? 0) + (s.headerBytesSent ?? 0));
        } else if (s.type === "candidate-pair" && s.nominated && s.currentRoundTripTime !== undefined) {
          m.rtt = s.currentRoundTripTime * 1000;
        }
      });
    }
    if (this.meter !== m) return;
    if (jitter) m.jitter = jitter;
    // More than one voice packet in ten missing is when words start to go.
    const voices = voiceIn + voiceLost;
    this.choppy = voices > 20 && voiceLost / voices > 0.1 ? this.choppy + 1 : 0;
    const secs = (this.measuredAt - since) / 1000;
    if (this.watching && since && secs > 0.5) {
      const packets = m.packets - before.packets + m.lost - before.lost;
      this.set({ facts: { rttMs: m.rtt, jitterMs: jitter, loss: packets ? ((m.lost - before.lost) / packets) * 100 : 0, downKbps: ((m.received - before.received) * 8) / 1000 / secs, upKbps: ((m.sent - before.sent) * 8) / 1000 / secs, height, route: engine.route() } });
    }
  }

  measurements() {
    const { meter: m, first } = this;
    const total = m.packets + m.lost;
    const route = this.engine?.route();
    return {
      joinMs: m.joinMs, reconnects: m.reconnects, reconnectMs: m.reconnectMs, rttMs: m.rtt, jitterMs: m.jitter,
      packetLoss: total ? (m.lost / total) * 100 : 0, receivedMb: m.received / 1e6, sentMb: m.sent / 1e6,
      freezes: m.freezes, droppedFrames: m.dropped, browser: browserKind(),
      ...(first.audio ? { firstAudioMs: first.audio } : {}), ...(first.video ? { firstVideoMs: first.video } : {}), ...(route ? { route } : {}),
    };
  }

  private async report(left = false) {
    if (!/^PA_|^[0-9a-f-]{36}$/.test(this.meter.sid)) return;
    await post(this.id, "report", { sid: this.meter.sid, ...(left ? { left } : {}), ...this.measurements() }, { keepalive: left }).catch(() => {});
  }

  /** Stop the phone's screen going dark in the middle of someone's sentence. */
  private async keepAwake() {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
      await this.lock?.release().catch(() => {});
      this.lock = (await nav.wakeLock?.request("screen")) ?? null;
      if (this.finished) void this.lock?.release().catch(() => {});
    } catch {
      // Not every browser allows it.
    }
  }
  /** Phones drop the wake lock when the page is hidden, and sometimes the microphone too. */
  resumed() {
    if (this.finished || this.state.phase === "joining") return;
    void this.keepAwake();
    this.engine?.resumed();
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
    if (over === "lost") void post(this.id, "trouble", { stage: this.state.phase === "joining" ? "join" : "lost", browser: browserKind() }).catch(() => {});
    this.set({ phase: "over", over, message, ask: null });
    this.release();
  }

  /** Let go of everything: camera, microphone, screen, connection, timers, memory. */
  private release() {
    this.watch?.close();
    this.engine?.close();
    this.engine = null;
    letGo(this.spare.audio);
    letGo(this.spare.video);
    this.spare = { audio: null, video: null };
    this.tickers.forEach(clearInterval);
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    void this.lock?.release().catch(() => {});
    this.lock = null;
    for (const c of this.state.chat) if (c.kind === "file" && c.url) URL.revokeObjectURL(c.url);
    this.set({ chat: [], board: EMPTY_BOARD, together: null, notices: [], floats: [], members: [] });
  }
}

/** Raised by an engine that isn't loaded until it is needed, so it is known by name. */
const isInsecure = (err: unknown) => (err as Error)?.name === "Insecure";

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
