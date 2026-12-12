"use client";

import * as React from "react";
import Image from "next/image";
import type { LocalVideoTrack } from "livekit-client";
import type { OkSnapshot } from "./api";
import { post } from "./api";
import { alreadyAllowed, backgroundsReady, canChooseSpeaker, checkConnection, chime, insideApp, keepBackground, ownBackground, problemHelp, useDevices, useLevel, type Background, type Choices, type Devices, type Media, type Speed } from "./media";
import { Dialog, Icon, IconButton, dayOf, initials, timeOf, untilText, useNow } from "./ui";

export type JoinAs = "camera" | "voice" | "sound";
export type Practitioner = { name: string; title: string; photo: string | null } | null;

export function Preview({ track, mirror }: { track: LocalVideoTrack; mirror: boolean }) {
  const ref = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  return <video ref={ref} autoPlay playsInline muted data-mirror={mirror || undefined} />;
}

const never = () => () => {};

/** Everything to settle before going in. Nothing here is seen or heard by anyone else. */
export function Prejoin({ id, snap, offset, media, practitioner, busy, error, onJoin }: {
  id: string;
  snap: OkSnapshot;
  offset: number;
  media: Media;
  practitioner: Practitioner;
  busy: boolean;
  error: string | null;
  onJoin: (as: JoinAs) => void;
}) {
  const now = useNow(offset, 5000);
  const level = useLevel(media.audio);
  const [settings, setSettings] = React.useState(false);
  const open = snap.phase === "open";
  // False until this page's code is running. The buttons arrive drawn before
  // that, and a press would otherwise go nowhere.
  const ready = React.useSyncExternalStore(never, () => true, () => false);
  // Someone who has allowed this before sees and hears themselves at once, as
  // they would expect. Anyone else is asked only when they press something.
  const first = React.useRef(true);
  const here = React.useRef(false);
  React.useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  React.useEffect(() => {
    if (!first.current) return;
    first.current = false;
    void alreadyAllowed().then((yes) => {
      if (!here.current) return;
      if (yes.mic) void media.setMic(true);
      if (yes.camera) void media.setCamera(true);
    });
  }, [media]);
  // A microphone matters more than a camera, so its problem is shown first.
  const kind = media.mic.problem ? "mic" : "camera";
  const problem = media.mic.problem ?? media.camera.problem;
  const help = problem && problemHelp(kind, problem);
  const host = snap.role === "host";
  const back = !host && snap.admission === "admitted";
  const [speaker, setSpeaker] = React.useState<boolean | null>(null);
  const [line, setLine] = React.useState<Speed["verdict"] | "failed" | null>(null);
  const [heard, setHeard] = React.useState(false);
  if (level > 0.12 && !heard) setHeard(true);
  const joinLabel = host ? "Start the meeting" : back ? "Rejoin" : "Ask to join";

  return (
    <main className="tm-pre">
      <section className="tm-pre-look" aria-label="Your camera and microphone">
        <div className="tm-preview">
          {media.video ? <Preview track={media.video} mirror={media.choices.mirror} /> : <PreviewOff media={media} />}
          <div className="tm-preview-bar">
            <IconButton
              icon={media.mic.on ? "mic" : "micOff"}
              label={media.mic.on ? "Turn microphone off" : "Turn microphone on"}
              tone={media.mic.on ? undefined : "off"}
              aria-pressed={media.mic.on}
              disabled={media.mic.starting}
              onClick={() => void media.setMic(!media.mic.on)}
            />
            <IconButton
              icon={media.camera.on ? "camera" : "cameraOff"}
              label={media.camera.on ? "Turn camera off" : "Turn camera on"}
              tone={media.camera.on ? undefined : "off"}
              aria-pressed={media.camera.on}
              disabled={media.camera.starting}
              onClick={() => void media.setCamera(!media.camera.on)}
            />
            <IconButton icon="settings" label="Camera, microphone and speaker" onClick={() => setSettings(true)} />
          </div>
        </div>
        {media.backgroundFailed && !settings && <p className="tm-error" role="status">{NO_BACKGROUND}</p>}
        <div className="tm-level" role="meter" aria-label="Microphone volume" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
          <Icon name={media.mic.on ? "mic" : "micOff"} size={17} />
          <span>{Array.from({ length: 16 }, (_, i) => <i key={i} data-on={level * 16 > i || undefined} />)}</span>
          <em>{!media.mic.on ? "Microphone off" : level > 0.12 ? "We can hear you" : "Say something to test it"}</em>
        </div>
        {help && (
          <div className="tm-help" role="alert">
            <h2>{help.title}</h2>
            <ol>{help.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            <button type="button" className="tm-btn" onClick={() => void (kind === "camera" ? media.setCamera(true) : media.setMic(true))}>Try again</button>
          </div>
        )}
        <div className="tm-checks">
          <SpeakerTest speaker={media.choices.speaker} onAnswer={setSpeaker} />
          <ConnectionTest address={snap.media} onAnswer={setLine} />
        </div>
        <Readiness mic={!media.mic.tried ? null : media.mic.on ? (heard ? true : null) : false} camera={!media.camera.tried ? null : media.camera.on} speaker={speaker} line={line === null ? null : line !== "poor" && line !== "failed"} />
      </section>

      <section className="tm-pre-about">
        <InsideApp />
        <p className="tm-when">
          {dayOf(snap.startsAt)}
          <strong>{timeOf(snap.startsAt)} to {timeOf(snap.endsAt)}</strong>
        </p>
        <h1>{snap.kind === "team" ? "Team call" : host ? `Your session with ${snap.withName?.trim() || "your client"}` : snap.role === "participant" ? "Your session" : "You're invited to join a session"}</h1>
        {practitioner && snap.role === "participant" && snap.kind === "session" && (
          <div className="tm-who">
            {practitioner.photo ? <Image src={practitioner.photo} alt="" width={56} height={56} /> : <span aria-hidden>{initials(practitioner.name)}</span>}
            <p><strong>{practitioner.name}</strong>{practitioner.title}</p>
          </div>
        )}

        {!snap.available ? (
          <Unavailable backup={snap.backup} open={open} />
        ) : open ? (
          <div className="tm-join">
            <button type="button" className="pill pill-teal" disabled={!ready || busy} onClick={() => onJoin(media.camera.on || media.camera.starting || !media.camera.tried ? "camera" : "voice")}>
              {busy ? "One moment…" : joinLabel}
            </button>
            <div className="tm-join-other">
              <button type="button" disabled={!ready || busy} onClick={() => onJoin("voice")}><Icon name="cameraOff" size={18} /> Join without camera</button>
              <button type="button" disabled={!ready || busy} onClick={() => onJoin("sound")}><Icon name="volume" size={18} /> Join by sound only</button>
            </div>
            <p className="tm-fine">
              {host ? "Nobody can come in until you let them in." : back ? "You've already been let in, so you can go straight back." : snap.kind === "team" ? "The person who started the call will let you in." : "Your practitioner will let you in. Until then nobody can see or hear you."}
            </p>
          </div>
        ) : (
          <div className="tm-join" aria-live="polite">
            <p className="tm-opens"><Icon name="clock" /> {now && Date.parse(snap.opensAt) > now ? <>Opens at {timeOf(snap.opensAt)}, in {untilText(Date.parse(snap.opensAt) - now)}</> : "Opening…"}</p>
            <p className="tm-fine">Use the time to test your camera and sound. This page opens by itself when it&apos;s time.</p>
          </div>
        )}
        {error && <p className="tm-error" role="alert">{error}</p>}
        {snap.role === "participant" && snap.kind === "session" && <CheckIn id={id} />}
        {snap.e2ee && <p className="tm-fine tm-secure"><Icon name="shield" size={18} /> Sound, picture and chat are end-to-end encrypted. Sessions are not recorded.</p>}
      </section>

      <Dialog open={settings} onClose={() => setSettings(false)} title="Camera, microphone and speaker">
        <DeviceSettings choices={media.choices} failed={media.backgroundFailed} ready={`${media.camera.on}${media.mic.on}`} onChange={(c) => void media.choose(c)} cameraOn={media.camera.on} />
      </Dialog>
    </main>
  );
}

function PreviewOff({ media }: { media: Media }) {
  return (
    <div className="tm-preview-off">
      <span aria-hidden><Icon name="cameraOff" size={34} /></span>
      <p aria-live="polite">{media.camera.starting ? "Starting your camera…" : "Your camera is off"}</p>
      {!media.camera.tried && !media.mic.tried && (
        <button type="button" className="tm-btn" onClick={() => void Promise.all([media.setMic(true), media.setCamera(true)])}>Check my camera and microphone</button>
      )}
    </div>
  );
}

export function Unavailable({ backup, open }: { backup: string | null; open: boolean }) {
  return (
    <div className="tm-help" role="status">
      <h2>Video sessions aren&apos;t available here just now</h2>
      {backup ? (
        <>
          <p>Please use your practitioner&apos;s backup meeting room instead. It opens in a new tab.</p>
          <a className="tm-btn" href={backup} target="_blank" rel="noopener noreferrer">Open the backup room</a>
        </>
      ) : (
        <p>{open ? "Your practitioner will contact you about how to meet." : "Please come back nearer the time."}</p>
      )}
    </div>
  );
}

/** For links opened inside another app, whose own small browser often can't use a camera. */
export function InsideApp({ onAnyway }: { onAnyway?: () => void }) {
  const app = React.useSyncExternalStore(never, () => insideApp(), () => null);
  // The guest link's secret is still in the address until it has been used.
  const unused = React.useSyncExternalStore(never, () => new URLSearchParams(location.hash.slice(1)).has("i"), () => false);
  const [copied, setCopied] = React.useState(false);
  if (!app) return null;
  const apple = /iPhone|iPad/.test(navigator.userAgent);
  return (
    <div className="tm-help" role="status">
      <h2>You&apos;ve opened this inside {app}</h2>
      <p>Video calls often don&apos;t work there. Open this page in {apple ? "Safari" : "Chrome"} instead: look for &ldquo;Open in browser&rdquo; in the menu, or copy the link and paste it there.</p>
      <div className="tm-row">
        <button type="button" className="tm-btn" onClick={() => void navigator.clipboard?.writeText(location.href).then(() => setCopied(true), () => {})}>{copied ? "Copied" : "Copy the link"}</button>
        {unused && onAnyway && <button type="button" className="tm-btn" onClick={onAnyway}>Carry on here</button>}
      </div>
    </div>
  );
}

/** What has been checked so far, and what hasn't. Nothing here stops anyone joining. */
function Readiness({ mic, camera, speaker, line }: Record<"mic" | "camera" | "speaker" | "line", boolean | null>) {
  const items = [["Microphone", mic], ["Camera", camera], ["Speaker", speaker], ["Connection", line]] as const;
  // A camera is a choice; the rest are needed to talk.
  const good = mic && speaker !== false && line !== false;
  const bad = mic === false || speaker === false || line === false;
  return (
    <div className="tm-ready" role="status">
      <strong data-good={(good && !bad) || undefined}>{good && !bad ? (speaker && line ? "You're ready" : "You're ready to talk") : bad ? "Something may need a look" : "Not checked yet"}</strong>
      <ul>{items.map(([label, ok]) => <li key={label} data-ok={ok === null ? undefined : String(ok)}><Icon name={ok ? "check" : ok === null ? "clock" : "close"} size={15} /> {label}<span className="tm-sr">{ok === null ? " not checked" : ok ? " working" : label === "Camera" || label === "Microphone" ? " off" : " needs a look"}</span></li>)}</ul>
    </div>
  );
}

/** A few notes through the speaker chosen, then a question only the person can answer. */
function SpeakerTest({ speaker, onAnswer }: { speaker?: string; onAnswer: (ok: boolean) => void }) {
  const [state, setState] = React.useState<"idle" | "playing" | "ask" | "yes" | "no">("idle");
  const play = async () => {
    setState("playing");
    await chime("test", speaker).catch(() => {});
    setState("ask");
  };
  return (
    <div className="tm-check">
      <button type="button" className="tm-btn" onClick={() => void play()} disabled={state === "playing"}><Icon name="volume" size={18} /> {state === "playing" ? "Playing…" : "Test speaker"}</button>
      <p aria-live="polite">
        {state === "ask" && <>Did you hear it? <button type="button" onClick={() => { setState("yes"); onAnswer(true); }}>Yes</button> <button type="button" onClick={() => { setState("no"); onAnswer(false); }}>No</button></>}
        {state === "yes" && "Your speaker works."}
        {state === "no" && "Turn your volume up, check your headphones, or choose another speaker in settings."}
      </p>
    </div>
  );
}

const NO_BACKGROUND = "Your device couldn't do that smoothly, so it's off and your real background is showing.";

const VERDICT = {
  good: "Your connection is good for video.",
  fair: "Your connection is fine, though the picture may soften at times.",
  poor: "Your connection is weak. Joining by sound only will be steadier.",
};

function ConnectionTest({ address, onAnswer }: { address: string | null; onAnswer: (v: Speed["verdict"] | "failed") => void }) {
  const [state, setState] = React.useState<"idle" | "running" | "failed" | Speed>("idle");
  const run = async () => {
    setState("running");
    const r = await checkConnection(address).catch(() => "failed" as const);
    setState(r);
    onAnswer(r === "failed" ? r : r.verdict);
  };
  const r = typeof state === "object" ? state : null;
  return (
    <div className="tm-check">
      <button type="button" className="tm-btn" onClick={() => void run()} disabled={state === "running"}><Icon name="signal" size={18} /> {state === "running" ? "Testing…" : "Test connection"}</button>
      <p aria-live="polite" data-verdict={r?.verdict}>
        {state === "failed" && "The test couldn't finish. Check you're online, then try again."}
        {r && (r.reachable ? VERDICT[r.verdict] : "We can't reach the video service from this network. A work or school network may be blocking it: try mobile data.")}
        {r && <small>{r.reachable && `${Math.round(r.ping)} ms delay, `}{r.downMbps.toFixed(1)} Mbps down, {r.upMbps.toFixed(1)} Mbps up</small>}
      </p>
    </div>
  );
}

export function DeviceSettings({ choices, failed, ready, onChange, cameraOn }: { choices: Choices; failed: boolean; ready: unknown; onChange: (c: Partial<Choices>) => void; cameraOn: boolean }) {
  const devices = useDevices(ready);
  const [backgrounds, setBackgrounds] = React.useState(false);
  React.useEffect(() => void backgroundsReady().then(setBackgrounds), []);
  const [own, setOwn] = React.useState(() => !!ownBackground());
  const [problem, setProblem] = React.useState<string | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const options: { value: Background; label: string }[] = [{ value: "none", label: "None" }, { value: "blur", label: "Blur" }, { value: "light", label: "Soft colour" }, ...(own ? [{ value: "own" as const, label: "My picture" }] : [])];
  return (
    <div className="tm-form">
      <Choose label="Camera" devices={devices.cameras} value={choices.camera} onChange={(camera) => onChange({ camera })} />
      <Choose label="Microphone" devices={devices.mics} value={choices.mic} onChange={(mic) => onChange({ mic })} />
      {canChooseSpeaker() && <Choose label="Speaker" devices={devices.speakers} value={choices.speaker} onChange={(speaker) => onChange({ speaker })} />}
      {backgrounds && (
        <fieldset>
          <legend>Background</legend>
          <div className="tm-seg">
            {options.map((o) => (
              <label key={o.value}>
                <input type="radio" name="background" checked={choices.background === o.value} onChange={() => onChange({ background: o.value })} />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
          <button type="button" className="tm-link" onClick={() => picker.current?.click()}>{own ? "Choose a different picture" : "Use a picture of your own"}</button>
          <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            setProblem(null);
            // The same choice made again wouldn't change anything, so it goes by way of none.
            if (f) void keepBackground(f).then(() => { setOwn(true); if (choices.background === "own") onChange({ background: "none" }); setTimeout(() => onChange({ background: "own" }), 300); }, (err: Error) => setProblem(err.message));
          }} />
          {problem && <p className="tm-error" role="alert">{problem}</p>}
          {failed && <p className="tm-error" role="alert">{NO_BACKGROUND}</p>}
          <small>{cameraOn ? "Done on your own device, and your picture stays on it. It can slow an older one down." : "Used when your camera is on."}</small>
        </fieldset>
      )}
      <label className="tm-tick"><input type="checkbox" checked={choices.mirror} onChange={(e) => onChange({ mirror: e.target.checked })} /> Show me my own picture as in a mirror</label>
    </div>
  );
}

function Choose({ label, devices, value, onChange }: { label: string; devices: Devices["mics"]; value?: string; onChange: (id: string) => void }) {
  const id = React.useId();
  const named = devices.filter((d) => d.label);
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={named.some((d) => d.deviceId === value) ? value : (named[0]?.deviceId ?? "")} onChange={(e) => onChange(e.target.value)} disabled={named.length === 0}>
        {named.length === 0 && <option value="">Allow access first to see your choices</option>}
        {named.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
      </select>
    </div>
  );
}

/** Optional, and for the practitioner alone. */
export function CheckIn({ id }: { id: string }) {
  const [space, setSpace] = React.useState<"yes" | "partly" | "no" | null>(null);
  const [text, setText] = React.useState("");
  const [state, setState] = React.useState<"idle" | "sending" | "sent" | string>("idle");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("sending");
    try {
      await post(id, "checkin", { privateSpace: space, text });
      setState("sent");
    } catch (err) {
      setState((err as Error).message);
    }
  };
  return (
    <details className="tm-checkin">
      <summary>Anything you&apos;d like your practitioner to know first? <small>Optional</small></summary>
      <form onSubmit={(e) => void send(e)}>
        <fieldset>
          <legend>Are you somewhere private?</legend>
          <div className="tm-seg">
            {([["yes", "Yes"], ["partly", "Partly"], ["no", "No"]] as const).map(([v, l]) => (
              <label key={v}><input type="radio" name="space" checked={space === v} onChange={() => setSpace(v)} /><span>{l}</span></label>
            ))}
          </div>
        </fieldset>
        <label htmlFor="checkin-text">What would you like to talk about today?</label>
        <textarea id="checkin-text" rows={3} maxLength={1000} value={text} onChange={(e) => { setText(e.target.value); if (state !== "idle") setState("idle"); }} />
        <button className="tm-btn" disabled={state === "sending" || (!space && !text.trim())}>{state === "sending" ? "Sending…" : "Send to my practitioner"}</button>
        <p role="status" className="tm-fine">
          {state === "sent" ? "Sent. Only your practitioner can read it." : state !== "idle" && state !== "sending" ? state : "Only your practitioner can read this. It isn't watched outside your session, so if you need help now, call 999 or Samaritans on 116 123."}
        </p>
      </form>
    </details>
  );
}
