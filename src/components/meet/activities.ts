/**
 * Things a practitioner can do with someone in a session: breathe together, sit
 * with a quiet timer, notice what's around them, read a few words, or answer a
 * quick question.
 *
 * What is sent, checked and worked out, with no screen and no network. Only a
 * host can start or stop one for everyone; anyone can leave it for themselves.
 * Nothing here is saved, scored or sent to our server.
 */

export const BREATHS = {
  slow: { label: "Slow breathing", hint: "In for 4, out for 6", steps: [["Breathe in", 4], ["Breathe out", 6]] },
  box: { label: "Box breathing", hint: "In, hold, out, hold, 4 each", steps: [["Breathe in", 4], ["Hold", 4], ["Breathe out", 4], ["Hold", 4]] },
} as const satisfies Record<string, { label: string; hint: string; steps: readonly (readonly [string, number])[] }>;
export type Breath = keyof typeof BREATHS;

/** Look outwards, one sense at a time. Thirty seconds each. */
export const SENSES = ["Notice five things you can see", "Notice four things you can feel", "Notice three things you can hear", "Notice two things you can smell", "Notice one thing you can taste"] as const;
export const SENSE_SECONDS = 30;
export const PROMPT_LIMIT = 300;

export type Activity =
  | { k: "breathe"; breath: Breath; minutes: number }
  | { k: "quiet"; minutes: number }
  | { k: "senses" }
  | { k: "words"; text: string }
  | { k: "poll"; question: string; options: string[] };

export type TogetherMessage = { do: "start"; id: string; age: number; what: Activity } | { do: "stop" } | { do: "vote"; id: string; choice: number };
/** `began` is by this device's own clock, so nobody's wrong clock matters. */
export type Together = { id: string; by: string; began: number; what: Activity; votes: Record<string, number> } | null;

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const minutes = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 20 ? v : null);

function readActivity(v: unknown): Activity | null {
  const a = v as Record<string, unknown> | null;
  if (!a || typeof a !== "object") return null;
  const m = minutes(a.minutes);
  if (a.k === "breathe") return (a.breath === "slow" || a.breath === "box") && m ? { k: "breathe", breath: a.breath, minutes: m } : null;
  if (a.k === "quiet") return m ? { k: "quiet", minutes: m } : null;
  if (a.k === "senses") return { k: "senses" };
  if (a.k === "words") {
    const t = text(a.text, PROMPT_LIMIT);
    return t ? { k: "words", text: t } : null;
  }
  if (a.k === "poll") {
    const question = text(a.question, PROMPT_LIMIT);
    const options = Array.isArray(a.options) ? a.options.map((o) => text(o, 80)).filter((o): o is string => !!o) : [];
    return question && options.length >= 2 && options.length <= 6 ? { k: "poll", question, options } : null;
  }
  return null;
}

/** A message from someone else's browser, or null if it isn't a proper one. */
export function readTogether(v: unknown): TogetherMessage | null {
  const m = v as Record<string, unknown> | null;
  if (!m || typeof m !== "object") return null;
  if (m.do === "stop") return { do: "stop" };
  const id = typeof m.id === "string" && /^[0-9a-f-]{36}$/.test(m.id) ? m.id : null;
  if (!id) return null;
  if (m.do === "vote") return typeof m.choice === "number" && Number.isInteger(m.choice) && m.choice >= 0 && m.choice < 6 ? { do: "vote", id, choice: m.choice } : null;
  if (m.do !== "start") return null;
  const what = readActivity(m.what);
  return what && typeof m.age === "number" && m.age >= 0 && m.age <= 3_600_000 ? { do: "start", id, age: m.age, what } : null;
}

export function applyTogether(t: Together, m: TogetherMessage, by: string, host: boolean, now: number): Together {
  if (m.do === "vote") {
    if (!t || t.id !== m.id || t.what.k !== "poll" || m.choice >= t.what.options.length) return t;
    return { ...t, votes: { ...t.votes, [by]: m.choice } };
  }
  if (!host) return t;
  if (m.do === "stop") return null;
  return { id: m.id, by, began: now - m.age, what: m.what, votes: t?.id === m.id ? t.votes : {} };
}

/** Where a breathing exercise has got to: what to do, how full, and how long is left of it. */
export function breathAt(breath: Breath, elapsed: number): { say: string; left: number; full: number } {
  const steps: readonly (readonly [string, number])[] = BREATHS[breath].steps;
  const round = steps.reduce((n, [, s]) => n + s, 0);
  let at = Math.max(0, elapsed / 1000) % round;
  let full = 0;
  for (const [say, secs] of steps) {
    const to = say === "Breathe in" ? 1 : say === "Breathe out" ? 0 : full;
    if (at < secs) {
      const k = at / secs;
      // Starts and ends softly, as breath does.
      return { say, left: Math.ceil(secs - at), full: full + (to - full) * (0.5 - Math.cos(Math.PI * k) / 2) };
    }
    at -= secs;
    full = to;
  }
  return { say: steps[0][0], left: steps[0][1], full: 0 };
}

export const lasts = (a: Activity): number | null => (a.k === "breathe" || a.k === "quiet" ? a.minutes * 60_000 : a.k === "senses" ? SENSES.length * SENSE_SECONDS * 1000 : null);

/** So many in so long. A stuck key or a broken browser shouldn't flood everyone. */
export class Pacer {
  private readonly times = new Map<string, number[]>();
  constructor(
    private readonly most: number,
    private readonly within: number
  ) {}
  allow(who: string, now = Date.now()): boolean {
    const recent = (this.times.get(who) ?? []).filter((t) => now - t < this.within);
    const ok = recent.length < this.most;
    if (ok) recent.push(now);
    this.times.set(who, recent);
    return ok;
  }
}
