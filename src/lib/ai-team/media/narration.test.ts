import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { VOICE } from "../config";
import { FPS, NarrationError, captionPhrases, googleVoice, narrate, voiceFromEnv, type Voice } from "./narration";
import { SCRIPT, parseScript, type MediaScript } from "./script";
import { RATE, peak, readWav, secondsOf, trimmed, writeWav, type Sound } from "./wav";

/** A steady tone with silence before and after it, as a provider's speech comes. */
function tone(seconds: number, opts: { before?: number; after?: number; level?: number; rate?: number } = {}): Sound {
  const rate = opts.rate ?? RATE;
  const before = Math.round((opts.before ?? 0.2) * rate);
  const body = Math.round(seconds * rate);
  const after = Math.round((opts.after ?? 0.3) * rate);
  const samples = new Int16Array(before + body + after);
  for (let i = 0; i < body; i++) samples[before + i] = Math.round(Math.sin((i * 2 * Math.PI * 220) / rate) * 32767 * (opts.level ?? 0.25));
  return { samples, sampleRate: rate };
}

/** A voice for tests: a tenth of a second of tone for every word. It keeps what it was asked to say. */
function scripted(make: (text: string) => Sound = (text) => tone(text.split(" ").length / 10)): Voice & { said: string[] } {
  const said: string[] = [];
  return { source: "scripted", name: "test-voice", said, speak: async (text) => (said.push(text), make(text)) };
}

function script(scenes: { say: string; show?: string[] }[]): MediaScript {
  const parsed = parseScript({ title: "A test film", scenes });
  assert.ok(parsed.ok);
  return parsed.script;
}

const THREE = [
  { say: "Free. And yes, there is an asterisk.", show: ["Free"] },
  { say: "Here is the small print, set in large print. Free is the introductory chat, twenty minutes with ThriveSphere.", show: ["The small print"] },
  { say: "Book a free chat.", show: ["Book a free chat", "thrivsphere.org"] },
];

describe("sound as a WAV file", () => {
  it("comes back as it was written", () => {
    const sound = tone(0.05);
    const back = readWav(writeWav(sound));
    assert.equal(back.sampleRate, RATE);
    assert.deepEqual(back.samples, sound.samples);
  });

  it("reads two channels as one", () => {
    const sound = tone(0.05);
    const file = writeWav(sound, 2);
    assert.equal(file.length, 44 + sound.samples.length * 4);
    assert.equal(file.readUInt16LE(22), 2);
    assert.deepEqual(readWav(file).samples, sound.samples);
  });

  it("reads to the end of a file whose header gives no length, and skips parts it does not know", () => {
    const sound = tone(0.02);
    const plain = writeWav(sound);
    const noLength = Buffer.from(plain);
    noLength.writeUInt32LE(0, 40);
    assert.deepEqual(readWav(noLength).samples, sound.samples);
    // A "LIST" part of five bytes, padded to six, between the header and the sound.
    const list = Buffer.concat([Buffer.from("LIST", "latin1"), Buffer.from([5, 0, 0, 0]), Buffer.from("abcde\0", "latin1")]);
    const withList = Buffer.concat([plain.subarray(0, 36), list, plain.subarray(36)]);
    assert.deepEqual(readWav(withList).samples, sound.samples);
  });

  it("refuses what is not plain 16-bit sound", () => {
    assert.throws(() => readWav(Buffer.from("not a wav file at all")), /not a WAV file/);
    const eight = writeWav(tone(0.01));
    eight.writeUInt16LE(8, 34);
    assert.throws(() => readWav(eight), /Only plain 16-bit/);
    assert.throws(() => readWav(writeWav(tone(0.01)).subarray(0, 36)), /holds no sound/);
  });
});

describe("trimming the silence round speech", () => {
  it("keeps the speech with a little either side, whatever silence came with it", () => {
    const short = trimmed(tone(1, { before: 0.2, after: 0.3 }));
    const long = trimmed(tone(1, { before: 0.9, after: 1.4 }));
    // One second of speech, 0.04 kept before and 0.08 after, to the nearest hundredth.
    assert.ok(Math.abs(secondsOf(short) - 1.12) < 0.021, String(secondsOf(short)));
    assert.equal(short.samples.length, long.samples.length);
  });

  it("fades both ends so nothing clicks", () => {
    const out = trimmed(tone(0.5, { before: 0, after: 0 }));
    assert.equal(out.samples[0], 0);
    assert.equal(out.samples[out.samples.length - 1], 0);
  });

  it("gives back nothing for silence", () => {
    assert.equal(trimmed({ samples: new Int16Array(RATE), sampleRate: RATE }).samples.length, 0);
    assert.equal(trimmed(tone(1, { level: 0.001 })).samples.length, 0);
  });
});

describe("caption phrases", () => {
  it("splits a line at its punctuation, each phrase short enough for one caption line", () => {
    assert.deepEqual(captionPhrases("Free. And yes, there is an asterisk."), ["Free. And yes,", "there is an asterisk."]);
    const long = captionPhrases(THREE[1].say);
    assert.ok(long.every((p) => [...p].length <= 44), long.join(" | "));
    assert.equal(long.join(" "), THREE[1].say);
  });

  it("splits a long run with no punctuation near its middle, and leaves one long word whole", () => {
    assert.deepEqual(captionPhrases("one to one sessions that combine guided learning and practical worksheets"), ["one to one sessions that combine guided", "learning and practical worksheets"]);
    assert.deepEqual(captionPhrases("a".repeat(60)), ["a".repeat(60)]);
  });

  it("never leaves a stub on its own where it fits its neighbour", () => {
    assert.deepEqual(captionPhrases("Online, with a practitioner."), ["Online, with a practitioner."]);
  });
});

describe("making a voice-over", () => {
  it("asks for each scene's line, and only those", async () => {
    const voice = scripted();
    const made = await narrate(script(THREE), voice);
    assert.deepEqual([...voice.said].sort(), THREE.map((s) => s.say).sort());
    assert.equal(made.characters, THREE.reduce((n, s) => n + s.say.length, 0));
    assert.equal(made.timings.source, "scripted");
    assert.equal(made.timings.voice, "test-voice");
  });

  it("starts after the lead-in, leaves the set pause between lines, and ends on a whole frame", async () => {
    const { timings } = await narrate(script(THREE), scripted());
    const [a, b, c] = timings.scenes;
    assert.equal(a.start, SCRIPT.leadIn);
    assert.ok(Math.abs(b.start - a.end - SCRIPT.gap) < 0.002);
    assert.ok(Math.abs(c.start - b.end - SCRIPT.gap) < 0.002);
    // Seven words a tenth of a second each, with 0.04 kept before and 0.08 after.
    assert.ok(Math.abs(a.end - a.start - 0.82) < 0.021, String(a.end - a.start));
    assert.ok(Math.abs(timings.seconds * FPS - Math.round(timings.seconds * FPS)) < 1e-6);
    assert.ok(timings.seconds >= c.end + SCRIPT.tail && timings.seconds < c.end + SCRIPT.tail + 1 / FPS + 0.002);
    assert.equal(timings.fps, 30);
  });

  it("puts each scene on screen from the middle of one pause to the middle of the next", async () => {
    const { timings } = await narrate(script(THREE), scripted());
    const [a, b, c] = timings.scenes;
    assert.equal(a.from, 0);
    assert.ok(Math.abs(a.to - (a.end + b.start) / 2) < 0.002);
    assert.equal(b.from, a.to);
    assert.equal(c.from, b.to);
    assert.equal(c.to, timings.seconds);
  });

  it("gives every caption phrase its share of the line, in order, with no gap", async () => {
    const { timings } = await narrate(script(THREE), scripted());
    for (const scene of timings.scenes) {
      assert.equal(scene.phrases[0].start, scene.start);
      assert.ok(Math.abs(scene.phrases[scene.phrases.length - 1].end - scene.end) < 0.002);
      scene.phrases.forEach((p, i) => {
        assert.ok(p.end > p.start);
        if (i) assert.equal(p.start, scene.phrases[i - 1].end);
      });
      assert.equal(scene.phrases.map((p) => p.text).join(" "), scene.say);
    }
  });

  it("writes one file of the film's length, with the lines where the timings say and silence between", async () => {
    const made = await narrate(script(THREE), scripted());
    const sound = readWav(made.wav);
    assert.equal(made.wav.readUInt16LE(22), 2);
    assert.equal(sound.sampleRate, RATE);
    assert.equal(sound.samples.length, Math.round(made.timings.seconds * RATE));
    assert.equal(made.sha256, createHash("sha256").update(made.wav).digest("hex"));
    const [a, b] = made.timings.scenes;
    const loudBetween = (from: number, to: number) => peak(sound.samples.subarray(Math.round(from * RATE), Math.round(to * RATE)));
    assert.equal(loudBetween(0, a.start), 0);
    assert.ok(loudBetween(a.start, a.end) > 0.5);
    assert.equal(loudBetween(a.end + 0.01, b.start - 0.01), 0);
    assert.equal(loudBetween(made.timings.scenes[2].end + 0.01, made.timings.seconds), 0);
  });

  it("sets the loudest moment three decibels under full level, however quiet the voice came", async () => {
    const quiet = await narrate(script(THREE), scripted((text) => tone(text.split(" ").length / 10, { level: 0.2 })));
    assert.ok(Math.abs(peak(readWav(quiet.wav).samples) - 10 ** (-3 / 20)) < 0.01);
    // Far too quiet to be speech: it is made four times louder and no more.
    const faint = await narrate(script(THREE), scripted((text) => tone(text.split(" ").length / 10, { level: 0.02 })));
    assert.ok(Math.abs(peak(readWav(faint.wav).samples) - 0.08) < 0.005);
  });

  it("gives the same timings whatever silence the provider adds round each line", async () => {
    const tight = await narrate(script(THREE), scripted((text) => tone(text.split(" ").length / 10, { before: 0.05, after: 0.1 })));
    const loose = await narrate(script(THREE), scripted((text) => tone(text.split(" ").length / 10, { before: 0.6, after: 0.9 })));
    assert.deepEqual(tight.timings, loose.timings);
  });

  it("fails the whole take when one line fails, is silent, or comes at another rate", async () => {
    await assert.rejects(narrate(script(THREE), scripted((text) => (text.startsWith("Book") ? { samples: new Int16Array(RATE), sampleRate: RATE } : tone(1)))), (e) => e instanceof NarrationError && /silent for scene 3/.test(e.message));
    await assert.rejects(narrate(script(THREE), scripted(() => tone(1, { rate: 24_000 }))), /24000 samples a second, not 48000/);
    const failing: Voice = { source: "scripted", name: "x", speak: async () => { throw new NarrationError("The voice provider answered 500"); } };
    await assert.rejects(narrate(script(THREE), failing), /answered 500/);
  });
});

describe("the provider's voice", () => {
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const sound = () => writeWav(tone(0.2)).toString("base64");

  it("sends the words, the voice and its language, with the key in a header and never in the address", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const voice = googleVoice({ apiKey: "test-key-not-real", fetch: (async (url: string, init: RequestInit) => (calls.push({ url: String(url), init }), answer({ audioContent: sound() }))) as unknown as typeof fetch });
    const back = await voice.speak("Book a free chat.");
    assert.equal(back.sampleRate, RATE);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, VOICE.address);
    assert.ok(!calls[0].url.includes("test-key"));
    assert.equal((calls[0].init.headers as Record<string, string>)["x-goog-api-key"], "test-key-not-real");
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
      input: { text: "Book a free chat." },
      voice: { languageCode: "en-GB", name: "en-GB-Chirp3-HD-Aoede" },
      audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: 48000 },
    });
    assert.equal(voice.source, "google");
    assert.equal(voice.name, "en-GB-Chirp3-HD-Aoede");
  });

  it("takes another voice by name, with that voice's language", async () => {
    let sent = "";
    const voice = googleVoice({ apiKey: "k", name: "en-AU-Chirp3-HD-Kore", fetch: (async (_u: string, init: RequestInit) => ((sent = String(init.body)), answer({ audioContent: sound() }))) as unknown as typeof fetch });
    await voice.speak("Hello.");
    assert.deepEqual(JSON.parse(sent).voice, { languageCode: "en-AU", name: "en-AU-Chirp3-HD-Kore" });
  });

  it("says plainly when the provider refuses, cannot be reached, or sends nothing usable", async () => {
    const using = (f: () => Promise<Response>) => googleVoice({ apiKey: "k", fetch: f as unknown as typeof fetch });
    await assert.rejects(using(async () => answer({ error: { message: "Voice not found." } }, 400)).speak("x"), (e) => e instanceof NarrationError && e.message === "The voice provider answered 400: Voice not found.");
    await assert.rejects(using(async () => new Response("<html>", { status: 502 })).speak("x"), (e) => e instanceof NarrationError && e.message === "The voice provider answered 502");
    await assert.rejects(using(async () => { throw new TypeError("fetch failed"); }).speak("x"), /could not be reached/);
    await assert.rejects(using(async () => answer({})).speak("x"), /sent no sound/);
    await assert.rejects(using(async () => answer({ audioContent: Buffer.from("not sound").toString("base64") })).speak("x"), /could not be read/);
  });

  it("is there only when the server holds a key", () => {
    assert.equal(voiceFromEnv({}), null);
    assert.equal(voiceFromEnv({ MEDIA_VOICE_API_KEY: "  " }), null);
    assert.equal(voiceFromEnv({ MEDIA_VOICE_API_KEY: "k" })?.name, "en-GB-Chirp3-HD-Aoede");
    assert.equal(voiceFromEnv({ MEDIA_VOICE_API_KEY: "k", MEDIA_VOICE_ID: "en-GB-Chirp3-HD-Kore" })?.name, "en-GB-Chirp3-HD-Kore");
  });
});
