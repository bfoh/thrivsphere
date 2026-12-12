"use client";

import * as React from "react";
import type { Snapshot } from "@/lib/meet/service";
import { ApiError, getSnapshot, post, type OkSnapshot } from "./api";
import { Call } from "./call";
import { After } from "./After";
import { CallScreen } from "./CallScreen";
import { insideApp, useMedia, type DeviceState, type Media } from "./media";
import { useNotes } from "./notes";
import type { DoHost, SheetChoice } from "./Panels";
import { CheckIn, InsideApp, Prejoin, Preview, type JoinAs, type Practitioner } from "./Prejoin";
import { Icon, IconButton, dayOf, timeOf, useNow } from "./ui";

/**
 * The meeting page, from opening the link to saying goodbye.
 *
 * Which screen shows follows from two things: what our server says about this
 * person and this meeting, asked again every few seconds, and whether there is
 * a call going on. Being let in is the server's word, never the page's guess.
 */
export function MeetApp({ id, initial, practitioner, sheets, signInUrl }: {
  id: string;
  initial: Snapshot;
  practitioner: Practitioner;
  sheets: SheetChoice[];
  signInUrl: string;
}) {
  const [snap, setSnap] = React.useState<Snapshot>(initial);
  const [offset, setOffset] = React.useState(0);
  const [call, setCall] = React.useState<Call | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [offline, setOffline] = React.useState(false);
  const [claiming, setClaiming] = React.useState(false);
  const [wants, setWants] = React.useState<JoinAs | null>(null);
  const [anyway, setAnyway] = React.useState(false);
  const media = useMedia();
  const state = React.useSyncExternalStore(call?.subscribe ?? NOTHING, call?.get ?? NULL, NULL);

  /* ---- going in ---- */
  // What the answers below need to know when they arrive, however late.
  const now = React.useRef({ call: null as Call | null, wants: null as JoinAs | null, media, low: false });
  React.useEffect(() => {
    now.current = { ...now.current, call, wants, media };
  }, [call, wants, media]);
  const begin = React.useCallback((as: JoinAs) => {
    const c = new Call(id, { ...now.current.media.choices });
    now.current.call = c;
    setCall(c);
    if (as === "sound") c.setQuality("sound");
    else if (now.current.low) c.setQuality("low");
    const tracks = now.current.media.take();
    if (as !== "camera" && tracks.video) {
      tracks.video.stop();
      tracks.video = null;
    }
    void c.start(tracks);
  }, [id]);

  const take = React.useCallback((s: Snapshot) => {
    setSnap(s);
    setOffline(false);
    if (s.access !== "ok") return;
    setOffset(Date.parse(s.now) - Date.now());
    // The server says we've been let in.
    now.current.low = s.defaultQuality === "low";
    const { call: going, wants: as } = now.current;
    going?.follow(s.engine);
    if (!going && as && s.admission === "admitted" && s.phase === "open") begin(as);
  }, [begin]);
  // Answers can arrive out of order; only the newest question's counts.
  const turn = React.useRef(0);
  const refresh = React.useCallback(async () => {
    const mine = ++turn.current;
    try {
      const s = await getSnapshot(id);
      if (mine === turn.current) take(s);
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) setOffline(true);
    }
  }, [id, take]);

  /* The camera is allowed on this page alone, and browsers decide that when a
     page is first loaded. If we got here from another page without a real load,
     load it now, or the camera would be refused with no way to allow it. */
  React.useEffect(() => {
    const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (entry && !new URL(entry.name).pathname.startsWith("/meet/")) location.reload();
  }, []);

  /* A guest link carries its secret after the #, which browsers never send to
     any server or log. Swap it for a cookie and wipe it from the address bar. */
  React.useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get("i");
    // A guest link works in one browser. Inside another app's it would be used
    // up in a place where the camera may not work, so they are asked first.
    if (!token || (insideApp() && !anyway)) return;
    history.replaceState(null, "", location.pathname);
    const claim = async () => {
      await null;
      setClaiming(true);
      await post(id, "claim", { token }).then(refresh, (e: ApiError) => setError(e.message));
      setClaiming(false);
    };
    void claim();
  }, [id, refresh, anyway]);

  /* ---- keep up with the server ---- */
  const ok = snap.access === "ok" ? snap : null;
  const waiting = !call && wants !== null && ok?.admission === "waiting";
  const live = state !== null && state.phase !== "over";
  const every = waiting ? 3000 : live ? (ok?.host ? 8000 : 20_000) : 15_000;
  React.useEffect(() => {
    if (!ok) return;
    const t = setInterval(() => void refresh(), every);
    const seen = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [ok === null, every, refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const opensIn = ok?.phase === "early" ? Date.parse(ok.opensAt) - Date.parse(ok.now) : null;
  React.useEffect(() => {
    if (opensIn === null || opensIn > 3_600_000) return;
    const t = setTimeout(() => void refresh(), Math.max(500, opensIn + 400));
    return () => clearTimeout(t);
  }, [opensIn, refresh]);

  const join = async (as: JoinAs) => {
    setBusy(true);
    setError(null);
    // Their first press asks for the microphone, and the camera if they want
    // it. If the microphone is refused we stop and say how to fix it; pressing
    // again goes in without.
    // Pressed while they are still starting, it waits for them.
    const settled = (d: DeviceState) => d.tried && !d.starting;
    const heard = settled(media.mic) || (await media.setMic(true));
    if (as === "camera" && !settled(media.camera)) await media.setCamera(true);
    if (!heard) return setBusy(false);
    if (as !== "camera") await media.setCamera(false);
    try {
      const s = await post(id, "enter", {});
      turn.current++;
      now.current.wants = as;
      setWants(as);
      take(s);
    } catch (err) {
      setError((err as Error).message);
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  /* ---- the call needs to know who is a host, and when to ask us again ---- */
  const who = React.useRef(new Map<string, { host: boolean; chat: boolean; share: boolean }>());
  React.useEffect(() => {
    who.current = new Map((ok?.people ?? []).map((p) => [p.id, { host: p.role === "host" || p.role === "cohost", chat: p.chat, share: p.share }]));
    call?.recheck();
  }, [ok?.people, call]);
  React.useEffect(() => {
    if (!call) return;
    let t: ReturnType<typeof setTimeout>;
    call.wire({
      isHost: (id) => !!who.current.get(id)?.host,
      // Someone we haven't heard about yet has only just come in, and the list is on its way.
      may: (id, what) => who.current.get(id)?.[what] ?? true,
      onNudge: () => {
        clearTimeout(t);
        t = setTimeout(() => void refresh(), 150 + Math.random() * 350);
      },
      onNoBackground: () => now.current.media.dropBackground(),
    });
    const gone = () => call.pageGone();
    const back = () => document.visibilityState === "visible" && call.resumed();
    window.addEventListener("pagehide", gone);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pagehide", gone);
      document.removeEventListener("visibilitychange", back);
    };
  }, [call, refresh]);
  React.useEffect(() => {
    if (media.backgroundFailed) call?.noBackground();
  }, [call, media.backgroundFailed]);
  /* Leaving this page any other way still lets go of the camera. */
  React.useEffect(() => () => now.current.call?.leave(), []);

  const doHost: DoHost = React.useCallback(async (r) => {
    try {
      const s = await post(id, "host", r);
      if ("access" in s && s.access === "ok") {
        turn.current++;
        take(s);
      } else void refresh();
      return s as OkSnapshot & { token?: string };
    } catch (err) {
      const text = (err as Error).message;
      const going = now.current.call;
      if (going && going.get().phase !== "over") going.notify(text, { tone: "warn", ms: 10_000 });
      else setError(text);
      void refresh();
      return null;
    }
  }, [id, refresh, take]);

  const isPractitioner = ok?.role === "host" && ok.kind === "session";
  const panel = useNotes(id, isPractitioner && ok?.phase !== "cancelled");

  /* ---- the screens ---- */
  if (!ok) {
    return (
      <Plain title={claiming ? "Opening your invitation…" : error ? "This invitation can't be used" : snap.access === "none" && snap.signedIn ? "We couldn't find that meeting" : "Sign in to join"}>
        {claiming ? null : <InsideApp onAnyway={() => setAnyway(true)} />}
        {claiming ? null : error ? (
          <p role="alert">{error}</p>
        ) : snap.access === "none" && snap.signedIn ? (
          <p>The link may be wrong, or it may belong to a different account. Check your appointments, or ask the person who sent it.</p>
        ) : (
          <>
            <p>This meeting is private, so we need to know it&apos;s you.</p>
            <a className="pill pill-teal" href={signInUrl}>Sign in</a>
            <p className="tm-fine">If you were sent a guest link, open it again from the original message.</p>
          </>
        )}
      </Plain>
    );
  }

  if (call && state && state.phase !== "over") {
    if (state.phase === "joining") {
      return (
        <Plain title="Connecting you…">
          <p role="status">{state.moving ? "Trying our other video service…" : (state.message ?? "This takes a moment.")}</p>
          {state.struggling && !state.moving && ok.engine?.canMove && <button type="button" className="pill pill-teal" onClick={() => void call.tryBackup()}>Try backup connection</button>}
          <button type="button" className="tm-btn" onClick={() => call.leave()}>Cancel</button>
        </Plain>
      );
    }
    return (
      <CallScreen
        id={id} call={call} state={state} snap={ok} offset={offset} media={media} panel={panel} sheets={sheets} doHost={doHost}
        onLeave={() => { call.leave(); void post(id, "leave", {}).catch(() => {}).then(refresh); }}
        onEnd={() => void doHost({ do: "end" }).then((s) => s && call.leave())}
      />
    );
  }

  if (call && state?.over) {
    const again = () => { now.current.call = null; now.current.wants = null; setCall(null); setWants(null); setError(null); void refresh(); };
    return (
      <After id={id} over={ok.phase === "open" || state.over === "insecure" ? state.over : "ended"} message={state.message} snap={ok} panel={panel} onBack={again} onReopen={() => void doHost({ do: "reopen" }).then((s) => s && again())} />
    );
  }

  if (ok.phase === "ended" || ok.phase === "over" || ok.phase === "cancelled") {
    if (isPractitioner && ok.phase !== "cancelled") return <After id={id} over="ended" message={null} snap={ok} panel={panel} onBack={() => void refresh()} onReopen={() => void doHost({ do: "reopen" })} />;
    return (
      <Plain title={ok.phase === "cancelled" ? (ok.moved ? "This session has moved to another video room" : "This appointment isn't going ahead") : "This meeting has ended"}>
        <p>{ok.moved ? "The link to join is on your appointments page." : ok.phase === "cancelled" ? "It was cancelled or moved. Your appointments page has the latest." : `It was on ${dayOf(ok.startsAt)} at ${timeOf(ok.startsAt)}.`}</p>
        {ok.role === "participant" && ok.kind === "session" && <a className="pill pill-teal" href="/portal/appointments">Your appointments</a>}
        {ok.role === "host" && <a className="pill pill-teal" href="/admin/appointments">Appointments</a>}
      </Plain>
    );
  }

  if (wants && ok.admission !== "admitted") {
    return (
      <Waiting
        id={id} snap={ok} media={media} offline={offline} practitioner={practitioner} error={error} busy={busy}
        onAsk={() => void join(wants)}
        onStop={() => { now.current.wants = null; setWants(null); setError(null); void post(id, "leave", {}).catch(() => {}).then(refresh); }}
      />
    );
  }

  return <Prejoin id={id} snap={ok} offset={offset} media={media} practitioner={practitioner} busy={busy} error={error ?? (offline ? "We can't reach ThriveSphere. Check your internet connection." : null)} onJoin={(as) => void join(as)} />;
}

const NOTHING = () => () => {};
const NULL = () => null;

function Plain({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="tm-plain">
      <h1>{title}</h1>
      {children}
    </main>
  );
}

/** Outside the door. Says who is coming, and nothing about who or what is inside. */
function Waiting({ id, snap, media, offline, practitioner, error, busy, onAsk, onStop }: { id: string; snap: OkSnapshot; media: Media; offline: boolean; practitioner: Practitioner; error: string | null; busy: boolean; onAsk: () => void; onStop: () => void }) {
  const refused = snap.admission === "rejected" || snap.admission === "removed";
  const [since] = React.useState(() => Date.now());
  const mins = Math.floor((useNow(0, 10_000) - since) / 60_000);
  const who = snap.role === "participant" && snap.kind === "session" ? (practitioner?.name ?? "Your practitioner") : "The host";
  return (
    <main className="tm-wait">
      <div className="tm-breathe" aria-hidden data-still={refused || undefined}><i /><i /><span><Icon name={refused ? "clock" : "check"} size={30} /></span></div>
      <h1>{refused ? "Not just yet" : "You're in the waiting room"}</h1>
      <p role="status">
        {offline ? "We've lost touch with ThriveSphere. Check your connection: we'll keep trying." : refused ? `${who} can't let you in right now. Give it a moment, then ask again.` : `${who} has been told you're here and will let you in.`}
      </p>
      {!refused && mins >= 1 && <p className="tm-fine">You&apos;ve been here {mins} minute{mins === 1 ? "" : "s"}. Thank you for waiting.</p>}
      {error && <p className="tm-error" role="alert">{error}</p>}
      {media.video && <div className="tm-wait-me"><Preview track={media.video} mirror={media.choices.mirror} /></div>}
      <div className="tm-row">
        {refused && <button type="button" className="pill pill-teal" disabled={busy} onClick={onAsk}>Ask again</button>}
        <IconButton icon={media.mic.on ? "mic" : "micOff"} label={media.mic.on ? "Turn microphone off" : "Turn microphone on"} tone={media.mic.on ? undefined : "off"} onClick={() => void media.setMic(!media.mic.on)} />
        <IconButton icon={media.camera.on ? "camera" : "cameraOff"} label={media.camera.on ? "Turn camera off" : "Turn camera on"} tone={media.camera.on ? undefined : "off"} onClick={() => void media.setCamera(!media.camera.on)} />
        <button type="button" className="tm-btn" onClick={onStop}>Stop waiting</button>
      </div>
      <p className="tm-fine">Nobody can see or hear you until you&apos;re let in. Keep this page open.</p>
      {snap.role === "participant" && snap.kind === "session" && <CheckIn id={id} />}
    </main>
  );
}
