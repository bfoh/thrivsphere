/**
 * Which engine carries a meeting, and when it may move to the other one.
 *
 * Pure functions, like ./rules: our server decides here, once, and writes the
 * answer down. A browser is told which engine to use and is never asked.
 */
import type { Settings } from "./rules";

export type Engine = "livekit" | "direct";

/** What each can do. The page shows only the controls its engine has. */
export const CAN: Record<Engine, { mostPeople: number; forcedMute: boolean; simulcast: boolean }> = {
  livekit: { mostPeople: 100, forcedMute: true, simulcast: true },
  // Between two browsers there is no one in the middle to silence somebody, so
  // a mute is a request their own page carries out. Removing is still final.
  direct: { mostPeople: 2, forcedMute: false, simulcast: false },
};

export type Ready = Record<Engine, boolean>;

/** Set up, and switched on by an administrator. */
export function enginesReady(s: Pick<Settings, "enabled" | "livekitEnabled" | "directEnabled">, setUp: Ready): Ready {
  return { livekit: s.enabled && s.livekitEnabled && setUp.livekit, direct: s.enabled && s.directEnabled && setUp.direct };
}

export type Health = {
  /** Share of each month's free allowance already used, 0 to 100. */
  livekitPercent: number;
  relayPercent: number;
  /** Connections that worked and didn't in the last day. */
  worked: Record<Engine, number>;
  failed: Record<Engine, number>;
};

export const HEALTHY: Health = { livekitPercent: 0, relayPercent: 0, worked: { livekit: 0, direct: 0 }, failed: { livekit: 0, direct: 0 } };

/** One person's bad Wi-Fi isn't an outage; several failures, and a good share of everyone, might be. */
export function struggling(h: Health, e: Engine): boolean {
  return h.failed[e] >= 3 && h.failed[e] / (h.failed[e] + h.worked[e]) > 0.3;
}

export type Choice = { engine: Engine; reason: "set" | "two_people" | "group" | "allowance" | "trouble" | "only_one" };

/**
 * The engine for a meeting that is about to begin, or null if none can carry it.
 *
 * `people` is everyone who might be in it. Only `automatic` weighs anything up:
 * the other two are an administrator's instruction, and are changed only when
 * the chosen engine cannot do it at all.
 */
export function chooseEngine(o: { mode: Settings["engineMode"]; ready: Ready; people: number; kind: "session" | "team"; health: Health; fallbackAt: number }): Choice | null {
  const able: Ready = { livekit: o.ready.livekit, direct: o.ready.direct && o.people <= CAN.direct.mostPeople };
  if (!able.livekit && !able.direct) return null;
  if (!able.livekit || !able.direct) {
    const engine: Engine = able.livekit ? "livekit" : "direct";
    return { engine, reason: o.mode === engine ? "set" : o.people > CAN.direct.mostPeople ? "group" : "only_one" };
  }
  if (o.mode !== "automatic") return { engine: o.mode, reason: "set" };

  // Anyone on the team can open a team call, so how many will come isn't known.
  const natural: Engine = o.kind === "session" ? "direct" : "livekit";
  const other: Engine = natural === "direct" ? "livekit" : "direct";
  const spent = (e: Engine) => (e === "livekit" ? o.health.livekitPercent : o.health.relayPercent) >= o.fallbackAt;
  if (spent(natural) && !spent(other)) return { engine: other, reason: "allowance" };
  if (struggling(o.health, natural) && !struggling(o.health, other) && !spent(other)) return { engine: other, reason: "trouble" };
  return { engine: natural, reason: natural === "direct" ? "two_people" : "group" };
}

/** Enough for a real failure and back; not enough to bounce between the two. */
export const MOST_MOVES = 3;
export const MOVE_GAP_MS = 20_000;

export type MoveProblem = "off" | "unavailable" | "too_many_people" | "too_often";

/** Whether a call going on now may move to the other engine. Null means yes. */
export function moveProblem(o: { failover: boolean; to: Engine; ready: Ready; people: number; moves: number; lastMove: Date | null; now: Date }): MoveProblem | null {
  if (!o.failover) return "off";
  if (!o.ready[o.to]) return "unavailable";
  if (o.people > CAN[o.to].mostPeople) return "too_many_people";
  if (o.moves >= MOST_MOVES || (o.lastMove && o.now.getTime() - o.lastMove.getTime() < MOVE_GAP_MS)) return "too_often";
  return null;
}

export const otherEngine = (e: Engine): Engine => (e === "livekit" ? "direct" : "livekit");
