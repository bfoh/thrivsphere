"use client";

import * as React from "react";
import type { Call } from "./call";
import { COLOURS, WIDTHS, strokeAt, type Stroke, type Surface } from "./board";
import { Icon, IconButton } from "./ui";

type Tool = "pen" | "highlighter" | "rubber";
const COLOUR_NAMES = ["Navy", "Teal", "Gold", "Red", "Purple", "White"];

function paint(ctx: CanvasRenderingContext2D, k: Stroke, w: number, h: number) {
  const x = (n: number) => (n / 10_000) * w;
  const y = (n: number) => (n / 10_000) * h;
  ctx.strokeStyle = ctx.fillStyle = COLOURS[k.c];
  ctx.globalAlpha = k.hi ? 0.35 : 1;
  ctx.lineWidth = Math.max(1, (WIDTHS[k.w] / 1280) * w * (k.hi ? 2.5 : 1));
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  if (k.p.length === 2) {
    ctx.arc(x(k.p[0]), y(k.p[1]), ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(x(k.p[0]), y(k.p[1]));
    // Curves through the midpoints, so a fast line isn't a row of corners.
    for (let i = 2; i < k.p.length - 2; i += 2) ctx.quadraticCurveTo(x(k.p[i]), y(k.p[i + 1]), x((k.p[i] + k.p[i + 2]) / 2), y((k.p[i + 1] + k.p[i + 3]) / 2));
    ctx.lineTo(x(k.p[k.p.length - 2]), y(k.p[k.p.length - 1]));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/**
 * The drawing on one surface: the whiteboard, or laid over a shared screen.
 *
 * `width` and `height` are the size it is shown at; what is stored and sent is
 * independent of them, so everyone's lines land in the same place.
 */
export function Drawing({ call, surface, strokes, width, height, active, mayDraw, host, me, onDone }: {
  call: Call;
  surface: Surface;
  strokes: Stroke[];
  width: number;
  height: number;
  /** Showing the tools and taking the pointer. */
  active: boolean;
  mayDraw: boolean;
  host: boolean;
  me: string;
  onDone?: () => void;
}) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = React.useState<Tool>("pen");
  const [colour, setColour] = React.useState(surface === "board" ? 0 : 3);
  const [thick, setThick] = React.useState(1);
  const line = React.useRef<{ id: string; pending: number[]; last: [number, number]; timer: ReturnType<typeof setInterval> } | null>(null);
  const shown = React.useMemo(() => strokes.filter((s) => s.s === surface), [strokes, surface]);

  React.useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !width || !height) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(width * ratio);
    el.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    for (const s of shown) paint(ctx, s, width, height);
  }, [shown, width, height]);

  const at = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(10_000, Math.round(n * 10_000)));
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  const flush = () => {
    const l = line.current;
    if (!l || l.pending.length === 0) return;
    call.draw({ o: "p", id: l.id, s: surface, c: colour, w: thick, hi: tool === "highlighter" || undefined, p: l.pending.splice(0) });
  };
  const rub = (x: number, y: number) => {
    const hit = strokeAt(host ? shown : shown.filter((s) => s.by === me), surface, x, y, width / height);
    if (hit) call.draw({ o: "x", id: hit.id });
  };
  const down = (e: React.PointerEvent) => {
    if (!active || !mayDraw || e.button > 0) return;
    canvas.current!.setPointerCapture(e.pointerId);
    const p = at(e);
    if (tool === "rubber") {
      line.current = { id: "", pending: [], last: p, timer: setInterval(() => {}, 1e9) };
      return rub(...p);
    }
    // Sent ten times a second rather than for every point, which is as smooth and far lighter.
    line.current = { id: crypto.randomUUID(), pending: [...p], last: p, timer: setInterval(flush, 100) };
    flush();
  };
  const move = (e: React.PointerEvent) => {
    const l = line.current;
    if (!l) return;
    const p = at(e);
    if (tool === "rubber") return rub(...p);
    if (Math.hypot(p[0] - l.last[0], p[1] - l.last[1]) < 18) return;
    l.last = p;
    l.pending.push(...p);
  };
  const up = () => {
    if (!line.current) return;
    clearInterval(line.current.timer);
    if (tool !== "rubber") flush();
    line.current = null;
  };
  React.useEffect(() => () => {
    if (line.current) clearInterval(line.current.timer);
  }, []);

  const undo = () => {
    const mine = shown.filter((s) => s.by === me).pop();
    if (mine) call.draw({ o: "x", id: mine.id });
  };

  return (
    <div className="tm-draw" style={{ width, height }} data-active={(active && mayDraw) || undefined}>
      <canvas ref={canvas} style={{ width, height }} data-tool={tool} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="img" aria-label={surface === "board" ? "Whiteboard drawing" : "Drawing over the shared screen"} />
      {active && (
        <div className="tm-tools" role="toolbar" aria-label="Drawing tools">
          {!mayDraw ? (
            <p>The host has turned drawing off.</p>
          ) : (
            <>
              <IconButton icon="pen" label="Pen" size={19} aria-pressed={tool === "pen"} tone={tool === "pen" ? "on" : "plain"} onClick={() => setTool("pen")} />
              <IconButton icon="highlighter" label="Highlighter" size={19} aria-pressed={tool === "highlighter"} tone={tool === "highlighter" ? "on" : "plain"} onClick={() => setTool("highlighter")} />
              <IconButton icon="rubber" label={host ? "Rub out a line" : "Rub out one of your lines"} size={19} aria-pressed={tool === "rubber"} tone={tool === "rubber" ? "on" : "plain"} onClick={() => setTool("rubber")} />
              <span className="tm-tool-sep" />
              {COLOURS.map((c, i) => (
                (surface !== "board" || i < 5) && <button key={c} type="button" className="tm-colour" style={{ background: c }} aria-label={COLOUR_NAMES[i]} data-tip={COLOUR_NAMES[i]} aria-pressed={colour === i} onClick={() => setColour(i)} />
              ))}
              <span className="tm-tool-sep" />
              <button type="button" className="tm-thick" aria-label={`Line thickness: ${["thin", "medium", "thick"][thick]}`} data-tip="Line thickness" onClick={() => setThick((t) => (t + 1) % 3)}><i style={{ height: [2, 5, 10][thick] }} /></button>
              <button type="button" className="tm-text-btn" onClick={undo} disabled={!shown.some((s) => s.by === me)}>Undo</button>
              <button type="button" className="tm-text-btn" onClick={() => call.draw({ o: "clear", s: surface })} disabled={shown.length === 0}>{host ? "Clear all" : "Clear mine"}</button>
            </>
          )}
          {onDone && <button type="button" className="tm-text-btn" onClick={onDone}><Icon name="check" size={16} /> Done</button>}
        </div>
      )}
    </div>
  );
}
