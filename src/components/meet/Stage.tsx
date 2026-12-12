"use client";

import * as React from "react";
import { ConnectionQuality, Track, type Participant } from "livekit-client";
import { VideoTrack, isTrackReference, useConnectionQualityIndicator, useIsMuted, useIsSpeaking, useParticipantAttributes, type TrackReferenceOrPlaceholder } from "@livekit/components-react";
import type { Person } from "@/lib/meet/service";
import type { Call } from "./call";
import { Drawing } from "./Drawing";
import type { BoardState } from "./board";
import { bestGrid, contain } from "./layout";
import { Icon, IconButton, initials } from "./ui";

export type View = "auto" | "grid" | "speaker";
export const tileKey = (t: TrackReferenceOrPlaceholder) => `${t.participant.identity}:${t.source}`;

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

const QUALITY: Partial<Record<ConnectionQuality, string>> = {
  [ConnectionQuality.Excellent]: "Strong connection",
  [ConnectionQuality.Good]: "Good connection",
  [ConnectionQuality.Poor]: "Weak connection",
  [ConnectionQuality.Lost]: "Connection lost",
};

export function Signal({ participant }: { participant: Participant }) {
  const { quality } = useConnectionQualityIndicator({ participant });
  const label = QUALITY[quality];
  if (!label) return null;
  const bars = quality === ConnectionQuality.Excellent ? 3 : quality === ConnectionQuality.Good ? 2 : quality === ConnectionQuality.Poor ? 1 : 0;
  return (
    <span className="tm-signal" data-bars={bars} role="img" aria-label={label} title={label}>
      <i /><i /><i />
    </span>
  );
}

/** One person, or one shared screen. */
export function Tile({ track, person, me, mirror, pinned, onPin, small, children, fill }: {
  track: TrackReferenceOrPlaceholder;
  person: Person | undefined;
  me: boolean;
  mirror: boolean;
  pinned: boolean;
  onPin?: () => void;
  small?: boolean;
  /** Cover the space, trimming the edges, as faces look best; screens never do. */
  fill?: boolean;
  children?: React.ReactNode;
}) {
  const { participant, source } = track;
  const screen = source === Track.Source.ScreenShare;
  const speaking = useIsSpeaking(participant);
  const micMuted = useIsMuted({ participant, source: Track.Source.Microphone });
  const camMuted = useIsMuted(track);
  const { attributes } = useParticipantAttributes({ participant });
  const [portrait, setPortrait] = React.useState(false);
  const [box, size] = useSize<HTMLDivElement>();
  const name = me ? "You" : (person?.name ?? "Joining…");
  const showing = isTrackReference(track) && !camMuted && (me || track.publication.isEnabled !== false);
  // An upright phone picture in a wide window would lose the face if it were cropped.
  const crop = fill && portrait === size.height > size.width;
  const measure = (e: React.SyntheticEvent<HTMLVideoElement>) => setPortrait(e.currentTarget.videoHeight > e.currentTarget.videoWidth);
  return (
    <div ref={box} className="tm-tile" data-speaking={(speaking && !screen) || undefined} data-small={small || undefined} data-screen={screen || undefined} data-video={showing || undefined}>
      {showing ? (
        <VideoTrack trackRef={track} className={crop ? "tm-cover" : "tm-contain"} data-mirror={(me && !screen && mirror) || undefined} onLoadedMetadata={measure} onResize={measure} />
      ) : (
        <div className="tm-avatar" aria-hidden><span>{initials(me ? (person?.name ?? "You") : (person?.name ?? ""))}</span></div>
      )}
      {children}
      {attributes?.hand === "1" && !screen && <span className="tm-hand" role="img" aria-label={`${name} raised a hand`}><Icon name="hand" size={small ? 16 : 20} /></span>}
      <div className="tm-name">
        {!screen && micMuted && <span role="img" aria-label="Microphone off"><Icon name="micOff" size={14} /></span>}
        <span>{screen ? (me ? "Your screen" : `${name}'s screen`) : name}{person?.role === "cohost" && !screen && <small> co-host</small>}</span>
        {!screen && <Signal participant={participant} />}
      </div>
      {onPin && <IconButton icon="pin" label={pinned ? "Unpin" : screen ? "Pin this screen" : `Pin ${name === "You" ? "yourself" : name}`} size={16} tone={pinned ? "on" : undefined} aria-pressed={pinned} className="tm-pin" onClick={onPin} />}
    </div>
  );
}

/** Your own picture, in a corner you choose. Drag it, or move it with the arrow keys. */
function SelfView({ children, onHide }: { children: React.ReactNode; onHide: () => void }) {
  const [corner, setCorner] = React.useState<[0 | 1, 0 | 1]>([1, 1]);
  const [drag, setDrag] = React.useState<[number, number] | null>(null);
  const from = React.useRef<[number, number] | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);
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
      onPointerMove={(e) => from.current && setDrag([e.clientX - from.current[0], e.clientY - from.current[1]])}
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
      <IconButton icon="minimise" label="Hide my own picture" size={14} className="tm-self-hide" onClick={onHide} />
    </div>
  );
}

export function Stage({ call, tracks, people, myId, view, pinned, onPin, speaker, mirror, hideSelf, onHideSelf, board, drawing, mayDraw, host, onDrawingDone }: {
  call: Call;
  tracks: TrackReferenceOrPlaceholder[];
  people: Map<string, Person>;
  myId: string;
  view: View;
  pinned: string | null;
  onPin: (key: string | null) => void;
  /** The last person, other than you, to have spoken. */
  speaker: string | null;
  mirror: boolean;
  hideSelf: boolean;
  onHideSelf: () => void;
  board: BoardState;
  drawing: boolean;
  mayDraw: boolean;
  host: boolean;
  onDrawingDone: () => void;
}) {
  const [area, size] = useSize<HTMLDivElement>();
  const mine = tracks.find((t) => t.participant.identity === myId && t.source === Track.Source.Camera);
  const others = tracks.filter((t) => t !== mine);
  const screens = others.filter((t) => t.source === Track.Source.ScreenShare);
  const faces = others.filter((t) => t.source === Track.Source.Camera);

  const tile = (t: TrackReferenceOrPlaceholder, o: { small?: boolean; pin?: boolean; fill?: boolean; children?: React.ReactNode } = {}) => {
    const key = tileKey(t);
    return (
      <Tile key={key} track={t} person={people.get(t.participant.identity)} me={t.participant.identity === myId} mirror={mirror} pinned={pinned === key} onPin={o.pin === false ? undefined : () => onPin(pinned === key ? null : key)} small={o.small} fill={o.fill ?? true}>
        {o.children}
      </Tile>
    );
  };

  const pinnedTrack = tracks.find((t) => tileKey(t) === pinned);
  const spoken = faces.find((t) => t.participant.identity === speaker) ?? faces.find((t) => people.get(t.participant.identity)?.role === "host") ?? faces[0];
  const main: TrackReferenceOrPlaceholder | "board" | null =
    pinnedTrack ?? (board.open ? "board" : (screens[0] ?? (view === "grid" ? null : view === "speaker" || faces.length === 1 ? (spoken ?? null) : null)));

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
  const oneToOne = main !== "board" && main.source === Track.Source.Camera && rest.length === 0;
  return (
    <div ref={area} className="tm-stage tm-focus" data-strip={rest.length > 0 || undefined}>
      <div className="tm-main">
        {main === "board" ? (
          <BoardFrame call={call} board={board} drawing mayDraw={mayDraw} host={host} myId={myId} />
        ) : main.source === Track.Source.ScreenShare ? (
          tile(main, { fill: false, children: <ScreenDrawing call={call} track={main} board={board} active={drawing} mayDraw={mayDraw} host={host} myId={myId} onDone={onDrawingDone} /> })
        ) : (
          tile(main, { fill: true, pin: !oneToOne })
        )}
      </div>
      {rest.length > 0 && <div className="tm-strip">{rest.map((t) => tile(t, { small: true }))}</div>}
      {mine && mine !== main && !hideSelf && <SelfView onHide={onHideSelf}>{tile(mine, { small: true, pin: false })}</SelfView>}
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
function ScreenDrawing({ call, track, board, active, mayDraw, host, myId, onDone }: { call: Call; track: TrackReferenceOrPlaceholder; board: BoardState; active: boolean; mayDraw: boolean; host: boolean; myId: string; onDone: () => void }) {
  const [area, size] = useSize<HTMLDivElement>();
  const [video, setVideo] = React.useState({ width: 16, height: 9 });
  const surface = track.publication?.trackSid ?? "";
  React.useEffect(() => {
    // The shared window can change shape at any time.
    const read = () => {
      const t = track.publication?.track as { attachedElements?: HTMLMediaElement[]; mediaStreamTrack?: MediaStreamTrack } | undefined;
      const el = t?.attachedElements?.find((e): e is HTMLVideoElement => e instanceof HTMLVideoElement && e.videoWidth > 0);
      if (el) setVideo((v) => (v.width === el.videoWidth && v.height === el.videoHeight ? v : { width: el.videoWidth, height: el.videoHeight }));
    };
    read();
    const timer = setInterval(read, 700);
    return () => clearInterval(timer);
  }, [track]);
  const fit = contain(video.width, video.height, size.width, size.height);
  if (!surface) return null;
  return (
    <div ref={area} className="tm-over">
      {fit.width > 0 && <Drawing call={call} surface={surface} strokes={board.strokes} {...fit} active={active} mayDraw={mayDraw} host={host} me={myId} onDone={onDone} />}
    </div>
  );
}
