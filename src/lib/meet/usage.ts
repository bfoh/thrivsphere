/**
 * How much of the LiveKit plan's monthly allowance is used.
 *
 * LiveKit only reports usage through its API on the Scale plan, so these are
 * our own estimates: minutes from its signed "joined" and "left" messages, and
 * data from what each browser says it received. The page says so, and links to
 * LiveKit's own figures.
 */
import type { Settings } from "./rules";

/** LiveKit charges at least this long for each connection. */
const MIN_SECONDS = 10;
/** Used when a browser never reported: one 720p call uses roughly this each minute. */
export const ASSUMED_MB_PER_MINUTE = 12;
/** More than a call can use. Browsers report their own figure, so it isn't taken on trust. */
const MOST_MB_PER_MINUTE = 60;
/** Nobody stays connected this long; a missing "left" message must not count for ever. */
const MAX_HOURS = 6;

export type Stretch = { meetingId: string; joinedAt: Date; leftAt: Date | null; receivedMb: number | null };

/** The calendar month LiveKit counts, in UTC: allowances reset on the 1st. */
export function usageMonth(now: Date): { key: string; from: Date; to: Date; dayOfMonth: number; days: number } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const from = new Date(Date.UTC(y, m, 1));
  const to = new Date(Date.UTC(y, m + 1, 1));
  return { key: from.toISOString().slice(0, 7), from, to, dayOfMonth: now.getUTCDate(), days: Math.round((to.getTime() - from.getTime()) / 86_400_000) };
}

export function stretchMinutes(s: Stretch, now: Date): number {
  const cap = s.joinedAt.getTime() + MAX_HOURS * 3_600_000;
  const end = Math.min(s.leftAt?.getTime() ?? now.getTime(), cap);
  return Math.max(MIN_SECONDS, (end - s.joinedAt.getTime()) / 1000) / 60;
}

export type Usage = {
  minutes: number;
  gb: number;
  /** Share of the GB figure measured by browsers rather than assumed. */
  measuredShare: number;
  meetings: number;
  averageMinutes: number;
  peak: number;
  /** The higher of minutes and data, against the allowance. */
  percent: number;
  minutesLeft: number;
  gbLeft: number;
  /** This month at the present pace. */
  projectedMinutes: number;
  projectedGb: number;
};

export function summarise(rows: Stretch[], s: Pick<Settings, "includedMinutes" | "includedGb">, now: Date): Usage {
  let minutes = 0;
  let mb = 0;
  let measuredMb = 0;
  const spans = new Map<string, { from: number; to: number }>();
  const edges: [number, number][] = [];
  for (const r of rows) {
    const mins = stretchMinutes(r, now);
    minutes += mins;
    const measured = r.receivedMb === null ? null : Math.min(r.receivedMb, mins * MOST_MB_PER_MINUTE);
    mb += measured ?? mins * ASSUMED_MB_PER_MINUTE;
    measuredMb += measured ?? 0;
    const from = r.joinedAt.getTime();
    const to = from + mins * 60_000;
    edges.push([from, 1], [to, -1]);
    const span = spans.get(r.meetingId);
    spans.set(r.meetingId, { from: Math.min(span?.from ?? from, from), to: Math.max(span?.to ?? to, to) });
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let live = 0;
  let peak = 0;
  for (const [, d] of edges) peak = Math.max(peak, (live += d));

  const gb = mb / 1000;
  const month = usageMonth(now);
  const pace = month.days / Math.max(1, (now.getTime() - month.from.getTime()) / 86_400_000);
  const share = (used: number, of: number) => (of > 0 ? (used / of) * 100 : 0);
  const total = [...spans.values()].reduce((n, x) => n + (x.to - x.from) / 60_000, 0);
  return {
    minutes,
    gb,
    measuredShare: mb > 0 ? measuredMb / mb : 0,
    meetings: spans.size,
    averageMinutes: spans.size ? total / spans.size : 0,
    peak,
    percent: Math.max(share(minutes, s.includedMinutes), share(gb, s.includedGb)),
    minutesLeft: Math.max(0, s.includedMinutes - minutes),
    gbLeft: Math.max(0, s.includedGb - gb),
    projectedMinutes: minutes * pace,
    projectedGb: gb * pace,
  };
}

/** LiveKit's Ship plan, checked 12 December 2026. Used only to estimate; nothing here buys it. */
export const NEXT_PLAN = { name: "Ship", monthly: 50, minutes: 150_000, gb: 250, perMinute: 0.0005, perGb: 0.12 };

/** What a month of this much use would cost in US dollars on the plan after the free one. */
export function nextPlanCost(minutes: number, gb: number): number {
  return NEXT_PLAN.monthly + Math.max(0, minutes - NEXT_PLAN.minutes) * NEXT_PLAN.perMinute + Math.max(0, gb - NEXT_PLAN.gb) * NEXT_PLAN.perGb;
}

/** Warnings reached but not yet sent. Only the highest is emailed; all are marked. */
export function dueWarnings(percent: number, warnAt: number[], sent: number[]): number[] {
  return [...new Set(warnAt)].filter((w) => percent >= w && !sent.includes(w)).sort((a, b) => a - b);
}

/** Cloudflare's price for relayed data past the free allowance, checked 12 December 2026. Used only to estimate. */
export const RELAY_PER_GB = 0.05;

export type DirectUse = {
  meetings: number;
  /** Per person, like LiveKit's, so the two can be compared. Nobody charges for these. */
  minutes: number;
  direct: number;
  relayed: number;
  /** What the relay sent out, which is the part Cloudflare counts. Our estimate. */
  relayGb: number;
  directGb: number;
  percent: number;
  projectedRelayGb: number;
};

/** What direct calls used. Cloudflare counts only what its relay sends, which is what each relayed browser received. */
export function directUse(rows: (Stretch & { route?: string | null })[], s: Pick<Settings, "relayIncludedGb">, now: Date): DirectUse {
  let [minutes, relayMb, directMb, direct, relayed] = [0, 0, 0, 0, 0];
  for (const r of rows) {
    const mins = stretchMinutes(r, now);
    minutes += mins;
    const mb = r.receivedMb === null ? mins * ASSUMED_MB_PER_MINUTE : Math.min(r.receivedMb, mins * MOST_MB_PER_MINUTE);
    if (r.route === "direct") {
      direct++;
      directMb += mb;
    } else {
      // Not knowing counts as relayed: better to expect too much than too little.
      if (r.route === "relay") relayed++;
      relayMb += mb;
    }
  }
  const month = usageMonth(now);
  const pace = month.days / Math.max(1, (now.getTime() - month.from.getTime()) / 86_400_000);
  const relayGb = relayMb / 1000;
  return { meetings: new Set(rows.map((r) => r.meetingId)).size, minutes, direct, relayed, relayGb, directGb: directMb / 1000, percent: s.relayIncludedGb > 0 ? (relayGb / s.relayIncludedGb) * 100 : 0, projectedRelayGb: relayGb * pace };
}
