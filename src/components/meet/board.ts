/**
 * Drawing together: on the whiteboard, or on top of a shared screen.
 *
 * The messages and the picture they build up, with no canvas and no network,
 * so what arrives from someone else's browser can be checked in one place.
 * Points are whole numbers from 0 to 10,000 across and down, whatever the size
 * of anyone's window.
 */

export const COLOURS = ["#1f3a5f", "#3d8a8a", "#d4af37", "#c0563f", "#7a5ea8", "#ffffff"] as const;
export const WIDTHS = [3, 6, 14] as const;
export const BOARD = "board";
/** The whiteboard, or the id of the screen being shared. */
export type Surface = string;
export type Stroke = { id: string; by: string; s: Surface; c: number; w: number; hi: boolean; p: number[] };

export type Op =
  | { o: "p"; id: string; s: Surface; c: number; w: number; hi?: boolean; p: number[] }
  | { o: "x"; id: string }
  | { o: "clear"; s: Surface }
  | { o: "show"; on: boolean };

const MAX_STROKES = 1500;
const MAX_POINTS = 4000;
/** LiveKit names a shared screen TR_…; a direct call gives it a uuid. */
const SURFACE = /^(board|TR_[A-Za-z0-9_]{1,60}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const ID = /^[A-Za-z0-9-]{6,40}$/;
const whole = (n: unknown, max: number) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;
const points = (p: unknown): p is number[] => Array.isArray(p) && p.length >= 2 && p.length <= 2000 && p.length % 2 === 0 && p.every((n) => whole(n, 10_000));

/** An operation from someone else's browser, or null if it isn't a proper one. */
export function readOp(v: unknown): Op | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  if (o.o === "p" && typeof o.id === "string" && ID.test(o.id) && typeof o.s === "string" && SURFACE.test(o.s) && whole(o.c, COLOURS.length - 1) && whole(o.w, WIDTHS.length - 1) && points(o.p)) {
    return { o: "p", id: o.id, s: o.s, c: o.c as number, w: o.w as number, hi: o.hi === true, p: o.p };
  }
  if (o.o === "x" && typeof o.id === "string" && ID.test(o.id)) return { o: "x", id: o.id };
  if (o.o === "clear" && typeof o.s === "string" && SURFACE.test(o.s)) return { o: "clear", s: o.s };
  if (o.o === "show" && typeof o.on === "boolean") return { o: "show", on: o.on };
  return null;
}

export type BoardState = { open: boolean; strokes: Stroke[] };
export const EMPTY_BOARD: BoardState = { open: false, strokes: [] };

/**
 * Apply one operation from `by`.
 *
 * People may rub out only their own lines; a host may rub out anyone's and
 * clear the lot. Checked by everyone who receives it, against the server's
 * list of who is a host, not against anything the sender says.
 */
export function apply(b: BoardState, op: Op, by: string, host: boolean): BoardState {
  switch (op.o) {
    case "p": {
      const i = b.strokes.findIndex((s) => s.id === op.id);
      if (i >= 0) {
        const s = b.strokes[i];
        if (s.by !== by || s.p.length >= MAX_POINTS) return b;
        const strokes = b.strokes.slice();
        strokes[i] = { ...s, p: [...s.p, ...op.p].slice(0, MAX_POINTS) };
        return { ...b, strokes };
      }
      if (b.strokes.length >= MAX_STROKES) return b;
      return { ...b, strokes: [...b.strokes, { id: op.id, by, s: op.s, c: op.c, w: op.w, hi: !!op.hi, p: op.p }] };
    }
    case "x":
      return { ...b, strokes: b.strokes.filter((s) => s.id !== op.id || !(host || s.by === by)) };
    case "clear":
      return { ...b, strokes: b.strokes.filter((s) => s.s !== op.s || !(host || s.by === by)) };
    case "show":
      return { ...b, open: op.on };
  }
}

/** Everything so far, for someone who has just come in. Only a host's copy is accepted. */
export function readState(v: unknown): BoardState | null {
  const o = v as { open?: unknown; strokes?: unknown } | null;
  if (!o || !Array.isArray(o.strokes) || o.strokes.length > MAX_STROKES) return null;
  const strokes: Stroke[] = [];
  for (const s of o.strokes as Record<string, unknown>[]) {
    const p = Array.isArray(s?.p) ? s.p.slice(0, MAX_POINTS) : null;
    if (!p || typeof s.by !== "string" || !ID.test(s.by)) continue;
    const head = readOp({ ...s, o: "p", p: p.slice(0, 2) });
    if (head?.o !== "p" || p.length % 2 || !p.every((n) => whole(n, 10_000))) continue;
    strokes.push({ id: head.id, by: s.by, s: head.s, c: head.c, w: head.w, hi: !!head.hi, p });
  }
  return { open: o.open === true, strokes };
}

/** The topmost line within reach of a point, for the rubber. */
export function strokeAt(strokes: Stroke[], s: Surface, x: number, y: number, aspect: number, reach = 160): Stroke | null {
  for (let i = strokes.length - 1; i >= 0; i--) {
    const k = strokes[i];
    if (k.s !== s) continue;
    for (let j = 0; j < k.p.length; j += 2) {
      const [x1, y1] = [k.p[j], k.p[j + 1]];
      const [x2, y2] = j + 3 < k.p.length ? [k.p[j + 2], k.p[j + 3]] : [x1, y1];
      const dx = x2 - x1, dy = (y2 - y1) / aspect;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((x - x1) * dx + ((y - y1) / aspect) * dy) / len)) : 0;
      if (Math.hypot(x - x1 - t * dx, (y - y1) / aspect - t * dy) < reach) return k;
    }
  }
  return null;
}
