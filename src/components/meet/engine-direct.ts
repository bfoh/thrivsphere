import { LocalAudioTrack, TrackEvent, VideoPresets, createLocalAudioTrack, createLocalVideoTrack, type LocalVideoTrack } from "livekit-client";
import type { Incoming, Outgoing } from "@/lib/meet/direct";
import { ApiError, post, type Pass } from "./api";
import type { Engine, Events, Feed, Member, Quality, Signal, Source, Topic, Tracks } from "./engine";
import { PLACES, Link, type Place } from "./link";
import { VOICE, canChooseSpeaker, letGo, type Choices } from "./media";
import { SMALL, START, STEPS, nextPace, signalOf, type Pace } from "./pace";

/**
 * A direct call between two browsers.
 *
 * Nothing here talks to LiveKit. (Its library's camera and microphone helpers
 * are used, because they already cope with phones; they work on their own.)
 * The two find each other by asking our server for messages, often while
 * connecting and seldom afterwards; see ./link for the connection itself.
 */

type DirectPass = Extract<Pass, { engine: "direct" }>;
/** What each side says about itself. Only for showing: our server decides what is allowed. */
type State = { mic: boolean; camera: boolean; held: boolean; screen: string | null };
/** The camera picture the other person can use, and whether they can see a shared screen. */
type Wants = { video: "full" | "low" | "none"; screen: boolean };

const PART = 12_000;
const FILE_PART = 16_384;
const MOST_TEXT = 4_000_000;
const MOST_FILE = 60_000_000;
const RESTARTS = 3;
const ALL: Wants = { video: "full", screen: true };
const NOTHING: State = { mic: false, camera: false, held: false, screen: null };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DirectEngine implements Engine {
  readonly name = "direct";
  readonly paces = false;
  private pass: DirectPass | null = null;
  private link: Link | null = null;
  private theirs: State = NOTHING;
  private quiet = false;
  private closed = false;

  private audio: LocalAudioTrack | null = null;
  private video: LocalVideoTrack | null = null;
  private screen: { id: string; picture: MediaStreamTrack; sound: MediaStreamTrack | null } | null = null;

  /* asking our server */
  private after = 0;
  private changes = -1;
  private queue: Outgoing[] = [];
  /** The visit a question is out for. One left hanging by an earlier visit holds up nothing. */
  private busy: DirectPass | null = null;
  private again = false;
  private misses = 0;
  private askTimer: ReturnType<typeof setTimeout> | null = null;

  /* getting back */
  private restarts = 0;
  private isDown = false;
  private linked = false;
  private since = 0;
  private mendTimer: ReturnType<typeof setTimeout> | null = null;
  private renewTimer: ReturnType<typeof setTimeout> | null = null;

  /* measuring */
  private readonly beat: ReturnType<typeof setInterval>;
  private readonly ears: ReturnType<typeof setInterval>;
  private pace: Pace = START;
  private applied = "";
  private quality: Quality = "full";
  private theyWant: Wants = ALL;
  private iWant: Wants = ALL;
  private voice = { got: 0, lost: 0 };
  private signal: Signal = null;
  private via: "direct" | "relay" | undefined;
  private loudUntil = 0;
  private loud = false;

  private readonly playing = new Set<HTMLMediaElement>();
  private blocked = false;
  private waitingTexts: string[] = [];
  private parts = new Map<string, { n: number; text: string }>();
  private incoming: { name: string; size: number; got: number; chunks: ArrayBuffer[]; tick: (p: number) => void; done: (c: BlobPart[]) => void; fail: () => void } | null = null;
  private sending: Promise<void> = Promise.resolve();
  private feeds = new Map<string, Feed>();
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly id: string,
    private readonly choices: Choices,
    private readonly on: Events
  ) {
    this.beat = setInterval(() => void this.measure(), 2000);
    this.ears = setInterval(() => this.hear(), 250);
    window.addEventListener("online", this.network);
    document.addEventListener("visibilitychange", this.seen);
  }

  /* -------------------------------------------------------------- coming in */

  async connect(pass: Pass): Promise<string> {
    if (pass.engine !== "direct") throw new Error("wrong engine");
    this.drop();
    this.pass = pass;
    this.after = 0;
    this.changes = -1;
    this.queue = [];
    this.again = false;
    this.misses = 0;
    this.restarts = 0;
    this.renewLater(pass.lasts);
    const first = await post(this.id, "sync", { connection: pass.connection, after: 0, send: [] }, { ms: 10_000 });
    if (this.closed) throw new Error("closed");
    if (first.state !== "ok") throw new ApiError(0, "Still trying to connect…");
    this.heard(first);
    this.askSoon();
    return pass.connection;
  }

  /* ------------------------------------------------------- asking our server */

  private askSoon(ms?: number) {
    if (this.closed || !this.pass) return;
    if (this.askTimer) clearTimeout(this.askTimer);
    const trying = !!this.link && !this.link.connected;
    const every = this.misses ? Math.min(8000, 500 * 2 ** this.misses) : this.queue.length ? 0 : trying ? (this.quiet ? 1500 : performance.now() - this.since < 15_000 ? 350 : 800) : this.link ? 4000 : 2000;
    this.askTimer = setTimeout(() => void this.ask(), ms ?? every);
  }

  private async ask(): Promise<void> {
    const { pass } = this;
    if (this.closed || !pass) return;
    // One at a time, so that messages keep their order.
    if (this.busy === pass) return void (this.again = true);
    this.busy = pass;
    const send = this.queue.splice(0, 40);
    try {
      const r = await post(this.id, "sync", { connection: pass.connection, after: this.after, send }, { ms: 10_000 });
      if (this.closed || this.pass !== pass) return;
      this.misses = 0;
      if (r.state === "ok") this.heard(r);
      else return this.stop(r.state === "elsewhere" ? "elsewhere" : "lost");
    } catch (err) {
      if (this.closed || this.pass !== pass) return;
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 403 || status === 404) return this.stop("removed");
      if (status === 409) return this.stop("lost");
      // The call itself doesn't need our server once it is going.
      this.misses = Math.min(this.misses + 1, 6);
      this.queue.unshift(...send.filter((m) => m.to === this.link?.their));
    } finally {
      if (this.busy === pass) {
        this.busy = null;
        const now = this.again;
        this.again = false;
        if (this.pass === pass) this.askSoon(now && !this.misses ? 0 : undefined);
      }
    }
  }

  private heard(r: { changes: number; peer: { id: string; connection: string; quiet: boolean } | null; signals: Incoming[] }) {
    if (this.changes >= 0 && r.changes !== this.changes) this.on.nudge();
    this.changes = r.changes;

    // Our server says who the other person is, and which visit of theirs. If
    // they have gone, or been removed, the connection is closed here too.
    if (r.peer?.connection !== this.link?.their) {
      this.drop();
      // Started again: still looking for each other, so any trouble isn't over.
      if (r.peer) this.meet(r.peer);
      else this.on.alone();
      this.on.nudge();
    }
    const wasQuiet = this.quiet;
    this.quiet = !!r.peer?.quiet;
    if (this.link && !this.link.connected && wasQuiet !== this.quiet) {
      if (this.quiet) this.on.down(true);
      // They're back: look for each other again straight away.
      else this.mendLater(0);
      this.restarts = 0;
    }

    for (const s of r.signals) {
      this.after = Math.max(this.after, s.id);
      if (s.from === null) this.told(s);
      else if (s.from === this.link?.their) this.link.receive(s);
    }
  }

  /** From our own server, on a host's behalf. */
  private told(s: Incoming) {
    const source: Source = s.body.startsWith("camera") ? "camera" : "mic";
    if (s.kind === "mute" && this.mine()[source]) {
      void (source === "mic" ? this.setMic(false) : this.setCamera(false));
      this.on.muted(source);
    } else if (s.kind === "ask" && !this.mine()[source]) this.on.asked(source);
  }

  /* -------------------------------------------------------- the other person */

  private meet(peer: { id: string; connection: string }) {
    const pass = this.pass!;
    this.since = performance.now();
    this.pace = START;
    this.applied = "";
    const link: Link = new Link(peer.id, peer.connection, pass.lead, pass, {
      send: (kind, body) => {
        this.queue.push({ to: peer.connection, kind, body });
        // A moment for the rest to collect, so several routes go together.
        if (!this.misses) this.askSoon(kind === "ice" ? 60 : 0);
      },
      state: (s) => this.link === link && this.moved(s),
      ready: () => void this.fill(),
      open: () => this.opened(),
      message: (text) => this.read(text),
      file: (data) => this.readFile(data),
    });
    this.link = link;
    this.linked = false;
    this.on.changed();
    // Nothing at all by now: look again, with a new set of routes.
    this.mendLater(10_000);
  }

  private drop() {
    const had = this.link;
    if (!had) return;
    this.link = null;
    had.close();
    if (this.mendTimer) clearTimeout(this.mendTimer);
    this.incoming?.fail();
    this.incoming = null;
    const screen = this.theirs.screen;
    this.theirs = NOTHING;
    this.theyWant = ALL;
    this.quiet = this.loud = false;
    this.signal = null;
    this.parts.clear();
    this.feeds.clear();
    this.waitingTexts = [];
    this.isDown = false;
    if (screen) this.on.screenGone(screen);
    this.on.changed();
  }

  private stop(why: "elsewhere" | "removed" | "lost") {
    this.pass = null;
    if (this.askTimer) clearTimeout(this.askTimer);
    if (this.renewTimer) clearTimeout(this.renewTimer);
    this.isDown = false;
    this.drop();
    this.on.stopped(why);
  }

  /* ------------------------------------------------------- losing and mending */

  private moved(s: RTCPeerConnectionState) {
    if (s === "connected") {
      if (this.mendTimer) clearTimeout(this.mendTimer);
      this.restarts = 0;
      this.isDown = false;
      this.linked = true;
      this.on.up();
      this.applied = "";
      void this.apply();
      this.askSoon();
    } else if (s === "disconnected" || s === "failed") {
      this.since = performance.now();
      // "disconnected" often mends itself within a second or two.
      this.mendLater(s === "failed" ? 0 : 2000);
      setTimeout(() => !this.closed && this.on.changed(), 3100);
      this.askSoon(0);
    }
    this.on.changed();
  }

  private mendLater(ms: number) {
    if (this.mendTimer) clearTimeout(this.mendTimer);
    // The one that leads goes first, so the two don't talk over each other.
    this.mendTimer = setTimeout(() => void this.mend(), ms + (this.pass?.lead ? 0 : 2500));
  }

  private async mend() {
    const { link, pass } = this;
    if (this.closed || !link || !pass || link.connected) return;
    this.isDown = true;
    this.on.down(this.quiet);
    // With no internet here, or nobody there, there is nothing to look for yet.
    if (this.quiet || this.misses > 1 || navigator.onLine === false) return this.mendLater(2000);
    // New routes didn't help, so start again from the beginning.
    if (this.restarts >= RESTARTS) return this.stop("lost");
    this.restarts++;
    const fresh = this.restarts > 1 ? await post(this.id, "ice", { connection: pass.connection }).catch(() => null) : null;
    if (this.link !== link || link.connected) return;
    if (fresh) this.renewLater(fresh.lasts);
    link.restart(fresh?.ice);
    this.mendLater(6000);
  }

  /** The relay pass runs out some time after the meeting should have ended. A call still going gets another. */
  private renewLater(lasts: number) {
    if (this.renewTimer) clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(async () => {
      const { pass, link } = this;
      if (!pass || this.closed) return;
      const fresh = await post(this.id, "ice", { connection: pass.connection }).catch(() => null);
      if (this.pass !== pass) return;
      if (fresh) {
        pass.ice = fresh.ice;
        if (this.link === link) link?.restart(fresh.ice);
      }
      this.renewLater(fresh?.lasts ?? 960);
    }, Math.max(60, lasts - 900) * 1000);
  }

  private network = () => {
    if (!this.link || this.closed) return;
    this.misses = 0;
    this.askSoon(0);
    if (!this.link.connected) this.mendLater(0);
  };

  /** A phone in a pocket doesn't need to be sent pictures. */
  private seen = () => {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    if (document.visibilityState === "visible") return void this.wantNow();
    this.hideTimer = setTimeout(() => this.wantNow(), 3000);
  };

  resumed() {
    this.network();
    for (const t of [this.audio, this.video]) {
      const raw = t?.mediaStreamTrack;
      // A phone call or the lock screen took the microphone or camera away.
      if (t && raw && !t.isMuted && (raw.readyState === "ended" || raw.muted)) void wait(700).then(() => (!t.isMuted && (raw.readyState === "ended" || raw.muted) ? this.revive(t) : undefined));
    }
    if (this.blocked) void this.play();
  }

  /* ------------------------------------------------------ microphone, camera */

  /** The camera and microphone helpers swap the track underneath when a device or the background changes. */
  private watch(t: LocalAudioTrack | LocalVideoTrack) {
    t.on(TrackEvent.Ended, this.ended).on(TrackEvent.Restarted, this.refill).on(TrackEvent.TrackProcessorUpdate, this.refill);
  }
  private unwatch(t: LocalAudioTrack | LocalVideoTrack | null) {
    t?.off(TrackEvent.Ended, this.ended).off(TrackEvent.Restarted, this.refill).off(TrackEvent.TrackProcessorUpdate, this.refill);
  }
  private refill = () => void this.fill();
  private ended = () => {
    for (const t of [this.audio, this.video]) if (t && !t.isMuted && !this.closed && t.mediaStreamTrack.readyState === "ended") void this.revive(t);
  };
  private async revive(t: LocalAudioTrack | LocalVideoTrack) {
    try {
      await t.restartTrack();
      await this.fill();
    } catch {
      if (this.closed || t.isMuted) return;
      await (t instanceof LocalAudioTrack ? this.setMic(false) : this.setCamera(false)).catch(() => {});
      this.on.deviceStopped();
    }
  }

  async put(tracks: Tracks) {
    if (tracks.audio && tracks.audio !== this.audio) {
      this.unwatch(this.audio);
      letGo(this.audio);
      this.watch((this.audio = tracks.audio));
    }
    if (tracks.video && tracks.video !== this.video) {
      this.unwatch(this.video);
      letGo(this.video);
      this.watch((this.video = tracks.video));
    }
    await this.fill();
    return { audio: true, video: true };
  }

  give() {
    const { audio, video } = this;
    this.unwatch(audio);
    this.unwatch(video);
    this.audio = this.video = null;
    return { audio, video };
  }

  async setMic(on: boolean) {
    if (on && !this.audio) {
      const t = await createLocalAudioTrack({ ...VOICE, deviceId: this.choices.mic });
      if (this.closed) return t.stop();
      this.watch((this.audio = t));
    } else if (this.audio) await (on ? this.audio.unmute() : this.audio.mute());
    await this.fill();
  }

  async setCamera(on: boolean) {
    if (on && !this.video) {
      const t = await createLocalVideoTrack({ resolution: VideoPresets.h720.resolution, ...(this.choices.camera ? { deviceId: this.choices.camera } : { facingMode: "user" as const }) });
      if (this.closed) return t.stop();
      this.watch((this.video = t));
    } else if (this.video) await (on ? this.video.unmute() : this.video.mute());
    this.applied = "";
    await this.fill();
  }

  async setScreen(on: boolean) {
    if (!on) {
      const s = this.screen;
      if (!s) return;
      this.screen = null;
      s.picture.onended = null;
      s.picture.stop();
      s.sound?.stop();
      this.feeds.delete(s.id);
      await this.fill();
      return this.on.screenGone(s.id);
    }
    const options = { video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 10 } }, audio: true, selfBrowserSurface: "exclude", surfaceSwitching: "include" } as DisplayMediaStreamOptions;
    const stream = await navigator.mediaDevices.getDisplayMedia(options);
    const picture = stream.getVideoTracks()[0];
    if (this.closed || !picture) return stream.getTracks().forEach((t) => t.stop());
    picture.contentHint = "detail";
    this.screen = { id: crypto.randomUUID(), picture, sound: stream.getAudioTracks()[0] ?? null };
    // Stopped with the browser's own button.
    picture.onended = () => void this.setScreen(false);
    await this.fill();
  }

  async choose(c: Partial<Choices>) {
    if (c.mic) await this.audio?.setDeviceId(c.mic);
    if (c.camera) await this.video?.setDeviceId(c.camera);
    if (c.speaker && canChooseSpeaker()) await Promise.all([...this.playing].map((el) => (el instanceof HTMLAudioElement ? el.setSinkId(c.speaker!) : null)));
    if (c.mic || c.camera) await this.fill();
  }

  /** Put what is switched on into the connection, and take out what isn't: a muted voice isn't sent at all. */
  private async fill(): Promise<void> {
    const { link } = this;
    const live = (t: LocalAudioTrack | LocalVideoTrack | null) => (t && !t.isMuted ? t.mediaStreamTrack : null);
    const what: Record<Place, MediaStreamTrack | null> = { mic: live(this.audio), camera: live(this.video), screen: this.screen?.picture ?? null, screenSound: this.screen?.sound ?? null };
    if (link) {
      for (const p of PLACES) {
        const sender = link.sender(p);
        if (!sender) continue;
        if (sender.track !== what[p]) await sender.replaceTrack(what[p]).catch(() => {});
      }
      this.say({ t: "state", ...this.mineNow() });
      void this.apply();
    }
    if (!this.closed) this.on.changed();
  }

  private mineNow(): State {
    return { mic: !!this.audio && !this.audio.isMuted, camera: !!this.video && !this.video.isMuted, held: STEPS[this.pace.step].height === 0, screen: this.screen?.id ?? null };
  }
  mine() {
    const { mic, camera, screen } = this.mineNow();
    return { mic, camera, screen: !!screen };
  }
  track(source: "camera"): LocalVideoTrack | undefined;
  track(source: "mic"): LocalAudioTrack | undefined;
  track(source: "camera" | "mic") {
    return ((source === "camera" ? this.video : this.audio) ?? undefined) as LocalVideoTrack & LocalAudioTrack;
  }

  /* --------------------------------------------------------------- the people */

  private feed(id: string, get: () => MediaStreamTrack | undefined): Feed {
    let feed = this.feeds.get(id);
    if (!feed) {
      feed = {
        id,
        attach: (el) => {
          const track = get();
          if (!track) return () => {};
          el.srcObject = new MediaStream([track]);
          this.playing.add(el);
          if (el instanceof HTMLAudioElement && this.choices.speaker && canChooseSpeaker()) void el.setSinkId(this.choices.speaker).catch(() => {});
          void this.start(el);
          return () => {
            this.playing.delete(el);
            el.srcObject = null;
          };
        },
      };
      this.feeds.set(id, feed);
    }
    return feed;
  }
  private readonly mirrors = new WeakMap<LocalVideoTrack, Feed>();
  private own(video: LocalVideoTrack): Feed {
    let feed = this.mirrors.get(video);
    if (!feed) this.mirrors.set(video, (feed = { id: "my-camera", attach: (el) => (video.attach(el), () => void video.detach(el)) }));
    return feed;
  }
  private async start(el: HTMLMediaElement) {
    try {
      await el.play();
    } catch (err) {
      if ((err as Error).name !== "NotAllowedError" || this.blocked) return;
      this.blocked = true;
      this.on.changed();
    }
  }

  members(): Member[] {
    const { link, theirs, video, screen } = this;
    const mine = this.mineNow();
    const me: Member = {
      id: this.pass?.identity ?? "",
      me: true,
      joining: false,
      speaking: false,
      signal: link ? this.signal : null,
      mic: mine.mic,
      camera: mine.camera && video ? this.own(video) : null,
      held: mine.camera && mine.held,
      screen: screen ? this.feed(screen.id, () => screen.picture) : null,
      sounds: [],
    };
    if (!link) return [me];
    const of = (p: Place, id = `${link.their}:${p}`) => this.feed(id, () => link.receiver(p)?.track);
    // A picture that has only just stopped is left up: it usually starts again.
    const here = link.connected || (this.linked && performance.now() - this.since < 3000);
    return [
      me,
      {
        id: link.who,
        me: false,
        joining: !this.linked,
        speaking: this.loud && theirs.mic,
        signal: link.connected ? this.signal : this.isDown ? 0 : null,
        mic: theirs.mic,
        camera: here && theirs.camera && !theirs.held && this.quality !== "sound" ? of("camera") : null,
        held: theirs.camera && theirs.held,
        screen: here && theirs.screen ? of("screen", theirs.screen) : null,
        sounds: link.receiver("mic") ? [of("mic"), of("screenSound")] : [],
      },
    ];
  }

  /** Who is speaking, from how loud the sound is as it arrives. */
  private hear() {
    const level = this.link?.connected ? (this.link.receiver("mic")?.getSynchronizationSources?.()[0]?.audioLevel ?? 0) : 0;
    const now = performance.now();
    if (level > 0.025) this.loudUntil = now + 600;
    const loud = now < this.loudUntil;
    if (loud !== this.loud) {
      this.loud = loud;
      this.on.changed();
    }
  }

  /* ---------------------------------------------------------------- messages */

  private say(m: Record<string, unknown>) {
    const ch = this.link?.messages;
    if (ch?.readyState === "open") ch.send(JSON.stringify(m));
  }

  private opened() {
    this.say({ t: "state", ...this.mineNow() });
    this.wantNow(true);
    for (const text of this.waitingTexts.splice(0)) this.link?.messages.send(text);
    if (this.link) this.on.arrived(this.link.who);
  }

  async send(topic: Topic, text: string, to?: string) {
    const { link } = this;
    // Nobody here, or not for them: there is no one to send it to.
    if (!link || (to && to !== link.who)) return;
    const pieces = Math.ceil(text.length / PART) || 1;
    for (let i = 0; i < pieces; i++) {
      const packet = JSON.stringify({ t: "msg", topic, i, of: pieces, s: text.slice(i * PART, (i + 1) * PART) });
      if (link.messages.readyState === "open") link.messages.send(packet);
      else if (link.messages.readyState === "connecting" && this.waitingTexts.length < 60) this.waitingTexts.push(packet);
      else throw new Error("not connected");
    }
  }

  /** Nothing in here is trusted: wrong shapes are dropped, and who sent it is known from the connection. */
  private read(text: string) {
    const { link } = this;
    if (!link || text.length > PART * 7) return;
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof m !== "object" || m === null) return;
    if (m.t === "state") {
      const before = this.theirs.screen;
      this.theirs = { mic: m.mic === true, camera: m.camera === true, held: m.held === true, screen: typeof m.screen === "string" && m.screen.length <= 40 ? m.screen : null };
      if (before && before !== this.theirs.screen) {
        this.feeds.delete(before);
        this.on.screenGone(before);
      }
      this.on.changed();
    } else if (m.t === "want") {
      this.theyWant = { video: m.video === "none" || m.video === "low" ? m.video : "full", screen: m.screen !== false };
      void this.apply();
    } else if (m.t === "msg") {
      const topic = m.topic as Topic;
      if (!["chat", "react", "board", "draw", "together"].includes(topic) || typeof m.s !== "string" || typeof m.i !== "number" || typeof m.of !== "number") return;
      if (m.of === 1) return this.on.message(topic, m.s, link.who);
      const so = m.i === 0 ? { n: 0, text: "" } : this.parts.get(topic);
      if (!so || so.n !== m.i || so.text.length + m.s.length > MOST_TEXT) return void this.parts.delete(topic);
      so.n++;
      so.text += m.s;
      if (so.n < m.of) return void this.parts.set(topic, so);
      this.parts.delete(topic);
      this.on.message(topic, so.text, link.who);
    }
  }

  async sendFile(file: File, _: string, onProgress: (p: number) => void) {
    // One after another: the pieces carry no label.
    const turn = this.sending.then(async () => {
      const { link } = this;
      const ch = link?.files;
      if (!link) return;
      if (!ch || ch.readyState !== "open") throw new Error("not connected");
      ch.send(JSON.stringify({ name: file.name, size: file.size }));
      ch.bufferedAmountLowThreshold = 256_000;
      for (let at = 0; at < file.size; at += FILE_PART) {
        const piece = await file.slice(at, at + FILE_PART).arrayBuffer();
        // Not too far ahead, or a big file would crowd out everything else.
        while (ch.bufferedAmount > 1_000_000) {
          if (ch.readyState !== "open" || this.link !== link) throw new Error("gone");
          await Promise.race([new Promise((r) => ch.addEventListener("bufferedamountlow", r, { once: true })), wait(1000)]);
        }
        if (ch.readyState !== "open") throw new Error("gone");
        ch.send(piece);
        onProgress(Math.min(1, (at + piece.byteLength) / file.size));
      }
    });
    this.sending = turn.catch(() => {});
    return turn;
  }

  private readFile(data: ArrayBuffer | string) {
    const { link } = this;
    if (!link) return;
    if (typeof data === "string") {
      this.incoming?.fail();
      this.incoming = null;
      let head: { name?: unknown; size?: unknown };
      try {
        head = JSON.parse(data);
      } catch {
        return;
      }
      const { name, size } = head;
      if (typeof name !== "string" || typeof size !== "number" || !(size >= 0 && size <= MOST_FILE)) return;
      let finish!: { done: (c: BlobPart[]) => void; fail: () => void };
      const whole = new Promise<BlobPart[]>((done, no) => (finish = { done, fail: () => no(new Error("gone")) }));
      whole.catch(() => {});
      const f = { name, size, got: 0, chunks: [] as ArrayBuffer[], tick: (() => {}) as (p: number) => void, ...finish };
      this.incoming = f;
      this.on.file({ from: link.who, name: name.slice(0, 300), size, read: (onProgress) => ((f.tick = onProgress), whole) });
      if (size === 0) f.done([]);
      return;
    }
    const f = this.incoming;
    if (!f) return;
    f.chunks.push(data);
    f.got += data.byteLength;
    if (f.got > f.size) {
      f.fail();
      this.incoming = null;
    } else if (f.got === f.size) {
      f.done(f.chunks);
      this.incoming = null;
    } else if (f.chunks.length % 16 === 0) f.tick(f.got / f.size);
  }

  /* ----------------------------------------------------- how good the picture is */

  receive(q: Quality) {
    this.quality = q;
    this.wantNow();
    void this.apply();
    this.on.changed();
  }

  private wantNow(always = false) {
    const pip = !!document.pictureInPictureElement || !!(window as { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    const hidden = document.visibilityState === "hidden" && !pip;
    // Sound only gives up faces, not a worksheet being shown to them.
    const want: Wants = { video: hidden || this.quality === "sound" ? "none" : this.quality, screen: !hidden };
    if (want.video === this.iWant.video && want.screen === this.iWant.screen && !always) return;
    this.iWant = want;
    this.say({ t: "want", ...want });
  }

  /** The best picture worth sending just now. */
  private best(): number {
    if (this.quality === "low") return 3;
    return this.theyWant.video === "low" || this.screen ? SMALL : 0;
  }

  private async apply() {
    const { link } = this;
    if (!link?.connected) return;
    const none = this.theyWant.video === "none";
    const step = STEPS[Math.max(this.pace.step, this.best())];
    const size = this.video?.mediaStreamTrack.getSettings();
    const short = Math.min(size?.width ?? 1280, size?.height ?? 720) || 720;
    const key = JSON.stringify([none, this.theyWant.screen, step, short, this.mineNow()]);
    if (key === this.applied) return;
    this.applied = key;
    const set = async (p: Place, values: RTCRtpEncodingParameters, rest: Partial<RTCRtpSendParameters> = {}) => {
      const sender = link.sender(p);
      if (!sender?.track) return;
      const params = sender.getParameters();
      if (!params.encodings?.length) return;
      Object.assign(params.encodings[0], values);
      await sender.setParameters({ ...params, ...rest } as RTCRtpSendParameters).catch(() => {});
    };
    // Voices first, always.
    await set("mic", { maxBitrate: 40_000, priority: "high", networkPriority: "high" });
    await set("camera", { active: !none && step.height > 0, ...(step.height ? { maxBitrate: step.kbps * 1000, maxFramerate: step.fps, scaleResolutionDownBy: Math.max(1, short / step.height) } : {}) }, { degradationPreference: "balanced" });
    await set("screen", { active: this.theyWant.screen, maxBitrate: 1_800_000, maxFramerate: 10 }, { degradationPreference: "maintain-resolution" });
  }

  private async measure() {
    const { link } = this;
    if (!link?.connected) return;
    const stats = await link.pc.getStats().catch(() => null);
    if (!stats || this.link !== link) return;
    let pair: { availableOutgoingBitrate?: number; currentRoundTripTime?: number; localCandidateId?: string; remoteCandidateId?: string } | undefined;
    const reading = { availableKbps: null as number | null, loss: null as number | null, rttMs: null as number | null, busy: false };
    let [jitterMs, got, lost] = [null as number | null, 0, 0];
    stats.forEach((s) => {
      if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
      else if (s.type === "candidate-pair" && !pair && s.nominated && s.state === "succeeded") pair = s;
      else if (s.type === "remote-inbound-rtp" && typeof s.fractionLost === "number") reading.loss = Math.max(reading.loss ?? 0, s.fractionLost);
      else if (s.type === "outbound-rtp" && s.kind === "video" && s.qualityLimitationReason === "cpu") reading.busy = true;
      else if (s.type === "inbound-rtp" && s.kind === "audio") {
        got += s.packetsReceived ?? 0;
        lost += Math.max(0, s.packetsLost ?? 0);
        if ((s.packetsReceived ?? 0) > 0) jitterMs = Math.max(jitterMs ?? 0, (s.jitter ?? 0) * 1000);
      }
    });
    if (pair) {
      if (pair.availableOutgoingBitrate) reading.availableKbps = pair.availableOutgoingBitrate / 1000;
      if (pair.currentRoundTripTime !== undefined) reading.rttMs = pair.currentRoundTripTime * 1000;
      const ends = [pair.localCandidateId, pair.remoteCandidateId].map((id) => (id ? (stats.get(id) as { candidateType?: string } | undefined)?.candidateType : undefined));
      if (ends[0]) this.via = ends.includes("relay") ? "relay" : "direct";
    }
    const [g, l] = [Math.max(0, got - this.voice.got), Math.max(0, lost - this.voice.lost)];
    this.voice = { got, lost };
    const heardLoss = g + l > 10 ? l / (g + l) : 0;

    const sendingPicture = this.mineNow().camera && this.theyWant.video !== "none";
    if (sendingPicture) {
      const was = STEPS[this.pace.step].height === 0;
      this.pace = nextPace(this.pace, reading, this.best());
      if (was !== (STEPS[this.pace.step].height === 0)) {
        this.say({ t: "state", ...this.mineNow() });
        this.on.changed();
      }
      void this.apply();
    }
    const signal = signalOf({ rttMs: reading.rttMs, loss: Math.max(heardLoss, this.pace.loss), jitterMs });
    if (signal !== this.signal) {
      this.signal = signal;
      this.on.changed();
    }
  }

  async stats(): Promise<[string, RTCStatsReport][]> {
    const { link } = this;
    const report = link && (await link.pc.getStats().catch(() => null));
    return report ? [[link.their, report]] : [];
  }
  route() {
    return this.via;
  }

  /* ------------------------------------------------------------------- sound */

  /** The two browsers agree the keys between themselves. Nobody in between has them. */
  secure() {
    return true;
  }
  canPlay() {
    return !this.blocked;
  }
  async play() {
    this.blocked = false;
    await Promise.all([...this.playing].map((el) => this.start(el)));
    this.on.changed();
  }

  /* ------------------------------------------------------------- going out */

  close() {
    if (this.closed) return;
    this.closed = true;
    this.pass = null;
    clearInterval(this.beat);
    clearInterval(this.ears);
    for (const t of [this.askTimer, this.mendTimer, this.renewTimer, this.hideTimer]) if (t) clearTimeout(t);
    window.removeEventListener("online", this.network);
    document.removeEventListener("visibilitychange", this.seen);
    this.incoming?.fail();
    this.link?.close();
    this.link = null;
    const { audio, video, screen } = this;
    this.unwatch(audio);
    this.unwatch(video);
    letGo(audio);
    letGo(video);
    screen?.picture.stop();
    screen?.sound?.stop();
    for (const el of this.playing) el.srcObject = null;
    this.playing.clear();
    this.feeds.clear();
  }
}
