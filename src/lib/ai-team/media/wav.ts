/**
 * Plain sound in memory: one channel of 16-bit samples, read from and written to a WAV file.
 *
 * The voice-over is put together here, in this application's own code, with no other program:
 * the pieces a voice provider sends are trimmed, placed and joined as numbers. So the take a
 * person approves is made of nothing but what the provider sent and silence.
 */
export type Sound = { samples: Int16Array; sampleRate: number };

/** The sample rate every piece of sound in a film is held at. */
export const RATE = 48_000;

const tag = (b: Buffer, at: number) => b.toString("latin1", at, at + 4);

/** A WAV file as one channel of sound. Two channels are averaged into one. Only plain 16-bit sound is read. */
export function readWav(file: Buffer): Sound {
  if (file.length < 12 || tag(file, 0) !== "RIFF" || tag(file, 8) !== "WAVE") throw new Error("That is not a WAV file.");
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let format = 0;
  let at = 12;
  while (at + 8 <= file.length) {
    const id = tag(file, at);
    const size = file.readUInt32LE(at + 4);
    const from = at + 8;
    // A file written as it was made may give a size of zero or far too many: the sound then runs to the end of the file.
    const to = id === "data" && (size === 0 || from + size > file.length) ? file.length : from + size;
    if (id === "fmt ") {
      if (size < 16 || to > file.length) throw new Error("The WAV file's header cannot be read.");
      format = file.readUInt16LE(from);
      channels = file.readUInt16LE(from + 2);
      sampleRate = file.readUInt32LE(from + 4);
      bits = file.readUInt16LE(from + 14);
      // The extended header keeps the real format in its last part.
      if (format === 0xfffe && size >= 26) format = file.readUInt16LE(from + 24);
    } else if (id === "data") {
      if (format !== 1 || bits !== 16 || (channels !== 1 && channels !== 2) || !sampleRate) throw new Error("Only plain 16-bit WAV sound with one or two channels can be read.");
      const frames = Math.floor((to - from) / (2 * channels));
      const samples = new Int16Array(frames);
      for (let i = 0; i < frames; i++) {
        const p = from + i * 2 * channels;
        samples[i] = channels === 1 ? file.readInt16LE(p) : Math.round((file.readInt16LE(p) + file.readInt16LE(p + 2)) / 2);
      }
      return { samples, sampleRate };
    }
    at = to + (size % 2); // chunks are padded to an even length
  }
  throw new Error("The WAV file holds no sound.");
}

/** Sound as a WAV file. With two channels, both carry the same sound. */
export function writeWav(sound: Sound, channels: 1 | 2 = 1): Buffer {
  const bytes = sound.samples.length * 2 * channels;
  const out = Buffer.alloc(44 + bytes);
  out.write("RIFF", 0, "latin1");
  out.writeUInt32LE(36 + bytes, 4);
  out.write("WAVE", 8, "latin1");
  out.write("fmt ", 12, "latin1");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(channels, 22);
  out.writeUInt32LE(sound.sampleRate, 24);
  out.writeUInt32LE(sound.sampleRate * 2 * channels, 28);
  out.writeUInt16LE(2 * channels, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "latin1");
  out.writeUInt32LE(bytes, 40);
  for (let i = 0; i < sound.samples.length; i++) {
    for (let c = 0; c < channels; c++) out.writeInt16LE(sound.samples[i], 44 + (i * channels + c) * 2);
  }
  return out;
}

export const secondsOf = (sound: Sound) => sound.samples.length / sound.sampleRate;

/** Quieter than this, a hundredth of a second counts as silence: 42 decibels under full level. */
const QUIET = 32768 * 10 ** (-42 / 20);

/**
 * The speech in a piece of sound, without the silence a provider leaves before and after it, so
 * that the timing of a film does not depend on how much silence a provider happens to add. A
 * little is kept each side and the ends are faded over a hundredth of a second, so nothing clicks.
 * Sound that is silent throughout comes back empty.
 */
export function trimmed(sound: Sound): Sound {
  const { samples, sampleRate } = sound;
  const step = Math.max(1, Math.round(sampleRate / 100));
  const loud = (from: number) => {
    let sum = 0;
    const to = Math.min(samples.length, from + step);
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    return to > from && Math.sqrt(sum / (to - from)) >= QUIET;
  };
  let first = -1;
  let last = -1;
  for (let at = 0; at < samples.length; at += step) {
    if (!loud(at)) continue;
    if (first < 0) first = at;
    last = at + step;
  }
  if (first < 0) return { samples: new Int16Array(0), sampleRate };
  const from = Math.max(0, first - Math.round(sampleRate * 0.04));
  const to = Math.min(samples.length, last + Math.round(sampleRate * 0.08));
  const out = samples.slice(from, to);
  const fade = Math.min(step, out.length >> 1);
  for (let i = 0; i < fade; i++) {
    out[i] = Math.round((out[i] * i) / fade);
    out[out.length - 1 - i] = Math.round((out[out.length - 1 - i] * i) / fade);
  }
  return { samples: out, sampleRate };
}

/** The loudest sample, as a share of full level. */
export function peak(samples: Int16Array): number {
  let most = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]);
    if (v > most) most = v;
  }
  return most / 32768;
}
