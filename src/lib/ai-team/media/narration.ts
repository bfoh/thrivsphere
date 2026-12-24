import { createHash } from "node:crypto";
import { ENV, VOICE } from "../config";
import { SCRIPT, type MediaScript } from "./script";
import { RATE, peak, readWav, trimmed, writeWav, type Sound } from "./wav";

/**
 * The voice-over of a film, made by this application and never by an AI employee: the provider's
 * key is a server secret, and the motion designer's computer can reach nothing.
 *
 * The voice is made one scene at a time and the pieces are joined with a set pause between them,
 * so the moment each scene is spoken is known exactly, whatever the provider. A take is made once
 * and kept: no provider promises the same sound twice, so the take a person heard is the take
 * that is used.
 *
 * Only words a person is about to approve for the public are sent to the provider. The script
 * checks have already refused personal details.
 */
export type Voice = {
  /** Who makes the sound: `google`, or `scripted` in tests. */
  readonly source: string;
  /** The voice, by the provider's own name for it. */
  readonly name: string;
  /** One piece of speech, as one channel of sound at 48,000 samples a second. */
  speak(text: string): Promise<Sound>;
};

/** A few words of the voice-over, as shown in a caption, and when they are spoken. */
export type Phrase = { text: string; start: number; end: number };

export type SceneTiming = {
  id: string;
  /** When the scene is on screen: from the middle of the pause before its line to the middle of the pause after. */
  from: number;
  to: number;
  /** When its line is spoken. */
  start: number;
  end: number;
  say: string;
  show: string[];
  phrases: Phrase[];
};

/** When everything in a film is said, in seconds. The motion designer builds the film to this. `seconds` is a whole number of frames. */
export type Timings = { source: string; voice: string; seconds: number; fps: number; scenes: SceneTiming[] };

export type Narration = {
  /** The whole voice-over as a WAV file: two channels, 48,000 samples a second. */
  wav: Buffer;
  sha256: string;
  timings: Timings;
  /** Characters sent to the provider, which is what it charges by. */
  characters: number;
};

/** A voice-over that could not be made. The words are fit to show a person. */
export class NarrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NarrationError";
  }
}

export const FPS = 30;
/** A caption line is at most this many characters, so that two lines fit the safe area in the brand's type. */
const CAPTION = 44;
/** A phrase shorter than this is joined to its neighbour where the two still fit one line. */
const STUB = 14;

const count = (text: string) => [...text].length;
const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** What the voice says in one scene, as caption phrases: split at punctuation, each short enough for one line, with no stub left alone. */
export function captionPhrases(text: string): string[] {
  const split = (p: string): string[] => {
    if (count(p) <= CAPTION) return [p];
    const words = p.split(" ");
    if (words.length < 2) return [p];
    let best = 1;
    let bestGap = Infinity;
    for (let i = 1; i < words.length; i++) {
      const gap = Math.abs(count(words.slice(0, i).join(" ")) - count(p) / 2);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    }
    return [...split(words.slice(0, best).join(" ")), ...split(words.slice(best).join(" "))];
  };
  const parts = (text.match(/[^.,;:?!]+[.,;:?!]*\s*/g) ?? [text]).map((p) => p.trim()).filter(Boolean).flatMap(split);
  const merged: string[] = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (last !== undefined && (count(p) < STUB || count(last) < STUB) && count(last) + 1 + count(p) <= CAPTION) merged[merged.length - 1] = `${last} ${p}`;
    else merged.push(p);
  }
  return merged;
}

/** The loudest moment of a finished voice-over: three decibels under full level, leaving room for the mix. */
const LEVEL = 10 ** (-3 / 20);
/** A take is never made more than four times louder: beyond that the provider sent something that is not speech. */
const MOST_GAIN = 4;

/**
 * Makes the voice-over for a script. Each scene's line is one request to the voice, all sent at
 * once; a failure in any of them fails the whole take, and nothing is kept.
 */
export async function narrate(script: MediaScript, voice: Voice): Promise<Narration> {
  const clips = await Promise.all(
    script.scenes.map(async (scene) => {
      const sound = await voice.speak(scene.say);
      if (sound.sampleRate !== RATE) throw new NarrationError(`The voice came back at ${sound.sampleRate} samples a second, not ${RATE}.`);
      const clip = trimmed(sound);
      if (!clip.samples.length) throw new NarrationError(`The voice came back silent for scene ${scene.id.slice(1)}.`);
      return clip.samples;
    })
  );

  // Each line starts where the last one ended, plus the pause.
  let at: number = SCRIPT.leadIn;
  const spoken = clips.map((samples) => {
    const start = at;
    const end = start + samples.length / RATE;
    at = end + SCRIPT.gap;
    return { start, end };
  });
  // The film ends on a whole frame.
  const seconds = Math.ceil((spoken[spoken.length - 1].end + SCRIPT.tail) * FPS) / FPS;

  const whole = new Int16Array(Math.round(seconds * RATE));
  clips.forEach((samples, i) => whole.set(samples, Math.round(spoken[i].start * RATE)));
  const loudest = peak(whole);
  const gain = Math.min(MOST_GAIN, LEVEL / loudest);
  for (let i = 0; i < whole.length; i++) whole[i] = Math.max(-32768, Math.min(32767, Math.round(whole[i] * gain)));

  const scenes: SceneTiming[] = script.scenes.map((scene, i) => {
    const { start, end } = spoken[i];
    const texts = captionPhrases(scene.say);
    // A phrase lasts for its share of the line, by its letters and figures, with a little for the breath between phrases.
    const weights = texts.map((t) => t.replace(/[^\p{L}\p{N}]/gu, "").length + 2);
    const sum = weights.reduce((a, b) => a + b, 0);
    let t = start;
    const phrases = texts.map((text, j) => {
      const from = t;
      t += ((end - start) * weights[j]) / sum;
      return { text, start: round(from), end: round(t) };
    });
    return {
      id: scene.id,
      from: round(i === 0 ? 0 : (spoken[i - 1].end + start) / 2),
      to: i === script.scenes.length - 1 ? seconds : round((end + spoken[i + 1].start) / 2),
      start: round(start),
      end: round(end),
      say: scene.say,
      show: scene.show,
      phrases,
    };
  });

  const wav = writeWav({ samples: whole, sampleRate: RATE }, 2);
  return {
    wav,
    sha256: createHash("sha256").update(wav).digest("hex"),
    timings: { source: voice.source, voice: voice.name, seconds, fps: FPS, scenes },
    characters: script.scenes.reduce((n, s) => n + count(s.say), 0),
  };
}

/**
 * The provider's voice. One request for each piece of speech, with the key in a header and never
 * in an address. Nothing the provider says back is shown to anyone but as a short reason.
 */
export function googleVoice(opts: { apiKey: string; name?: string; fetch?: typeof fetch }): Voice {
  const name = opts.name?.trim() || VOICE.name;
  const call = opts.fetch ?? fetch;
  // The language is the first two parts of the voice's name: en-GB-Chirp3-HD-Aoede speaks en-GB.
  const languageCode = name.split("-").slice(0, 2).join("-");
  return {
    source: VOICE.source,
    name,
    async speak(text) {
      let res: Response;
      try {
        res = await call(VOICE.address, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": opts.apiKey },
          body: JSON.stringify({ input: { text }, voice: { languageCode, name }, audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: RATE } }),
          signal: AbortSignal.timeout(VOICE.timeoutMs),
        });
      } catch {
        throw new NarrationError("The voice provider could not be reached.");
      }
      const body = (await res.json().catch(() => null)) as { audioContent?: unknown; error?: { message?: unknown } } | null;
      if (!res.ok) {
        const why = typeof body?.error?.message === "string" ? `: ${body.error.message.slice(0, 200)}` : "";
        throw new NarrationError(`The voice provider answered ${res.status}${why}`);
      }
      if (typeof body?.audioContent !== "string" || !body.audioContent) throw new NarrationError("The voice provider sent no sound.");
      try {
        return readWav(Buffer.from(body.audioContent, "base64"));
      } catch {
        throw new NarrationError("The voice provider sent sound that could not be read.");
      }
    },
  };
}

/** The voice the server is set up with, or null when no key is in place: then no voice-over can be made, and the screens say so. */
export function voiceFromEnv(env: Record<string, string | undefined> = process.env): Voice | null {
  const apiKey = env[ENV.voiceKey]?.trim();
  return apiKey ? googleVoice({ apiKey, name: env[ENV.voiceName] }) : null;
}
