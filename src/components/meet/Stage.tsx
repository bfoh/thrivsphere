"use client";

import * as React from "react";
import type { Person } from "@/lib/meet/service";
import type { Call } from "./call";
import { Drawing } from "./Drawing";
import type { BoardState } from "./board";
import type { Feed, Member, Signal as Strength } from "./engine";
import { bestGrid, contain, pinch, type View as Frame } from "./layout";
import { Icon, IconButton, initials } from "./ui";

export type View = "auto" | "grid" | "speaker";
/** One thing to show: someone's camera, or their screen. */
export type Shown = { key: string; member: Member; screen: boolean };
export const shownOf = (members: Member[]): Shown[] => members.flatMap((m) => [{ key: `${m.id}:camera`, member: m, screen: false }, ...(m.screen ? [{ key: `${m.id}:screen`, member: m, screen: true }] : [])]);

/** The size of an element, kept up to date. */
export function useSize<T extends HTMLElement>(): [React.RefCallback<T>, { width: number; height: number }] {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const observer = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback((el: T | null) => {
    observer.current?.disconnect();
    if (!el) return;
    observer.current = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height }));
    observer.current.observe(el);
  }, []);
  return [ref, size];
}

const STRENGTH = ["Connection lost", "Weak connection", "Good connection", "Strong connection"];

export function Signal({ signal }: { signal: Strength }) {
  if (signal === null) return null;
  return (
    <span className="tm-signal" data-bars={signal} role="img" aria-label={STRENGTH[signal]} title={STRENGTH[signal]}>
      <i /><i /><i />
    </span>
  );
}

function Picture({ feed, ...rest }: { feed: Feed } & React.VideoHTMLAttributes<HTMLVideoElement>) {
  const ref = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => (ref.current ? feed.attach(ref.current) : undefined), [feed]);
  return <video ref={ref} autoPlay playsInline muted disablePictureInPicture={false} {...rest} />;
}

/** One voice, or the sound of a shared screen. */
export function Sound({ feed }: { feed: Feed }) {
  const ref = React.useRef<HTMLAudioElement>(null);
  React.useEffect(() => (ref.current ? feed.attach(ref.current) : undefined), [feed]);
  return <audio ref={ref} autoPlay />;
}

/** One person, or one shared screen. */
export function Tile({ shown, person, mirror, pinned, onPin, small, children, fill }: {
  shown: Shown;
  person: Person | undefined;
  mirror: boolean;
  pinned: boolean;
  onPin?: () => void;
  small?: boolean;
  /** Cover the space, trimming the edges, as faces look best; screens never do. */
  fill?: boolean;
  children?: React.ReactNode;
}) {
  const { member, screen } = shown;
  const { me } = member;
  const feed = screen ? member.screen : member.camera;
  const [portrait, setPortrait] = React.useState(false);
  const [box, size] = useSize<HTMLDivElement>();
  const name = me ? "You" : (person?.name ?? "Joining…");
  // An upright phone picture in a wide window would lose the face if it were cropped.
  const crop = fill && portrait === size.height > size.width;
  const measure = (e: React.SyntheticEvent<HTMLVideoElement>) => setPortrait(e.currentTarget.videoHeight > e.currentTarget.videoWidth);
  const note = screen || me ? null : member.joining ? "Connecting…" : member.held ? "Picture paused to keep the sound clear" : member.signal === 0 ? "Reconnecting…" : null;
  const picture = feed && <Picture feed={feed} className={crop ? "tm-cover" : "tm-contain"} data-mirror={(me && !screen && mirror) || undefined} onLoadedMetadata={measure} onResize={measure} />;
  return (
    <div ref={box} className="tm-tile" data-speaking={(member.speaking && !screen) || undefined} data-small={small || undefined} data-screen={screen || undefined} data-video={!!feed || undefined}>
      {picture ? (screen ? <Zoom>{picture}{children}</Zoom> : <>{picture}{children}</>) : (
        <div className="tm-avatar"><span aria-hidden>{initials(person?.name ?? (me ? "You" : ""))}</span>{note && !small && <p role="status">{note}</p>}</div>
      )}
      {person?.hand && !screen && <span className="tm-hand" role="img" aria-label={`${name} raised a hand`}><Icon name="hand" size={small ? 16 : 20} /></span>}
      <div className="tm-name">
        {!screen && !member.mic && <span role="img" aria-label="Microphone off"><Icon name="micOff" size={14} /></span>}
        <span>{screen ? (me ? "Your screen" : `${name}'s screen`) : name}{person?.role === "cohost" && !screen && <small> co-host</small>}</span>
        {!screen && <Signal signal={member.signal} />}
      </div>
      {onPin && <IconButton icon="pin" label={pinned ? "Unpin" : screen ? "Pin this screen" : `Pin ${me ? "yourself" : name}`} size={16} tone={pinned ? "on" : undefined} aria-pressed={pinned} className="tm-pin" onClick={onPin} />}
    </div>
  );
}

const WHOLE: Frame = { k: 1, x: 0, y: 0 };

/** A shared screen on a phone is too small to read: pinch to look closer, drag to move about, tap twice to go in or out. */
function Zoom({ children }: { children: React.ReactNode }) {
  const [frame, setFrame] = React.useState(WHOLE);
  const box = React.useRef<HTMLDivElement>(null);
  const fingers = React.useRef(new Map<number, [number, number]>());
  const tapped = React.useRef({ at: 0, moved: false });
  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
  };
  const size = () => [box.current?.clientWidth ?? 0, box.current?.clientHeight ?? 0] as const;
  const toggle = (p: [number, number]) => setFrame((f) => (f.k > 1 ? WHOLE : pinch(f, p, p, 2.5, ...size())));
  // Drawing takes the pointer for itself, and buttons are still buttons.
  const ours = (e: React.PointerEvent) => !(e.target as Element).closest("button, [data-active]");
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    // A trackpad's pinch arrives as a wheel with Ctrl. React can't stop the page zooming too.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const p = at(e);
      setFrame((f) => pinch(f, p, p, Math.exp(-e.deltaY / 120), ...size()));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <div
      ref={box}
      className="tm-zoom"
      data-in={frame.k > 1 || undefined}
      onPointerDown={(e) => {
        if (!ours(e)) return;
        fingers.current.set(e.pointerId, at(e));
        tapped.current.moved = fingers.current.size > 1;
      }}
      onPointerMove={(e) => {
        const was = fingers.current.get(e.pointerId);
        if (!was) return;
        const now = at(e);
        const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
        if (Math.hypot(now[0] - was[0], now[1] - was[1]) > 3) tapped.current.moved = true;
        fingers.current.set(e.pointerId, now);
        if (other) {
          const mid = (p: [number, number]): [number, number] => [(p[0] + other[0]) / 2, (p[1] + other[1]) / 2];
          const far = (p: [number, number]) => Math.hypot(p[0] - other[0], p[1] - other[1]) || 1;
          setFrame((f) => pinch(f, mid(was), mid(now), far(now) / far(was), ...size()));
        } else if (frame.k > 1) setFrame((f) => pinch(f, was, now, 1, ...size()));
      }}
      onPointerUp={(e) => {
        if (!fingers.current.delete(e.pointerId) || tapped.current.moved) return;
        const now = Date.now();
        if (now - tapped.current.at < 320) toggle(at(e));
        tapped.current.at = now;
      }}
      onPointerCancel={(e) => void fingers.current.delete(e.pointerId)}
      onPointerLeave={(e) => void fingers.current.delete(e.pointerId)}
    >
      <div className="tm-zoom-in" style={frame.k > 1 ? { transform: `translate(${frame.x}px, ${frame.y}px) scale(${frame.k})` } : undefined}>{children}</div>
      <IconButton icon="full" label={frame.k > 1 ? "Show the whole screen" : "Look closer"} size={16} tone={frame.k > 1 ? "on" : undefined} aria-pressed={frame.k > 1} className="tm-closer" onClick={() => toggle([0, 0])} />
    </div>
  );
}

/** Your own picture, in a corner you choose. Drag it, or move it with the arrow keys. */
function SelfView({ children, onHide, onFlip }: { children: React.ReactNode; onHide: () => void; onFlip?: () => void }) {
  const [corner, setCorner] = React.useState<[0 | 1, 0 | 1]>([1, 1]);
  const [drag, setDrag] = React.useState<[number, number] | null>(null);
  const from = React.useRef<[number, number] | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);
  // Never further than the edges, however far the finger goes.
  const within = (dx: number, dy: number): [number, number] => {
    const el = ref.current;
    const area = el?.parentElement;
    if (!el || !area) return [dx, dy];
    const clamp = (d: number, from: number, size: number, room: number) => Math.max(6 - from, Math.min(room - 6 - from - size, d));
    return [clamp(dx, el.offsetLeft, el.offsetWidth, area.clientWidth), clamp(dy, el.offsetTop, el.offsetHeight, area.clientHeight)];
  };
  return (
    <div
      ref={ref}
      className="tm-self"
      tabIndex={0}
      role="group"
      aria-label="Your own picture. Use the arrow keys to move it to another corner."
      data-x={corner[0]}
      data-y={corner[1]}
      data-dragging={drag ? true : undefined}
      style={drag ? { transform: `translate(${drag[0]}px, ${drag[1]}px)` } : undefined}
      onKeyDown={(e) => {
        const next: Partial<Record<string, [0 | 1, 0 | 1]>> = { ArrowLeft: [0, corner[1]], ArrowRight: [1, corner[1]], ArrowUp: [corner[0], 0], ArrowDown: [corner[0], 1] };
        if (e.target === ref.current && next[e.key]) {
          e.preventDefault();
          setCorner(next[e.key]!);
        }
      }}
      onPointerDown={(e) => {
        if ((e.target as Element).closest("button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = [e.clientX, e.clientY];
      }}
      onPointerMove={(e) => from.current && setDrag(within(e.clientX - from.current[0], e.clientY - from.current[1]))}
      onPointerUp={(e) => {
        const area = ref.current?.parentElement?.getBoundingClientRect();
        if (from.current && drag && area) setCorner([e.clientX > area.left + area.width / 2 ? 1 : 0, e.clientY > area.top + area.height / 2 ? 1 : 0]);
        from.current = null;
        setDrag(null);
      }}
      onPointerCancel={() => {
        from.current = null;
        setDrag(null);
      }}
    >
      {children}
      {onFlip && <IconButton icon="flip" label="Use the other camera" size={16} className="tm-self-flip" onClick={onFlip} />}
      <IconButton icon="minimise" label="Hide my own picture" size={14} className="tm-self-hide" onClick={onHide} />
    </div>
  );
}

export function Stage({ call, shown, people, view, pinned, onPin, speaker, mirror, hideSelf, onHideSelf, onFlip, board, drawing, mayDraw, host, onDrawingDone }: {
  call: Call;
  shown: Shown[];
  people: Map<string, Person>;
  view: View;
  pinned: string | null;
  onPin: (key: string | null) => void;
  /** The last person, other than you, to have spoken. */
  speaker: string | null;
  mirror: boolean;
  hideSelf: boolean;
  onHideSelf: () => void;
  onFlip?: () => void;
  board: BoardState;
  drawing: boolean;
  mayDraw: boolean;
  host: boolean;
  onDrawingDone: () => void;
}) {
  const [area, size] = useSize<HTMLDivElement>();
  const mine = shown.find((t) => t.member.me && !t.screen);
  const myId = mine?.member.id ?? "";
  const others = shown.filter((t) => t !== mine);
  const screens = others.filter((t) => t.screen);
  const faces = others.filter((t) => !t.screen);

  const tile = (t: Shown, o: { small?: boolean; pin?: boolean; fill?: boolean; children?: React.ReactNode } = {}) => (
    <Tile key={t.key} shown={t} person={people.get(t.member.id)} mirror={mirror} pinned={pinned === t.key} onPin={o.pin === false ? undefined : () => onPin(pinned === t.key ? null : t.key)} small={o.small} fill={o.fill ?? true}>
      {o.children}
    </Tile>
  );

  const pinnedTile = shown.find((t) => t.key === pinned);
  const spoken = faces.find((t) => t.member.id === speaker) ?? faces.find((t) => people.get(t.member.id)?.role === "host") ?? faces[0];
  const main: Shown | "board" | null =
    pinnedTile ?? (board.open ? "board" : (screens[0] ?? (view === "grid" ? null : view === "speaker" || faces.length === 1 ? (spoken ?? null) : null)));

  if (others.length === 0 && !board.open) {
    return (
      <div ref={area} className="tm-stage" data-alone>
        {mine && tile(mine, { pin: false })}
      </div>
    );
  }

  if (!main) {
    const all = mine && !hideSelf ? [...others, mine] : others;
    const g = bestGrid(all.length, size.width, size.height);
    return (
      <div ref={area} className="tm-stage tm-grid" style={{ "--tile-w": `${g.width}px`, "--tile-h": `${g.height}px` } as React.CSSProperties}>
        {g.width > 0 && all.map((t) => tile(t))}
      </div>
    );
  }

  // One large, the rest in a strip. With only the two of you, no strip: the
  // other person has the whole space and you are in a corner.
  const rest = others.filter((t) => t !== main);
  const oneToOne = main !== "board" && !main.screen && rest.length === 0;
  return (
    <div ref={area} className="tm-stage tm-focus" data-strip={rest.length > 0 || undefined}>
      <div className="tm-main">
        {main === "board" ? (
          <BoardFrame call={call} board={board} drawing mayDraw={mayDraw} host={host} myId={myId} />
        ) : main.screen ? (
          tile(main, { fill: false, children: <ScreenDrawing call={call} surface={main.member.screen?.id ?? ""} board={board} active={drawing} mayDraw={mayDraw} host={host} myId={myId} onDone={onDrawingDone} /> })
        ) : (
          tile(main, { fill: true, pin: !oneToOne })
        )}
      </div>
      {rest.length > 0 && <div className="tm-strip">{rest.map((t) => tile(t, { small: true }))}</div>}
      {mine && mine !== main && !hideSelf && <SelfView onHide={onHideSelf} onFlip={onFlip}>{tile(mine, { small: true, pin: false })}</SelfView>}
    </div>
  );
}

function BoardFrame({ call, board, drawing, mayDraw, host, myId }: { call: Call; board: BoardState; drawing: boolean; mayDraw: boolean; host: boolean; myId: string }) {
  const [area, size] = useSize<HTMLDivElement>();
  const fit = contain(16, 9, size.width, size.height);
  return (
    <div ref={area} className="tm-board">
      <div className="tm-paper" style={fit}>
        <Drawing call={call} surface="board" strokes={board.strokes} {...fit} active={drawing} mayDraw={mayDraw} host={host} me={myId} onDone={mayDraw ? () => call.draw({ o: "show", on: false }) : undefined} />
      </div>
    </div>
  );
}

/** Lines drawn over a shared screen, kept exactly over the picture however it is letterboxed. */
function ScreenDrawing({ call, surface, board, active, mayDraw, host, myId, onDone }: { call: Call; surface: string; board: BoardState; active: boolean; mayDraw: boolean; host: boolean; myId: string; onDone: () => void }) {
  const [area, size] = useSize<HTMLDivElement>();
  const [video, setVideo] = React.useState({ width: 16, height: 9 });
  const here = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    // The shared window can change shape at any time.
    const read = () => {
      const el = here.current?.closest(".tm-tile")?.querySelector("video");
      if (el?.videoWidth) setVideo((v) => (v.width === el.videoWidth && v.height === el.videoHeight ? v : { width: el.videoWidth, height: el.videoHeight }));
    };
    read();
    const timer = setInterval(read, 700);
    return () => clearInterval(timer);
  }, []);
  const fit = contain(video.width, video.height, size.width, size.height);
  if (!surface) return null;
  return (
    <div ref={area} className="tm-over">
      <span ref={here} hidden />
      {fit.width > 0 && <Drawing call={call} surface={surface} strokes={board.strokes} {...fit} active={active} mayDraw={mayDraw} host={host} me={myId} onDone={onDone} />}
    </div>
  );
}
