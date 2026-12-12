"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ApiError, post, type OkSnapshot } from "./api";
import { REACTIONS, type Call, type CallState, type Facts, type Quality } from "./call";
import { chime, deviceProblem, problemHelp, type Media } from "./media";
import { DeviceSettings } from "./Prejoin";
import { ChatPanel, PeoplePanel, SessionPanel, waited, type DoHost, type SheetChoice } from "./Panels";
import type { PrivateNotes } from "./notes";
import { Sound, Stage, Tile, shownOf, type Shown, type View } from "./Stage";
import { StartTogether, Together } from "./Together";
import { Dialog, Icon, IconButton, Menu, MenuItem, lengthOf, timeOf, useNow } from "./ui";

type Side = "people" | "chat" | "session" | null;

/** A touch screen with no room to spare, held either way up. */
const PHONE = "(pointer: coarse) and (max-width: 760px), (pointer: coarse) and (max-height: 480px)";
const onPhone = (fn: () => void) => {
  const m = matchMedia(PHONE);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
};

export function CallScreen({ id, call, state, snap, offset, media, panel, sheets, doHost, onLeave, onEnd }: {
  id: string;
  call: Call;
  state: CallState;
  snap: OkSnapshot;
  offset: number;
  media: Media;
  panel: PrivateNotes;
  sheets: SheetChoice[];
  doHost: DoHost;
  onLeave: () => void;
  onEnd: () => void;
}) {
  const now = useNow(offset);
  const phone = React.useSyncExternalStore(onPhone, () => matchMedia(PHONE).matches, () => false);
  const { members } = state;
  const { mic: micOn, camera: camOn, screen: sharing } = state.mine;
  const shown = React.useMemo(() => shownOf(members), [members]);
  const people = React.useMemo(() => new Map((snap.people ?? []).map((p) => [p.id, p])), [snap.people]);

  const [side, setSide] = React.useState<Side>(null);
  const [view, setView] = React.useState<View>("auto");
  const [pinned, setPinned] = React.useState<string | null>(null);
  const [hideSelf, setHideSelf] = React.useState(false);
  const [focus, setFocus] = React.useState(false);
  const [drawing, setDrawing] = React.useState(false);
  const [dialog, setDialog] = React.useState<"settings" | "keys" | "leave" | "security" | "connection" | "together" | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [full, setFull] = React.useState(false);
  const shell = React.useRef<HTMLDivElement>(null);
  const myId = members[0]?.id || snap.me?.id || "";
  const host = snap.host;
  const isHost = snap.role === "host";
  const mayChat = snap.me?.chat !== false;
  const mayShare = snap.me?.share !== false;
  const canShare = mayShare && typeof navigator !== "undefined" && !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices;
  const handUp = !!snap.me?.hand;
  const alone = members.length <= 1 && state.phase === "live";
  const lead = isHost || snap.role === "cohost";
  const encrypted = state.secure && (state.engine === "direct" || snap.e2ee);
  React.useEffect(() => {
    if (!mayShare && sharing) void call.share(false);
  }, [mayShare, sharing, call]);

  /* ---- who is large ---- */
  const [speaker, setSpeaker] = React.useState<string | null>(null);
  const loudest = members.find((m) => m.speaking && !m.me)?.id ?? null;
  React.useEffect(() => {
    if (!loudest || loudest === speaker) return;
    // A cough shouldn't move the picture; someone taking over should.
    const t = setTimeout(() => setSpeaker(loudest), speaker ? 900 : 0);
    return () => clearTimeout(t);
  }, [loudest, speaker]);
  const pinnedNow = pinned && shown.some((t) => t.key === pinned) ? pinned : null;

  /* ---- chat counts as read while it's on screen ---- */
  React.useEffect(() => {
    call.setChatOpen(side === "chat");
    return () => call.setChatOpen(false);
  }, [call, side]);

  /* ---- someone at the door ---- */
  const waiting = host?.waiting ?? [];
  const knocked = React.useRef(new Set<string>());
  const waitingIds = waiting.map((w) => `${w.id}:${w.since}`).join();
  React.useEffect(() => {
    const fresh = waitingIds.split(",").filter((k) => k && !knocked.current.has(k));
    fresh.forEach((k) => knocked.current.add(k));
    if (fresh.length) void chime("waiting", media.choices.speaker).catch(() => {});
  }, [waitingIds, media.choices.speaker]);
  React.useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, "");
    document.title = waiting.length ? `(${waiting.length}) ${base}` : base;
    return () => void (document.title = base);
  }, [waiting.length]);

  /* ---- quiet reminders at five minutes and at one, for the practitioner alone ---- */
  const left = Date.parse(snap.endsAt) - now;
  const reminded = React.useRef("");
  const due = !isHost || !now || left <= 0 ? null : left <= 60_000 ? 1 : left <= 5 * 60_000 ? 5 : null;
  React.useEffect(() => {
    const key = `${snap.endsAt}:${due}`;
    if (!due || reminded.current === key) return;
    reminded.current = key;
    const mins = Math.ceil((Date.parse(snap.endsAt) - Date.now() - offset) / 60_000);
    call.notify(due === 1 ? "One minute left. Only you can see this." : `About ${mins} minutes left. Only you can see this.`, { ms: 12_000, action: { label: "Add 5 min", run: () => void doHost({ do: "extend", minutes: 5 }) } });
  }, [due, snap.endsAt, offset, call, doHost]);

  /* ---- device buttons ---- */
  const toggle = React.useCallback(async (kind: "mic" | "camera", on: boolean) => {
    setBusy(kind);
    try {
      await (kind === "mic" ? call.setMic(on) : call.setCamera(on));
    } catch (err) {
      const h = problemHelp(kind, deviceProblem(err));
      call.notify(`${h.title}. ${h.steps[0]}`, { tone: "warn", ms: 12_000 });
    } finally {
      setBusy(null);
    }
  }, [call]);
  const raise = React.useCallback(() => void post(id, "hand", { up: !handUp }).catch((e: ApiError) => call.notify(e.message, { tone: "warn" })), [id, handUp, call]);
  const toggleFull = React.useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell.current?.requestFullscreen?.().catch(() => {});
  }, []);
  React.useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const openSide = (s: Side) => setSide((cur) => (cur === s ? null : s));

  /* ---- keyboard ---- */
  const held = React.useRef(false);
  React.useEffect(() => {
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      return t.closest("input,textarea,select,dialog,[contenteditable]") !== null || e.metaKey || e.ctrlKey || e.altKey;
    };
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.repeat) return;
      const key = e.key.toLowerCase();
      if (key === " " && (e.target as HTMLElement).closest("button,a,[role=menu]") === null) {
        e.preventDefault();
        if (!micOn) {
          held.current = true;
          void toggle("mic", true);
        }
      } else if (key === "m") void toggle("mic", !micOn);
      else if (key === "v") void toggle("camera", !camOn);
      else if (key === "h") raise();
      else if (key === "c") openSide("chat");
      else if (key === "p") openSide("people");
      else if (key === "f") toggleFull();
      else if (key === "?") setDialog("keys");
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " " && held.current) {
        held.current = false;
        void toggle("mic", false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [micOn, camOn, toggle, raise, toggleFull]);

  /* ---- focus view, and any phone: the controls step back until you move or tap ---- */
  const [idle, setIdle] = React.useState(false);
  const stepsBack = focus || (phone && !alone);
  React.useEffect(() => {
    if (!stepsBack) return;
    let t: ReturnType<typeof setTimeout>;
    const wake = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), phone ? 6000 : 3500);
    };
    wake();
    const events = ["pointermove", "pointerdown", "keydown", "focusin"] as const;
    events.forEach((e) => window.addEventListener(e, wake));
    return () => {
      clearTimeout(t);
      events.forEach((e) => window.removeEventListener(e, wake));
      setIdle(false);
    };
  }, [stepsBack, phone]);
  useKeyboardRoom(shell);

  const screens = shown.filter((t) => t.screen);
  const pip = usePictureInPicture();
  const small = (pinnedNow && shown.find((t) => t.key === pinnedNow)) || screens.find((t) => !t.member.me) || shown.find((t) => t.member.id === speaker && !t.screen) || shown.find((t) => !t.member.me) || shown[0];
  const flip = phone && camOn ? () => void call.flipCamera().catch(() => call.notify("This device has only one camera.")) : undefined;
  const inTheWay = side || state.ask || dialog || waiting.length > 0 || state.phase !== "live" || state.notices.length > 0 || drawing;
  const started = snap.startedAt ? Date.parse(snap.startedAt) : state.startedAt ? state.startedAt + offset : null;

  return (
    <div ref={shell} className="tm-call" data-side={side ?? undefined} data-phone={phone || undefined} data-quiet={(stepsBack && idle && !inTheWay) || undefined}>
      {members.flatMap((m) => m.sounds).map((f) => <Sound key={f.id} feed={f} />)}
      <header className="tm-top">
        <strong>ThrivMeet</strong>
        {started !== null && now > 0 && <time aria-label="Time in the meeting">{lengthOf(now - started)}</time>}
        {isHost && now > 0 && <span className="tm-countdown" data-soon={left <= 5 * 60_000 || undefined} title="Only you can see this">{now < Date.parse(snap.startsAt) ? `Starts at ${timeOf(snap.startsAt)}` : left > 0 ? `${Math.ceil(left / 60_000)} min left` : `${Math.floor(-left / 60_000)} min over`}</span>}
        <span className="tm-grow" />
        {snap.locked && <span className="tm-chip"><Icon name="lock" size={15} /> Locked</span>}
        {state.quality !== "full" && <button type="button" className="tm-chip" data-tone="gold" onClick={() => setDialog("settings")}><Icon name="signal" size={15} /> {state.quality === "low" ? "Low data" : "Sound only"}</button>}
        <EncryptionChip on={encrypted} scrambled={state.scrambled} onClick={() => setDialog("security")} />
      </header>

      <div className="tm-body">
        <Stage
          call={call} shown={shown} people={people} view={view} pinned={pinnedNow} onPin={setPinned} speaker={speaker}
          mirror={media.choices.mirror && !call.facesAway()} hideSelf={hideSelf} onHideSelf={() => setHideSelf(true)} onFlip={flip} board={state.board} drawing={drawing && screens.length > 0}
          mayDraw={mayChat} host={!!host} onDrawingDone={() => setDrawing(false)}
        />
        {state.together && <Together key={state.together.id} state={state.together} call={call} host={lead} myId={myId} />}
        {alone && !state.board.open && <p className="tm-alone" role="status">{waiting.length ? "Someone is waiting to come in." : isHost ? "You're the first here. We'll let you know when someone is waiting." : "You're the only one here at the moment."}</p>}
        {side && (
          <aside className="tm-side" aria-label={{ people: "People", chat: "Chat", session: "Your session" }[side]}>
            <header>
              <h2>{{ people: "People", chat: "Chat", session: "Your session" }[side]}</h2>
              {side === "session" && <small><Icon name="lock" size={13} /> Only you can see this</small>}
              <IconButton icon="close" label="Close" size={18} tone="plain" onClick={() => setSide(null)} />
            </header>
            {side === "people" && <PeoplePanel snap={snap} now={now} live={members} myId={myId} doHost={doHost} publicId={id} onCopied={(t) => call.notify(t)} />}
            {side === "chat" && <ChatPanel call={call} chat={state.chat} people={people} myId={myId} allowed={mayChat} />}
            {side === "session" && isHost && <SessionPanel key={sharing ? "sharing" : "private"} snap={snap} panel={panel} sheets={sheets} doHost={doHost} now={now} sharing={sharing} onTogether={mayChat ? () => setDialog("together") : null} />}
          </aside>
        )}
      </div>

      <div className="tm-floats" aria-hidden>{state.floats.map((f) => <span key={f.id} style={{ "--x": `${(f.id * 37) % 70}%` } as React.CSSProperties}>{f.emoji}<small>{f.from === myId ? "You" : people.get(f.from)?.name}</small></span>)}</div>
      <p className="tm-sr" aria-live="polite">{state.floats.length > 0 && `${state.floats.at(-1)!.from === myId ? "You" : (people.get(state.floats.at(-1)!.from)?.name ?? "Someone")} reacted ${state.floats.at(-1)!.emoji}`}</p>

      <div className="tm-notices">
        {waiting.map((w) => (
          <div key={w.id} className="tm-notice" role="alert" data-tone="door">
            <p><strong>{w.name}</strong> is at the door<small>{waited(now - Date.parse(w.since))}</small></p>
            <button type="button" className="tm-btn tm-btn-main" onClick={() => void doHost({ do: "admit", id: w.id })}>Let in</button>
            <button type="button" className="tm-btn" onClick={() => void doHost({ do: "reject", id: w.id })}>Not now</button>
          </div>
        ))}
        {state.phase === "reconnecting" && (
          <div className="tm-notice" role="status" data-tone="warn">
            <p>{state.moving ? "Moving to our other video service. This takes a few seconds…" : state.theirs ? "The other person's connection has dropped. We'll bring them back as soon as it returns…" : state.struggling ? "Still reconnecting. Your meeting is safe, and we'll keep trying." : "Connection dropped. Getting you back in…"}</p>
            {state.struggling && !state.moving && snap.engine?.canMove && <button type="button" className="tm-btn tm-btn-main" onClick={() => void call.tryBackup()}>Try backup connection</button>}
          </div>
        )}
        {state.stalled && state.phase === "live" && <div className="tm-notice" role="status" data-tone="warn"><p>The connection has paused. Hold on a moment…</p></div>}
        {!state.canPlay && <div className="tm-notice" role="alert" data-tone="warn"><p>Your browser is holding the sound back.</p><button type="button" className="tm-btn tm-btn-main" onClick={() => void call.play()}>Turn sound on</button></div>}
        {state.ask && (
          <div className="tm-notice" role="alertdialog" aria-label="A request from the host" data-tone="door">
            <p>The host asks if you would turn your {state.ask === "mic" ? "microphone" : "camera"} on.</p>
            <button type="button" className="tm-btn tm-btn-main" onClick={() => void toggle(state.ask!, true)}>Turn on</button>
            <button type="button" className="tm-btn" onClick={() => call.refuseAsk()}>Not now</button>
          </div>
        )}
        <div role="status" aria-live="polite">
          {state.notices.map((n) => (
            <div key={n.id} className="tm-notice" data-tone={n.tone}>
              <p>{n.text}</p>
              {n.action && <button type="button" className="tm-btn" onClick={() => { n.action!.run(); call.dismiss(n.id); }}>{n.action.label}</button>}
              <IconButton icon="close" label="Dismiss" size={14} tone="plain" onClick={() => call.dismiss(n.id)} />
            </div>
          ))}
        </div>
      </div>

      <nav className="tm-bar" aria-label="Meeting controls">
        <div className="tm-bar-left">
          <Menu align="start" button={(p) => <IconButton {...p} icon={view === "grid" ? "grid" : "speaker"} label="Layout" tone="plain" />}>
            {(close) => (
              <>
                {([["auto", "speaker", "Automatic", "Whoever matters most right now"], ["speaker", "speaker", "Speaker", "One person large"], ["grid", "grid", "Grid", "Everyone the same size"]] as const).map(([v, icon, label, hint]) => (
                  <MenuItem key={v} icon={icon} label={label} hint={hint} checked={view === v} onClick={() => { setView(v); setPinned(null); close(); }} />
                ))}
                <hr />
                <MenuItem icon="focus" label="Focus view" hint="Hides the controls until you move" checked={focus} onClick={() => { setFocus(!focus); close(); }} />
                <MenuItem icon="camera" label="Show my own picture" checked={!hideSelf} onClick={() => { setHideSelf(!hideSelf); close(); }} />
              </>
            )}
          </Menu>
          {pip.supported && <IconButton icon="pip" label={pip.open ? "Close the small window" : "Keep on top in a small window"} tone="plain" aria-pressed={pip.open} onClick={() => void pip.toggle()} className="tm-wide" />}
        </div>

        <div className="tm-bar-mid">
          <IconButton icon={micOn ? "mic" : "micOff"} label={micOn ? "Mute" : "Unmute"} tone={micOn ? undefined : "off"} aria-pressed={micOn} disabled={busy === "mic"} onClick={() => void toggle("mic", !micOn)} />
          <IconButton icon={camOn ? "camera" : "cameraOff"} label={camOn ? "Turn camera off" : "Turn camera on"} tone={camOn ? undefined : "off"} aria-pressed={camOn} disabled={busy === "camera"} onClick={() => void toggle("camera", !camOn)} />
          {canShare && <IconButton icon="screen" label={sharing ? "Stop sharing your screen" : "Share your screen"} tone={sharing ? "on" : undefined} aria-pressed={sharing} disabled={state.phase !== "live"} onClick={() => void call.share(!sharing)} className="tm-wide" />}
          <IconButton icon="hand" label={handUp ? "Lower your hand" : "Raise your hand"} tone={handUp ? "on" : undefined} aria-pressed={handUp} onClick={raise} className="tm-wide" />
          {mayChat && (
            <Menu button={(p) => <IconButton {...p} icon="smile" label="Send a reaction" className="tm-wide" />}>
              {(close) => <div className="tm-reactions">{REACTIONS.map((e) => <button key={e} type="button" aria-label={`React with ${e}`} onClick={() => { void call.react(e); close(); }}>{e}</button>)}</div>}
            </Menu>
          )}
          <More
            {...{ call, canShare, sharing, handUp, raise, mayChat, camOn, drawing, setDrawing, full, toggleFull, setDialog, pip, phone, hideSelf, setHideSelf }}
            together={lead && mayChat}
            quality={state.quality} boardOpen={state.board.open} screens={screens.length > 0} clearPin={() => setPinned(null)}
          />
          <IconButton icon="leave" label="Leave" tone="danger" onClick={() => (isHost ? setDialog("leave") : onLeave())} />
        </div>

        <div className="tm-bar-right">
          {isHost && <IconButton icon="note" label="Your session: time, check-in and notes" tone={side === "session" ? "on" : "plain"} aria-pressed={side === "session"} onClick={() => openSide("session")} />}
          <IconButton icon="people" label="People" tone={side === "people" ? "on" : "plain"} aria-pressed={side === "people"} badge={waiting.length} onClick={() => openSide("people")} />
          <IconButton icon="chat" label="Chat" tone={side === "chat" ? "on" : "plain"} aria-pressed={side === "chat"} badge={state.unread} onClick={() => openSide("chat")} />
        </div>
      </nav>

      <Dialog open={dialog === "settings"} onClose={() => setDialog(null)} title="Settings">
        <DeviceSettings choices={media.choices} failed={media.backgroundFailed} ready={camOn} cameraOn={camOn} onChange={(c) => { void media.choose(c); void call.choose(c).catch(() => call.notify("That couldn't be used. Is it plugged in?", { tone: "warn" })); }} />
        <QualityChoice quality={state.quality} automatic={state.automatic} onChange={(q, auto) => call.setQuality(q, auto)} />
      </Dialog>
      <Dialog open={dialog === "keys"} onClose={() => setDialog(null)} title="Keyboard shortcuts">
        <dl className="tm-keys">
          {[["M", "Mute or unmute"], ["Space", "Hold to talk while muted"], ["V", "Camera on or off"], ["H", "Raise or lower your hand"], ["C", "Chat"], ["P", "People"], ["F", "Full screen"], ["?", "This list"]].map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}
        </dl>
      </Dialog>
      <Dialog open={dialog === "security"} onClose={() => setDialog(null)} title="Privacy in this meeting">
        <Privacy on={encrypted} scrambled={state.scrambled} direct={state.engine === "direct"} />
      </Dialog>
      <Dialog open={dialog === "connection"} onClose={() => setDialog(null)} title="Your connection">
        <Connection call={call} state={state} canMove={!!snap.engine?.canMove} />
      </Dialog>
      <StartTogether open={dialog === "together"} onClose={() => setDialog(null)} call={call} />
      <Dialog open={dialog === "leave"} onClose={() => setDialog(null)} title="Leave the meeting?">
        <div className="tm-form">
          <button type="button" className="tm-btn tm-btn-danger" onClick={onEnd}>End for everyone</button>
          <button type="button" className="tm-btn" onClick={onLeave}>Just leave</button>
          <p className="tm-fine">If you just leave, the others stay in the meeting and you can come back.</p>
        </div>
      </Dialog>

      {pip.target && createPortal(<SmallWindow shown={small} person={small && people.get(small.member.id)} micOn={micOn} camOn={camOn} toggle={toggle} onLeave={() => (isHost ? window.focus() : onLeave())} isHost={isHost} back={pip.close} />, pip.target)}
    </div>
  );
}

/** An iPhone's keyboard covers the bottom of the page without telling it, so the chat box would be underneath. */
function useKeyboardRoom(shell: React.RefObject<HTMLDivElement | null>) {
  React.useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const fit = () => shell.current?.style.setProperty("--keyboard", `${v.scale > 1.05 ? 0 : Math.max(0, Math.round(window.innerHeight - v.height - v.offsetTop))}px`);
    v.addEventListener("resize", fit);
    v.addEventListener("scroll", fit);
    return () => {
      v.removeEventListener("resize", fit);
      v.removeEventListener("scroll", fit);
    };
  }, [shell]);
}

function More({ call, canShare, sharing, handUp, raise, mayChat, camOn, drawing, setDrawing, full, toggleFull, setDialog, pip, quality, boardOpen, screens, clearPin, phone, hideSelf, setHideSelf, together }: {
  call: Call; canShare: boolean; sharing: boolean; handUp: boolean; raise: () => void; mayChat: boolean; camOn: boolean; drawing: boolean; setDrawing: (on: boolean) => void; full: boolean; toggleFull: () => void;
  setDialog: (d: "settings" | "keys" | "security" | "connection" | "together") => void; phone: boolean; hideSelf: boolean; setHideSelf: (on: boolean) => void; together: boolean; pip: Pip; quality: Quality; boardOpen: boolean; screens: boolean; clearPin: () => void;
}) {
  const touch = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
  return (
    <Menu align="end" button={(p) => <IconButton {...p} icon="more" label="More" />}>
      {(close) => {
        const run = (fn: () => void) => () => { close(); fn(); };
        return (
          <>
            <div className="tm-narrow">
              {mayChat && <div className="tm-reactions">{REACTIONS.map((e) => <button key={e} type="button" aria-label={`React with ${e}`} onClick={run(() => void call.react(e))}>{e}</button>)}</div>}
              <MenuItem icon="hand" label={handUp ? "Lower your hand" : "Raise your hand"} onClick={run(raise)} />
              {canShare && <MenuItem icon="screen" label={sharing ? "Stop sharing your screen" : "Share your screen"} onClick={run(() => void call.share(!sharing))} />}
              {pip.supported && <MenuItem icon="pip" label="Keep on top in a small window" onClick={run(() => void pip.toggle())} />}
            </div>
            {mayChat && <MenuItem icon="board" label={boardOpen ? "Close the whiteboard" : "Open the whiteboard"} hint="For everyone in the meeting" onClick={run(() => { clearPin(); call.draw({ o: "show", on: !boardOpen }); })} />}
            {mayChat && screens && <MenuItem icon="pen" label="Draw on the shared screen" checked={drawing} onClick={run(() => setDrawing(!drawing))} />}
            {together && <MenuItem icon="breath" label="Do something together" hint="Breathing, a quiet timer, a question" onClick={run(() => setDialog("together"))} />}
            {phone && hideSelf && <MenuItem icon="camera" label="Show my own picture" onClick={run(() => setHideSelf(false))} />}
            {phone && !hideSelf && <MenuItem icon="minimise" label="Hide my own picture" onClick={run(() => setHideSelf(true))} />}
            {camOn && touch && <MenuItem icon="flip" label="Use the other camera" onClick={run(() => void call.flipCamera().catch(() => call.notify("This device has only one camera.")))} />}
            <MenuItem icon="signal" label="Low-data mode" hint="Smaller pictures, same clear sound. Saves battery too" checked={quality === "low"} onClick={run(() => call.setQuality(quality === "low" ? "full" : "low"))} />
            <MenuItem icon="volume" label="Sound only" hint="Switches off your camera and other people's" checked={quality === "sound"} onClick={run(() => call.setQuality(quality === "sound" ? "full" : "sound"))} />
            <hr />
            {document.fullscreenEnabled && <MenuItem icon="full" label={full ? "Leave full screen" : "Full screen"} onClick={run(toggleFull)} />}
            <MenuItem icon="settings" label="Camera, microphone and speaker" onClick={run(() => setDialog("settings"))} />
            {!touch && <MenuItem icon="keyboard" label="Keyboard shortcuts" onClick={run(() => setDialog("keys"))} />}
            <MenuItem icon="swap" label="Your connection" onClick={run(() => setDialog("connection"))} />
            <MenuItem icon="shield" label="Privacy in this meeting" onClick={run(() => setDialog("security"))} />
          </>
        );
      }}
    </Menu>
  );
}

function QualityChoice({ quality, automatic, onChange }: { quality: Quality; automatic: boolean; onChange: (q: Quality, auto: boolean) => void }) {
  const options = [
    ["auto", "Automatic", "Lowers the picture by itself if your connection weakens"],
    ["full", "Best picture", ""],
    ["low", "Low data", "Smaller pictures. Good for mobile data"],
    ["sound", "Sound only", "No cameras at all"],
  ] as const;
  const now = automatic ? "auto" : quality;
  return (
    <fieldset className="tm-form">
      <legend>Picture quality</legend>
      {options.map(([v, label, hint]) => (
        <label key={v} className="tm-tick"><input type="radio" name="quality" checked={now === v} onChange={() => onChange(v === "auto" ? "full" : v, v === "auto")} /> <span>{label}{hint && <small>{hint}</small>}</span></label>
      ))}
    </fieldset>
  );
}

function EncryptionChip({ on, scrambled, onClick }: { on: boolean; scrambled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="tm-chip" data-tone={on && !scrambled ? "teal" : "warn"} onClick={onClick}>
      <Icon name={on && !scrambled ? "shield" : "unlock"} size={15} /> <span>{!on ? "Not end-to-end encrypted" : scrambled ? "Encryption problem" : "End-to-end encrypted"}</span>
    </button>
  );
}

function Privacy({ on, scrambled, direct }: { on: boolean; scrambled: boolean; direct: boolean }) {
  return (
    <div className="tm-prose">
      {direct ? (
        <>
          <p><strong>This is a direct, encrypted call between the two of you.</strong> Sound, picture, chat, files and drawings are locked on your device and unlocked on the other person&apos;s, with keys your two browsers agree between themselves.</p>
          <p>ThriveSphere&apos;s own server introduces the two browsers to each other. If the call needs help getting through, it is passed along by Cloudflare, which can tell that a call is happening and how much data it uses, but can&apos;t see or hear it.</p>
        </>
      ) : (
        <>
          {on ? <p><strong>This meeting is end-to-end encrypted.</strong> Sound, picture, chat, files and drawings are locked on your device and unlocked on the others&apos;. LiveKit, the company whose network carries them, can&apos;t see or hear them.</p> : <p><strong>This meeting isn&apos;t end-to-end encrypted.</strong> It is still encrypted on its way to and from LiveKit, the company that carries it.</p>}
          {scrambled && <p className="tm-error">Something couldn&apos;t be unlocked on your device. If you can&apos;t see or hear someone, leave and join again.</p>}
          <p>ThriveSphere&apos;s own server gives each person the key once they&apos;ve been let in. LiveKit can tell that a call is happening, how long it lasts and how many people are in it, but not who they are.</p>
        </>
      )}
      <p>Nothing is recorded or transcribed. Chat, files and drawings disappear when the meeting ends. Anyone in a meeting could still photograph or record their own screen, as with any video call.</p>
    </div>
  );
}

/** In words first, because numbers only help if you know what they should be. */
function verdict(f: Facts | null, phase: CallState["phase"]): { word: string; text: string } {
  if (phase !== "live") return { word: "Reconnecting", text: "We're getting you back in." };
  if (!f) return { word: "Measuring…", text: "This takes a couple of seconds." };
  if (f.loss > 8 || f.rttMs > 600 || f.jitterMs > 120) return { word: "Poor", text: "Words may drop out. Moving nearer to your router, or using sound only, will help." };
  if (f.loss > 3 || f.rttMs > 350 || f.jitterMs > 60) return { word: "Fair", text: "Fine for talking. The picture may soften at times." };
  if (f.loss > 1 || f.rttMs > 150 || f.jitterMs > 30) return { word: "Good", text: "Clear sound and a steady picture." };
  return { word: "Excellent", text: "Clear sound and picture." };
}

function Connection({ call, state, canMove }: { call: Call; state: CallState; canMove: boolean }) {
  React.useEffect(() => {
    call.watchFacts(true);
    return () => call.watchFacts(false);
  }, [call]);
  const f = state.facts;
  const v = verdict(f, state.phase);
  const rate = (kbps: number) => (kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${Math.round(kbps)} kbps`);
  return (
    <div className="tm-prose">
      <p role="status"><strong>{v.word}</strong>. {v.text}</p>
      <dl className="tm-facts">
        <div><dt>Video service</dt><dd>{state.engine === "direct" ? (f?.route === "direct" ? "Direct call, straight between you" : "Direct call, through a relay") : "LiveKit"}</dd></div>
        {f && (
          <>
            <div><dt>Delay</dt><dd>{f.rttMs ? `${Math.round(f.rttMs)} ms` : "Not known yet"}</dd></div>
            <div><dt>Lost on the way</dt><dd>{f.loss.toFixed(1)}%</dd></div>
            <div><dt>Unevenness</dt><dd>{Math.round(f.jitterMs)} ms</dd></div>
            <div><dt>Coming in</dt><dd>{rate(f.downKbps)}{f.height > 0 && `, picture ${f.height}p`}</dd></div>
            <div><dt>Going out</dt><dd>{rate(f.upKbps)}</dd></div>
          </>
        )}
      </dl>
      {canMove && (
        <>
          <button type="button" className="tm-btn" disabled={state.moving} onClick={() => void call.tryBackup()}>{state.moving ? "Moving…" : "Try our other video service"}</button>
          <p className="tm-fine">For when this one isn&apos;t working well. Everyone moves together, and there will be a short break while you do.</p>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------ picture in picture */

type PipApi = { requestWindow(o: { width: number; height: number }): Promise<Window> };
type Pip = { supported: boolean; open: boolean; target: HTMLElement | null; toggle: () => Promise<void>; close: () => void };

/** A small window that stays on top, with the controls where the browser allows it. */
function usePictureInPicture(): Pip {
  const [win, setWin] = React.useState<Window | null>(null);
  const [videoOpen, setVideoOpen] = React.useState(false);
  const api = typeof window === "undefined" ? undefined : (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
  const plain = typeof document !== "undefined" && document.pictureInPictureEnabled;
  const close = React.useCallback(() => {
    win?.close();
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
  }, [win]);
  React.useEffect(() => () => win?.close(), [win]);
  const toggle = async () => {
    if (win || document.pictureInPictureElement) return close();
    if (api) {
      const w = await api.requestWindow({ width: 380, height: 270 }).catch(() => null);
      if (!w) return;
      for (const sheet of document.querySelectorAll('link[rel="stylesheet"], style')) w.document.head.append(sheet.cloneNode(true));
      w.document.body.className = document.body.className;
      w.document.title = "ThrivMeet";
      w.addEventListener("pagehide", () => setWin(null));
      setWin(w);
      return;
    }
    const video = document.querySelector<HTMLVideoElement>(".tm-main video") ?? document.querySelector<HTMLVideoElement>(".tm-stage video");
    if (!video) return;
    await video.requestPictureInPicture().catch(() => {});
    setVideoOpen(!!document.pictureInPictureElement);
    video.addEventListener("leavepictureinpicture", () => setVideoOpen(false), { once: true });
  };
  return { supported: !!api || plain, open: !!win || videoOpen, target: win?.document.body ?? null, toggle, close };
}

function SmallWindow({ shown, person, micOn, camOn, toggle, onLeave, isHost, back }: { shown: Shown | undefined; person: Parameters<typeof Tile>[0]["person"]; micOn: boolean; camOn: boolean; toggle: (k: "mic" | "camera", on: boolean) => Promise<void>; onLeave: () => void; isHost: boolean; back: () => void }) {
  return (
    <div className="tm-call tm-pip">
      {shown && <Tile shown={shown} person={person} mirror={false} pinned={false} fill={!shown.screen} small />}
      <div className="tm-pip-bar">
        <IconButton icon={micOn ? "mic" : "micOff"} label={micOn ? "Mute" : "Unmute"} tone={micOn ? undefined : "off"} size={18} onClick={() => void toggle("mic", !micOn)} />
        <IconButton icon={camOn ? "camera" : "cameraOff"} label={camOn ? "Turn camera off" : "Turn camera on"} tone={camOn ? undefined : "off"} size={18} onClick={() => void toggle("camera", !camOn)} />
        <IconButton icon="full" label="Back to the meeting" size={18} onClick={back} />
        {!isHost && <IconButton icon="leave" label="Leave" tone="danger" size={18} onClick={onLeave} />}
      </div>
    </div>
  );
}
