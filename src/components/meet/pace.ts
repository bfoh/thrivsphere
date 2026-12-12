/**
 * How good a picture to send in a direct call.
 *
 * The browser already slows itself down when the network does; this chooses a
 * sensible size for what it has, so a weak line carries a small clear picture
 * rather than a large broken one, and voices always come first. It goes down
 * quickly, comes back slowly, and waits longer each time a step up fails.
 */

export type Step = { height: number; fps: number; kbps: number };

/** Best first. The last is no picture at all. */
export const STEPS: Step[] = [
  { height: 720, fps: 30, kbps: 1700 },
  { height: 540, fps: 24, kbps: 950 },
  { height: 360, fps: 20, kbps: 500 },
  { height: 240, fps: 15, kbps: 220 },
  { height: 0, fps: 0, kbps: 0 },
];
export const SMALL = 2;
const LAST = STEPS.length - 1;

/** What the browser measured since last time. Null where it doesn't say: Safari and Firefox leave some out. */
export type Reading = {
  /** What the network could carry, by the browser's own estimate. */
  availableKbps: number | null;
  /** Share of what we sent that never arrived, 0 to 1. */
  loss: number | null;
  rttMs: number | null;
  /** The device itself can't keep up. */
  busy: boolean;
};

export type Pace = {
  step: number;
  bad: number;
  good: number;
  busy: number;
  /** Readings to wait before trying a step up; doubles each time one fails. */
  patience: number;
  /** Readings since the last step up, to tell whether it held. */
  sinceUp: number;
  loss: number;
};

export const START: Pace = { step: 1, bad: 0, good: 0, busy: 0, patience: 4, sinceUp: 99, loss: 0 };
const MOST_PATIENCE = 60;

/** One reading, every two seconds or so. `best` is the best step wanted just now. */
export function nextPace(p: Pace, r: Reading, best = 0): Pace {
  const now = STEPS[p.step];
  // Smoothed, so one bad moment changes nothing.
  const loss = r.loss === null ? p.loss * 0.7 : p.loss * 0.6 + r.loss * 0.4;
  const short = r.availableKbps !== null && now.kbps > 0 && r.availableKbps < now.kbps * 0.6;
  const losing = (loss > 0.08 && (r.loss === null || r.loss > 0.05)) || (r.rttMs !== null && r.rttMs > 1200);
  const bad = short || losing ? p.bad + 1 : 0;
  const busy = r.busy ? p.busy + 1 : 0;
  const clean = !short && loss < 0.03 && !r.busy && (r.rttMs === null || r.rttMs < 600) && (r.availableKbps === null || r.availableKbps > now.kbps * 0.9);
  const good = clean ? p.good + 1 : 0;
  const next: Pace = { ...p, loss, bad, good, busy, sinceUp: p.sinceUp + 1 };

  if (p.step < best) return { ...next, step: best, good: 0 };
  // Two bad readings for the network, five for a busy device. The last step,
  // no picture, is only for a line that can't carry the smallest one.
  const floor = losing && loss > 0.15 ? LAST : LAST - 1;
  if ((bad >= 2 || busy >= 5) && p.step < floor) {
    const failedUp = p.sinceUp < 10;
    return { ...next, step: p.step + 1, bad: 0, busy: 0, good: 0, sinceUp: 99, patience: failedUp ? Math.min(MOST_PATIENCE, p.patience * 2) : p.patience, loss: loss / 2 };
  }
  if (good >= p.patience && p.step > best) return { ...next, step: p.step - 1, good: 0, sinceUp: 0 };
  // Held for a minute: forgive it.
  if (p.sinceUp === 30) return { ...next, patience: Math.max(4, Math.round(p.patience / 2)) };
  return next;
}

/** How a connection seems to the person on it. */
export function signalOf(r: { rttMs: number | null; loss: number; jitterMs: number | null }): 1 | 2 | 3 {
  if (r.loss > 0.08 || (r.rttMs ?? 0) > 600 || (r.jitterMs ?? 0) > 120) return 1;
  if (r.loss > 0.02 || (r.rttMs ?? 0) > 250 || (r.jitterMs ?? 0) > 50) return 2;
  return 3;
}
