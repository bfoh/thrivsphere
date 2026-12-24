/**
 * What a finished video file is, read from the file's own header by this application.
 *
 * The file comes from a computer that ran code a model wrote, so nothing it says about itself is
 * taken on trust and nothing here trusts the file either: every length is checked against the
 * part that holds it, and a file that does not add up is refused, never guessed at. Only the
 * header is read. The pictures and the sound are not decoded here.
 */

export class Mp4Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Mp4Error";
  }
}

export type VideoTrack = {
  /** The four letters the file gives for how the picture is stored: `avc1` is H.264. */
  codec: string;
  /** H.264's profile number, when the file says: 100 is High. */
  profile: number | null;
  width: number;
  height: number;
  frames: number;
  /** Frames a second, from the frames and how long they last. */
  fps: number;
  /** The colour standard the file is marked with: 1 is BT.709. Null when it is not marked. */
  colour: number | null;
};

export type AudioTrack = { codec: string; sampleRate: number; channels: number };

export type VideoFacts = {
  /** How long the file says it runs. */
  seconds: number;
  /** The index is at the front of the file, so it plays before it has all arrived. */
  indexFirst: boolean;
  video: VideoTrack[];
  audio: AudioTrack[];
};

type Box = { type: string; from: number; to: number };

const bad = (): never => {
  throw new Mp4Error("The file is not a video this system can read.");
};

/** The parts inside a stretch of the file, in order. A part whose length does not fit is refused. */
function boxes(file: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at < to) {
    if (at + 8 > to) bad();
    let size = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) bad();
      const big = file.readBigUInt64BE(at + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) bad();
      size = Number(big);
      header = 16;
    } else if (size === 0) {
      size = to - at; // it runs to the end of what holds it
    }
    if (size < header || at + size > to) bad();
    out.push({ type, from: at + header, to: at + size });
    at += size;
    if (out.length > 10_000) bad();
  }
  return out;
}

const child = (file: Buffer, parent: Box, type: string) => boxes(file, parent.from, parent.to).find((b) => b.type === type) ?? null;

/** Reads `bytes` at an offset inside a part, refusing to read past its end. */
function need(box: Box, offset: number, bytes: number): number {
  if (offset < 0 || box.from + offset + bytes > box.to) bad();
  return box.from + offset;
}

/** A length of time and the number of units in a second it is counted in, from a header that comes in two sizes. */
function timing(file: Buffer, box: Box): { timescale: number; duration: number } {
  const version = file[need(box, 0, 1)];
  if (version === 1) {
    const duration = file.readBigUInt64BE(need(box, 24, 8));
    return { timescale: file.readUInt32BE(need(box, 20, 4)), duration: duration > BigInt(Number.MAX_SAFE_INTEGER) ? bad() : Number(duration) };
  }
  return { timescale: file.readUInt32BE(need(box, 12, 4)), duration: file.readUInt32BE(need(box, 16, 4)) };
}

/** How many samples a track holds and how long they last together, in the track's own units. */
function samples(file: Buffer, stts: Box): { count: number; units: number } {
  const entries = file.readUInt32BE(need(stts, 4, 4));
  if (entries > (stts.to - stts.from - 8) / 8) bad();
  let count = 0;
  let units = 0;
  for (let i = 0; i < entries; i++) {
    const n = file.readUInt32BE(need(stts, 8 + i * 8, 4));
    count += n;
    units += n * file.readUInt32BE(need(stts, 12 + i * 8, 4));
  }
  return { count, units };
}

/** The length of the fixed part of a picture's description, after which its own parts follow. */
const PICTURE_HEADER = 78;

function videoTrack(file: Buffer, entry: Box, stts: Box, timescale: number): VideoTrack {
  const { count, units } = samples(file, stts);
  const inside = entry.to - entry.from > PICTURE_HEADER ? boxes(file, entry.from + PICTURE_HEADER, entry.to) : [];
  const avcC = inside.find((b) => b.type === "avcC");
  const colr = inside.find((b) => b.type === "colr");
  const marked = colr && colr.to - colr.from >= 6 && ["nclx", "nclc"].includes(file.toString("latin1", colr.from, colr.from + 4));
  return {
    codec: entry.type,
    profile: avcC ? file[need(avcC, 1, 1)] : null,
    width: file.readUInt16BE(need(entry, 24, 2)),
    height: file.readUInt16BE(need(entry, 26, 2)),
    frames: count,
    fps: units > 0 && timescale > 0 ? Math.round(((count * timescale) / units) * 1000) / 1000 : 0,
    colour: marked ? file.readUInt16BE(need(colr, 4, 2)) : null,
  };
}

const audioTrack = (file: Buffer, entry: Box, timescale: number): AudioTrack => ({
  codec: entry.type,
  channels: file.readUInt16BE(need(entry, 16, 2)),
  // The description keeps the rate in sixteen bits, which cannot hold a rate above 65,535: then the track's own clock is the rate.
  sampleRate: file.readUInt16BE(need(entry, 24, 2)) || timescale,
});

/** What an MP4 file's header says it holds. Throws `Mp4Error` when the file is not one, or does not add up. */
export function readMp4(file: Buffer): VideoFacts {
  const top = boxes(file, 0, file.length);
  if (top[0]?.type !== "ftyp") bad();
  const moov = top.find((b) => b.type === "moov") ?? bad();
  const mdat = top.find((b) => b.type === "mdat") ?? bad();
  const mvhd = child(file, moov, "mvhd") ?? bad();
  const whole = timing(file, mvhd);
  if (!whole.timescale) bad();

  const video: VideoTrack[] = [];
  const audio: AudioTrack[] = [];
  for (const trak of boxes(file, moov.from, moov.to).filter((b) => b.type === "trak")) {
    const mdia = child(file, trak, "mdia") ?? bad();
    const hdlr = child(file, mdia, "hdlr") ?? bad();
    const kind = file.toString("latin1", need(hdlr, 8, 4), need(hdlr, 8, 4) + 4);
    if (kind !== "vide" && kind !== "soun") continue;
    const { timescale } = timing(file, child(file, mdia, "mdhd") ?? bad());
    const minf = child(file, mdia, "minf") ?? bad();
    const stbl = child(file, minf, "stbl") ?? bad();
    const stsd = child(file, stbl, "stsd") ?? bad();
    if (file.readUInt32BE(need(stsd, 4, 4)) < 1) bad();
    const entry = boxes(file, stsd.from + 8, stsd.to)[0] ?? bad();
    if (kind === "vide") video.push(videoTrack(file, entry, child(file, stbl, "stts") ?? bad(), timescale));
    else audio.push(audioTrack(file, entry, timescale));
  }
  return { seconds: Math.round((whole.duration / whole.timescale) * 1000) / 1000, indexFirst: moov.from < mdat.from, video, audio };
}

/** The picture sizes a film may be made in. One file in the first shape fits every platform. */
export const SHAPES = { "9x16": { width: 1080, height: 1920 }, "1x1": { width: 1080, height: 1080 }, "16x9": { width: 1920, height: 1080 } } as const;
export type Shape = keyof typeof SHAPES;

/** The one format every platform takes: H.264 at 30 frames a second, AAC sound at 48,000 samples a second, the index at the front. */
export const FORMAT = { codec: "avc1", fps: 30, audioCodec: "mp4a", sampleRate: 48_000, mostSeconds: 90, leastSeconds: 5 } as const;

/**
 * Why a finished file may not be shown to a person as the film. Empty when it may. `seconds` is
 * how long the voice-over runs, when there is one: the film must be that long, to the frame.
 */
export function formatProblems(facts: VideoFacts, want: { shape: Shape; seconds?: number }): string[] {
  const out: string[] = [];
  const size = SHAPES[want.shape];
  const [picture] = facts.video;
  const [sound] = facts.audio;
  if (facts.video.length !== 1) out.push(`The file holds ${facts.video.length} pictures. It must hold exactly one.`);
  if (facts.audio.length !== 1) out.push(facts.audio.length ? `The file holds ${facts.audio.length} sound tracks. It must hold exactly one.` : "The file has no sound.");
  if (picture) {
    if (picture.codec !== FORMAT.codec) out.push(`The picture is stored as ${picture.codec}, not H.264.`);
    if (picture.width !== size.width || picture.height !== size.height) out.push(`The picture is ${picture.width} by ${picture.height}, not ${size.width} by ${size.height}.`);
    if (Math.abs(picture.fps - FORMAT.fps) > 0.01) out.push(`The picture runs at ${picture.fps} frames a second, not ${FORMAT.fps}.`);
    // The length the file gives for itself is one number in its header. The picture's own frames have to add up to it.
    const runs = picture.fps > 0 ? picture.frames / picture.fps : 0;
    if (Math.abs(runs - facts.seconds) > 0.1) out.push(`The file says it runs ${facts.seconds} seconds, but its picture runs ${Math.round(runs * 1000) / 1000}.`);
  }
  if (sound) {
    if (sound.codec !== FORMAT.audioCodec) out.push(`The sound is stored as ${sound.codec}, not AAC.`);
    if (sound.sampleRate !== FORMAT.sampleRate) out.push(`The sound is at ${sound.sampleRate} samples a second, not ${FORMAT.sampleRate}.`);
  }
  if (!facts.indexFirst) out.push("The file's index is at the end, so it cannot start playing until it has all arrived.");
  if (facts.seconds > FORMAT.mostSeconds) out.push(`The film runs ${facts.seconds} seconds. The longest allowed is ${FORMAT.mostSeconds}.`);
  else if (facts.seconds < FORMAT.leastSeconds) out.push(`The film runs ${facts.seconds} seconds, which is too short to be a film.`);
  else if (want.seconds !== undefined && Math.abs(facts.seconds - want.seconds) > 0.1) out.push(`The film runs ${facts.seconds} seconds and the voice-over runs ${Math.round(want.seconds * 1000) / 1000}. They must be the same length.`);
  return out;
}
