/** What the phone counts for one sound or picture coming in. */
export type Arrived = { kind: "audio" | "video"; packets: number; frames: number; samples: number; concealed: number };

/** Ordinary speech is 50 a second. A quiet microphone sends 2 or 3, which must not look like a fault. */
const SPEECH = 40;

/**
 * Whether something is arriving that this phone can't open, over the seconds
 * between two counts. LiveKit's phone library doesn't say, so it is worked out:
 * a picture that keeps arriving and never becomes one, or speech that is all
 * filled-in silence.
 */
export function unopened(before: Arrived, now: Arrived, seconds: number): boolean {
  const packets = now.packets - before.packets;
  if (now.kind === "video") return now.frames === 0 && before.packets > 0 && packets >= 50;
  const samples = now.samples - before.samples;
  return packets >= SPEECH * seconds && samples > 0 && (now.concealed - before.concealed) / samples > 0.95;
}

export function arrived(report: Iterable<Record<string, unknown>>): Arrived | null {
  for (const r of report) {
    if (r.type !== "inbound-rtp" || (r.kind !== "audio" && r.kind !== "video")) continue;
    const n = (k: string) => (typeof r[k] === "number" ? r[k] : 0);
    return { kind: r.kind, packets: n("packetsReceived"), frames: Math.max(n("framesReceived"), n("framesDecoded")), samples: n("totalSamplesReceived"), concealed: n("concealedSamples") };
  }
  return null;
}
