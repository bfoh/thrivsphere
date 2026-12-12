"use client";

import * as React from "react";
import {
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  VideoPresets,
  createLocalAudioTrack,
  createLocalVideoTrack,
  type AudioCaptureOptions,
} from "livekit-client";
import type { BackgroundProcessorWrapper } from "@livekit/track-processors";

/**
 * Camera, microphone and speaker.
 *
 * The same tracks go from the preview into the meeting, so people see and test
 * exactly what others will get, and the browser asks for permission once.
 */

export type Background = "none" | "blur" | "light" | "own";
export type Choices = { camera?: string; mic?: string; speaker?: string; background: Background; mirror: boolean };

const KEY = "thrivmeet:devices";
export function savedChoices(): Choices {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Choices>;
    return { background: v.background === "blur" || v.background === "light" || (v.background === "own" && ownBackground()) ? v.background : "none", mirror: v.mirror !== false, camera: v.camera, mic: v.mic, speaker: v.speaker };
  } catch {
    return { background: "none", mirror: true };
  }
}
export function saveChoices(c: Choices) {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    // Private browsing. They'll be asked again next time.
  }
}

/** Voice first: these are what make a call in a kitchen bearable. */
export const VOICE: AudioCaptureOptions = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

/** Apps that open links in a small browser of their own, where cameras often don't work. */
export function insideApp(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): string | null {
  if (/Instagram/.test(ua)) return "Instagram";
  if (/FBAN|FBAV|FB_IAB/.test(ua)) return "Facebook";
  if (/LinkedInApp/.test(ua)) return "LinkedIn";
  if (/WhatsApp/.test(ua)) return "WhatsApp";
  if (/TikTok|musical_ly|BytedanceWebview/i.test(ua)) return "TikTok";
  if (/Snapchat/.test(ua)) return "Snapchat";
  // An Android app's own web view, whichever app it is.
  return /; wv\)/.test(ua) ? "another app" : null;
}

export type DeviceProblem = "blocked" | "system" | "missing" | "busy" | "unsupported" | "other";

/** What stopped the browser giving us a device. They need different fixes. */
export function deviceProblem(err: unknown): DeviceProblem {
  const e = err as { name?: string; message?: string };
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "unsupported";
  if (e?.name === "NotAllowedError" || e?.name === "SecurityError") return /system/i.test(e.message ?? "") ? "system" : "blocked";
  if (e?.name === "NotFoundError" || e?.name === "OverconstrainedError") return "missing";
  if (e?.name === "NotReadableError" || e?.name === "AbortError") return "busy";
  return "other";
}

export function problemHelp(kind: "camera" | "mic", p: DeviceProblem): { title: string; steps: string[] } {
  const what = kind === "camera" ? "camera" : "microphone";
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const ios = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && typeof document !== "undefined" && "ontouchend" in document);
  const android = /Android/.test(ua);
  const mac = /Macintosh/.test(ua) && !ios;
  const firefox = /Firefox/.test(ua);
  const safari = /Safari/.test(ua) && !/Chrom|Edg|Firefox/.test(ua);
  switch (p) {
    case "blocked":
      return {
        title: `Your ${what} is blocked for this site`,
        steps: ios
          ? ["Tap the button beside the web address, then Website Settings.", `Set ${kind === "camera" ? "Camera" : "Microphone"} to Allow.`, "Then press Try again."]
          : android
            ? ["Tap the icon to the left of the web address, then Permissions.", `Allow the ${what}.`, "Then press Try again."]
            : safari
              ? ["In the menu bar choose Safari, then Settings for This Website.", `Set ${kind === "camera" ? "Camera" : "Microphone"} to Allow.`, "Then press Try again."]
              : firefox
                ? [`Click the crossed-out ${what} icon beside the web address.`, "Remove the block.", "Then press Try again."]
                : ["Click the icon to the left of the web address.", `Switch ${kind === "camera" ? "Camera" : "Microphone"} on.`, "Then press Try again."],
      };
    case "system":
      return {
        title: `Your ${mac ? "Mac" : "computer"} is blocking the ${what}`,
        steps: mac
          ? [`Open System Settings, Privacy & Security, ${kind === "camera" ? "Camera" : "Microphone"}.`, "Switch your browser on.", "You may need to reopen the browser."]
          : ["Open your device's privacy settings.", `Allow your browser to use the ${what}.`],
      };
    case "missing":
      return { title: `We can't find a ${what}`, steps: [`Check that it is plugged in and switched on.`, "Then press Try again."] };
    case "busy":
      return { title: `Something else is using your ${what}`, steps: ["Close other video calls, apps or browser tabs that might be using it.", "Then press Try again."] };
    case "unsupported":
      return { title: "This browser can't make video calls", steps: ["If you opened this from another app, open it in Safari or Chrome instead."] };
    default:
      return { title: `Your ${what} didn't start`, steps: ["Press Try again.", "If it still won't start, reload the page."] };
  }
}

/** Switch a camera or microphone off for good, with anything drawn over it. */
export function letGo(t: LocalAudioTrack | LocalVideoTrack | null) {
  if (t instanceof LocalVideoTrack) void t.stopProcessor().catch(() => {}).finally(() => t.stop());
  else t?.stop();
}

/* ---------------------------------------------------------- backgrounds */

const OWN = "thrivmeet:background";
/** A picture they chose. It stays in this browser and is never sent to us. */
export function ownBackground(): string | null {
  try {
    const v = localStorage.getItem(OWN);
    return v?.startsWith("data:image/jpeg;base64,") ? v : null;
  } catch {
    return null;
  }
}
/** Made the size of the camera's picture, and redrawn, so nothing else in the file comes with it. */
export async function keepBackground(file: File): Promise<void> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 15_000_000) throw new Error("Choose a JPEG, PNG or WebP picture under 15 MB.");
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("That picture couldn't be opened. Try another.");
  });
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [1280, 720];
  const k = Math.max(1280 / picture.width, 720 / picture.height);
  canvas.getContext("2d")!.drawImage(picture, (1280 - picture.width * k) / 2, (720 - picture.height * k) / 2, picture.width * k, picture.height * k);
  picture.close();
  try {
    localStorage.setItem(OWN, canvas.toDataURL("image/jpeg", 0.82));
  } catch {
    throw new Error("This browser won't let us keep a picture. Try blur instead.");
  }
}

const MODEL = "/vision/selfie_segmenter.tflite";
const LIGHT = "/vision/room.svg";
let ready: Promise<boolean> | null = null;

/** Whether blur can really work here: the browser can do it and the files are present. */
export function backgroundsReady(): Promise<boolean> {
  ready ??= (async () => {
    try {
      const { supportsBackgroundProcessors } = await import("@livekit/track-processors");
      if (!supportsBackgroundProcessors()) return false;
      // Without a graphics chip to do it, the whole page slows to a crawl.
      const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
      if (!gl) return false;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return (await fetch(MODEL, { method: "HEAD" })).ok;
    } catch {
      return false;
    }
  })();
  return ready;
}

/**
 * Blur or replace what's behind someone. Runs on their own device: no picture
 * is sent anywhere for it.
 *
 * Never throws. If it can't be done, or makes this device too slow to use, it
 * is taken off again and `failed` is called: they must be told, because they
 * would otherwise believe their room couldn't be seen.
 */
export async function applyBackground(track: LocalVideoTrack, to: Background, failed: () => void): Promise<void> {
  const drop = async () => {
    await track.stopProcessor().catch(() => {});
    failed();
  };
  try {
    await setBackground(track, to);
  } catch {
    return drop();
  }
  // The first second or so is always slow, while it starts.
  if (to !== "none") void new Promise((r) => setTimeout(r, 1500)).then(runsSmoothly).then((ok) => void (!ok && track.getProcessor() && drop()));
}

/** Whether the page still keeps time, over three seconds. A page nobody is looking at is slowed on purpose. */
function runsSmoothly(): Promise<boolean> {
  return new Promise((resolve) => {
    let beats = 0;
    let hidden = document.hidden;
    const t = setInterval(() => {
      beats++;
      hidden ||= document.hidden;
    }, 100);
    setTimeout(() => {
      clearInterval(t);
      resolve(hidden || beats >= 15);
    }, 3000);
  });
}

async function setBackground(track: LocalVideoTrack, to: Background): Promise<void> {
  const current = track.getProcessor() as BackgroundProcessorWrapper | undefined;
  const mode = to === "blur" ? ({ mode: "background-blur", blurRadius: 12 } as const) : to === "light" || to === "own" ? ({ mode: "virtual-background", imagePath: (to === "own" && ownBackground()) || LIGHT } as const) : ({ mode: "disabled" } as const);
  if (current?.switchTo) {
    await current.switchTo(mode);
    return;
  }
  if (to === "none") return;
  const { BackgroundProcessor } = await import("@livekit/track-processors");
  await track.setProcessor(BackgroundProcessor({ ...mode, assetPaths: { tasksVisionFileSet: "/vision", modelAssetPath: MODEL } }));
}

/* -------------------------------------------------------------- preview */

/** `tried`: whether this person has been asked about it yet. */
export type DeviceState = { on: boolean; starting: boolean; tried: boolean; problem: DeviceProblem | null };

export type Media = {
  audio: LocalAudioTrack | null;
  video: LocalVideoTrack | null;
  camera: DeviceState;
  mic: DeviceState;
  choices: Choices;
  /** Both say whether it is now as asked. */
  setCamera(on: boolean): Promise<boolean>;
  setMic(on: boolean): Promise<boolean>;
  choose(c: Partial<Choices>): Promise<void>;
  /** They asked for a background and can't have it, so their real one shows. */
  backgroundFailed: boolean;
  dropBackground(): void;
  /** Hand the tracks to the call. The preview no longer owns them. */
  take(): { audio: LocalAudioTrack | null; video: LocalVideoTrack | null };
  stop(): void;
};

const untried: DeviceState = { on: false, starting: false, tried: false, problem: null };
const idle: DeviceState = { ...untried, tried: true };

export function useMedia(): Media {
  const [audio, setAudio] = React.useState<LocalAudioTrack | null>(null);
  const [video, setVideo] = React.useState<LocalVideoTrack | null>(null);
  const [camera, setCam] = React.useState(untried);
  const [mic, setMicState] = React.useState(untried);
  const [choices, setChoices] = React.useState<Choices>({ background: "none", mirror: true });
  const [backgroundFailed, setBackgroundFailed] = React.useState(false);
  const dropBackground = React.useCallback(() => {
    setBackgroundFailed(true);
    setChoices((c) => ({ ...c, background: "none" }));
    saveChoices({ ...savedChoices(), background: "none" });
  }, []);
  const live = React.useRef({ audio: null as LocalAudioTrack | null, video: null as LocalVideoTrack | null, gone: false, camTurn: 0, micTurn: 0, camStart: null as Promise<boolean> | null, micStart: null as Promise<boolean> | null });

  const stopVideo = () => {
    const v = live.current.video;
    live.current.video = null;
    setVideo(null);
    letGo(v);
  };
  const stopAudio = () => {
    live.current.audio?.stop();
    live.current.audio = null;
    setAudio(null);
  };

  // Each start has a turn number: if someone presses the button again before
  // the camera answers, the late one is switched straight off again. Asking for
  // it twice is one start, not two that cancel each other.
  const startCamera = (c: Choices): Promise<boolean> => {
    const p = openCamera(c);
    live.current.camStart = p;
    void p.finally(() => live.current.camStart === p && (live.current.camStart = null));
    return p;
  };
  const startMic = (c: Choices): Promise<boolean> => {
    const p = openMic(c);
    live.current.micStart = p;
    void p.finally(() => live.current.micStart === p && (live.current.micStart = null));
    return p;
  };
  const openCamera = async (c: Choices): Promise<boolean> => {
    const turn = ++live.current.camTurn;
    setCam({ on: false, starting: true, tried: true, problem: null });
    try {
      const open = (deviceId?: string) => createLocalVideoTrack({ resolution: VideoPresets.h720.resolution, ...(deviceId ? { deviceId } : { facingMode: "user" as const }) });
      const track = await open(c.camera).catch((err) => {
        // The camera chosen last time may be unplugged today.
        if (c.camera && deviceProblem(err) === "missing") return open();
        throw err;
      });
      if (live.current.gone || turn !== live.current.camTurn) {
        track.stop();
        return live.current.camStart ?? false;
      }
      stopVideo();
      live.current.video = track;
      if (c.background !== "none") {
        if (await backgroundsReady()) await applyBackground(track, c.background, dropBackground);
        else dropBackground();
      }
      if (live.current.video !== track) return false;
      setVideo(track);
      setCam({ on: true, starting: false, tried: true, problem: null });
      return true;
    } catch (err) {
      if (turn === live.current.camTurn) setCam({ on: false, starting: false, tried: true, problem: deviceProblem(err) });
      return false;
    }
  };
  const openMic = async (c: Choices): Promise<boolean> => {
    const turn = ++live.current.micTurn;
    setMicState({ on: false, starting: true, tried: true, problem: null });
    try {
      const open = (deviceId?: string) => createLocalAudioTrack({ ...VOICE, deviceId });
      const track = await open(c.mic).catch((err) => {
        if (c.mic && deviceProblem(err) === "missing") return open();
        throw err;
      });
      if (live.current.gone || turn !== live.current.micTurn) {
        track.stop();
        return live.current.micStart ?? false;
      }
      stopAudio();
      live.current.audio = track;
      setAudio(track);
      setMicState({ on: true, starting: false, tried: true, problem: null });
      return true;
    } catch (err) {
      if (turn === live.current.micTurn) setMicState({ on: false, starting: false, tried: true, problem: deviceProblem(err) });
      return false;
    }
  };

  React.useEffect(() => {
    const l = live.current;
    l.gone = false;
    return () => {
      l.gone = true;
      l.audio?.stop();
      letGo(l.video);
      l.audio = l.video = null;
    };
  }, []);

  const loaded = React.useRef(false);
  const current = () => {
    if (loaded.current) return choices;
    loaded.current = true;
    const saved = savedChoices();
    setChoices(saved);
    return saved;
  };

  return {
    audio,
    video,
    camera,
    mic,
    choices,
    backgroundFailed,
    dropBackground,
    async setCamera(on) {
      if (on) return live.current.camStart ?? (live.current.video ? true : startCamera(current()));
      live.current.camTurn++;
      live.current.camStart = null;
      stopVideo();
      setCam(idle);
      return true;
    },
    async setMic(on) {
      if (on) return live.current.micStart ?? (live.current.audio ? true : startMic(current()));
      live.current.micTurn++;
      live.current.micStart = null;
      stopAudio();
      setMicState(idle);
      return true;
    },
    async choose(change) {
      const next = { ...current(), ...change };
      setChoices(next);
      saveChoices(next);
      if (change.background !== undefined) setBackgroundFailed(false);
      if (change.camera !== undefined && (camera.on || camera.starting)) await startCamera(next);
      else if (change.background !== undefined && live.current.video) await applyBackground(live.current.video, next.background, dropBackground);
      if (change.mic !== undefined && (mic.on || mic.starting)) await startMic(next);
    },
    take() {
      const taken = { audio: live.current.audio, video: live.current.video };
      live.current.audio = live.current.video = null;
      setAudio(null);
      setVideo(null);
      setCam(idle);
      setMicState(idle);
      return taken;
    },
    stop() {
      live.current.camTurn++;
      live.current.micTurn++;
      live.current.camStart = live.current.micStart = null;
      stopVideo();
      stopAudio();
      setCam(idle);
      setMicState(idle);
    },
  };
}

export type Devices = { cameras: MediaDeviceInfo[]; mics: MediaDeviceInfo[]; speakers: MediaDeviceInfo[] };

/** Whether the browser has already been told yes, so starting them won't surprise anyone. */
export async function alreadyAllowed(): Promise<{ camera: boolean; mic: boolean }> {
  const ask = async (name: string) => {
    try {
      return (await navigator.permissions.query({ name: name as PermissionName })).state === "granted";
    } catch {
      return false;
    }
  };
  const [camera, mic] = await Promise.all([ask("camera"), ask("microphone")]);
  return { camera, mic };
}

/** What can be chosen. Names only appear once the browser has given permission, so `when` asks again. */
export function useDevices(when: unknown): Devices {
  const [devices, setDevices] = React.useState<Devices>({ cameras: [], mics: [], speakers: [] });
  React.useEffect(() => {
    let off = false;
    const load = async () => {
      const get = (kind: MediaDeviceKind) => Room.getLocalDevices(kind, false).then((d) => d.filter((x) => x.deviceId), () => []);
      const [cameras, mics, speakers] = await Promise.all([get("videoinput"), get("audioinput"), get("audiooutput")]);
      if (!off) setDevices({ cameras, mics, speakers });
    };
    void load();
    navigator.mediaDevices?.addEventListener?.("devicechange", load);
    return () => {
      off = true;
      navigator.mediaDevices?.removeEventListener?.("devicechange", load);
    };
  }, [when]);
  return devices;
}

export const canChooseSpeaker = () => typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;

/** A bar of 0 to 1 for how loud the microphone is. */
export function useLevel(track: LocalAudioTrack | null): number {
  const [level, setLevel] = React.useState(0);
  React.useEffect(() => {
    if (!track) return;
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    const timer = setInterval(() => {
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      analyser.getFloatTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((n, x) => n + x * x, 0) / data.length);
      // Speech sits around -40 to -15 dB; spread that over the bar.
      const db = 20 * Math.log10(rms || 1e-6);
      setLevel(Math.max(0, Math.min(1, (db + 55) / 40)));
    }, 80);
    return () => {
      clearInterval(timer);
      setLevel(0);
      void ctx.close();
    };
  }, [track]);
  return level;
}

/* --------------------------------------------------------------- sounds */

/** Two soft notes, made here so there is no file to fetch. */
export async function chime(kind: "test" | "waiting" | "join", speaker?: string): Promise<void> {
  const rate = 24_000;
  const notes = kind === "test" ? [523, 659, 784] : kind === "waiting" ? [659, 880] : [523, 659];
  const each = 0.22;
  const n = Math.floor(rate * (each * notes.length + 0.5));
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + n * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const v = notes.reduce((sum, f, k) => (t < k * each ? sum : sum + Math.sin(2 * Math.PI * f * t) * Math.exp(-6 * (t - k * each)) * Math.min(1, (t - k * each) * 200)), 0);
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v * (kind === "test" ? 0.35 : 0.2))) * 32767, true);
  }
  const url = URL.createObjectURL(new Blob([view.buffer], { type: "audio/wav" }));
  const audio = new Audio(url);
  try {
    if (speaker && canChooseSpeaker()) await audio.setSinkId(speaker);
    await audio.play();
    await new Promise((done) => (audio.onended = done));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ----------------------------------------------------- connection check */

export type Speed = { ping: number; jitter: number; downMbps: number; upMbps: number; reachable: boolean; verdict: "good" | "fair" | "poor" };

export async function checkConnection(media: string | null): Promise<Speed> {
  const time = async (fn: () => Promise<unknown>) => {
    const t = performance.now();
    await fn();
    return performance.now() - t;
  };
  let reachable = false;
  const pings: number[] = [];
  // A direct call has no address of its own to time, so our own server stands in.
  const ping = () => time(() => fetch(media ?? "/api/meet/speed", { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(6000) }));
  try {
    await ping(); // the first includes setting the connection up
    for (let i = 0; i < 6; i++) pings.push(await ping());
    reachable = true;
  } catch {
    // Told apart from slow below.
  }
  const body = new Uint8Array(400_000);
  for (let i = 0; i < body.length; i += 65_536) crypto.getRandomValues(body.subarray(i, i + 65_536));
  const started = performance.now();
  const res = await fetch("/api/meet/speed", { method: "POST", body, signal: AbortSignal.timeout(20_000) });
  const uploaded = performance.now();
  if (!res.ok) throw new Error("speed");
  const bytes = (await res.arrayBuffer()).byteLength;
  const down = performance.now() - uploaded;
  const mbps = (size: number, ms: number) => (size * 8) / 1000 / Math.max(ms, 1);
  const sorted = [...pings].sort((a, b) => a - b);
  const delay = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const jitter = pings.length > 1 ? pings.slice(1).reduce((n, p, i) => n + Math.abs(p - pings[i]), 0) / (pings.length - 1) : 0;
  const downMbps = mbps(bytes, down);
  const upMbps = mbps(body.length, uploaded - started);
  const verdict = !reachable || upMbps < 0.4 || downMbps < 0.6 || delay > 400 ? "poor" : upMbps < 1.5 || downMbps < 2 || delay > 180 || jitter > 60 ? "fair" : "good";
  return { ping: delay, jitter, downMbps, upMbps, reachable, verdict };
}
