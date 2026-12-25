import { createHash } from "node:crypto";
import { z } from "zod";
import { personalDataFound } from "@/lib/ai/personal-data";
import { addressElsewhere } from "../addresses";

/**
 * The script of a short video: what the voice says and the only words allowed on screen, scene by
 * scene, with the notes the motion designer works from.
 *
 * A script goes out in public under the business's name, so it is held to the advertising rules
 * before a person is asked to approve it. The checks here are a floor, not a judgement: they refuse
 * fixed words and things code can verify (a price, a phone number, a web address). Whether the
 * script is true, kind and worth making is for the person who approves it.
 */

export const SCRIPT = {
  title: 120,
  idea: 800,
  scenes: { least: 2, most: 12 },
  /** Characters in what the voice says in one scene. */
  say: 400,
  /** Lines of words on screen in one scene, and the characters in each. */
  showLines: 6,
  showLine: 100,
  /** Characters in a note to the motion designer. */
  note: 2500,
  /** Measured on the test films: over a whole film the voice says about two words a second. */
  wordsASecond: 2,
  /** Seconds of quiet before the first line, between scenes, and after the last line. */
  leadIn: 0.7,
  gap: 0.55,
  tail: 2.2,
  /** How long a film may be. Facebook takes a Reel of up to 90 seconds, the shortest limit of the platforms. */
  seconds: { least: 15, most: 90 },
} as const;

export type MediaScene = {
  /** s1, s2 and so on, given by this code and never taken from what was sent. */
  id: string;
  /** What the voice says. */
  say: string;
  /** The only words allowed on screen in this scene, as lines. */
  show: string[];
  /** What is seen: a note for the motion designer. */
  see: string;
  /** How it moves: a note for the motion designer. */
  move: string;
};

export type MediaScript = {
  title: string;
  /** The idea of the film in a sentence or two. */
  idea: string;
  scenes: MediaScene[];
  /** Notes on the look of the whole film: ground, colours, type, the thing that travels through it. */
  look: Record<string, string>;
};

const line = (max: number) => z.string().trim().max(max);

const sceneInput = z.object({
  say: line(SCRIPT.say).min(1),
  show: z.array(line(SCRIPT.showLine).min(1)).max(SCRIPT.showLines).default([]),
  see: line(SCRIPT.note).default(""),
  move: line(SCRIPT.note).default(""),
});

/** What a script is sent as, by an AI employee or from a form. */
export const scriptInput = z.object({
  title: line(SCRIPT.title).min(1),
  idea: line(SCRIPT.idea).default(""),
  scenes: z.array(sceneInput).min(SCRIPT.scenes.least).max(SCRIPT.scenes.most),
  look: z.record(z.string().trim().min(1).max(40), z.union([line(SCRIPT.note), z.array(line(200)).max(20)])).default({}),
});

/**
 * Characters that are written but not seen: soft hyphens, zero-width marks, direction marks. One
 * inside a word would hide the word from the checks while it still reads, and is said, as that
 * word. They are taken out of everything a script holds. The one kept is the joiner between two
 * emoji, which makes them one picture and can hide nothing.
 */
const UNSEEN = /[\u00AD\u034F\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|(?<!\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]?)\u200D|\u200D(?!\p{Extended_Pictographic})/gu;
export const withoutUnseen = (text: string) => text.replace(UNSEEN, "");
const seen = withoutUnseen;

/** Line breaks and runs of spaces as one space, and the curly apostrophe as the plain one, so that one wording has one spelling. */
const tidy = (text: string) => seen(text).replace(/\s+/g, " ").replace(/[\u2018\u2019]/g, "'").trim();

/** A script from what was sent, or why it cannot be read. Scene numbers are given here. */
export function parseScript(input: unknown): { ok: true; script: MediaScript } | { ok: false; message: string } {
  const parsed = scriptInput.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first?.path.length ? ` (${first.path.join(" ")})` : "";
    return { ok: false, message: `The script could not be read${where}: ${first?.message ?? "it is not in the expected shape"}.` };
  }
  const { title, idea, scenes, look } = parsed.data;
  return {
    ok: true,
    script: {
      title: tidy(title),
      idea: tidy(idea),
      scenes: scenes.map((s, i) => ({ id: `s${i + 1}`, say: tidy(s.say), show: s.show.map(tidy).filter(Boolean), see: seen(s.see).trim(), move: seen(s.move).trim() })),
      look: Object.fromEntries(
        Object.entries(look)
          .slice(0, 12)
          .map(([k, v]) => [seen(k).trim(), seen(Array.isArray(v) ? v.join(", ") : v).trim()] as const)
          .filter(([k, v]) => k && v)
      ),
    },
  };
}

/**
 * The notes on the look as a person types them in one box: one to a line, "name: note". A line
 * with no name, or with a name that is not plain words, is a general note. Kept in a map and not
 * on a plain object while it is built, so that a name such as "constructor" is only ever a name.
 */
export function lookNotes(written: string): Record<string, string> {
  const look = new Map<string, string>();
  for (const line of written.split(/\r?\n/)) {
    const m = /^\s*([a-z][a-z0-9 -]{0,39}):\s*(.+)$/i.exec(line);
    const [key, value] = m ? [m[1].trim().toLowerCase(), m[2].trim()] : ["notes", line.trim()];
    if (value) look.set(key, look.has(key) ? `${look.get(key)} ${value}` : value);
  }
  return Object.fromEntries(look);
}

/**
 * A fingerprint of the whole script. Stored when a person approves it, so that the film is made
 * from exactly what was approved: any change, to a word or to a note, is a different script.
 * Field order is fixed here and not left to the order of an object's keys.
 */
export function scriptHash(s: MediaScript): string {
  const canonical = JSON.stringify([
    s.title,
    s.idea,
    s.scenes.map((x) => [x.id, x.say, x.show, x.see, x.move]),
    Object.keys(s.look)
      .sort()
      .map((k) => [k, s.look[k]]),
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

const words = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** How many words the voice says in the whole film. */
export const wordsSpoken = (s: MediaScript) => s.scenes.reduce((n, x) => n + words(x.say), 0);

/** About how long the film will be, before the voice is made: the spoken words at the measured pace, and the pauses. */
export function estimatedSeconds(s: MediaScript): number {
  return Math.round(SCRIPT.leadIn + wordsSpoken(s) / SCRIPT.wordsASecond + SCRIPT.gap * Math.max(0, s.scenes.length - 1) + SCRIPT.tail);
}

/** What the checks need to know that only the system holds. */
export type ScriptFacts = {
  /** Every price on the live price list, in pence. */
  pricesPence: number[];
  /** The one published phone number. */
  phone: string;
  /** Names the system knows belong to real people, such as staff. None may appear. */
  people?: string[];
};

type Rule = { pattern: RegExp; why: (found: string) => string };

/** Lines the service's own pages use, which hold a word the rules below would otherwise refuse. */
const FIXED = [/\bnot an emergency service\b/gi, /\bnon[- ]clinical\b/gi];

/** Refused wherever they are written, in the voice or on screen. Each is a rule the business already holds its adverts to. */
const RULES: Rule[] = [
  {
    pattern: /\b(?:cur(?:e[sd]?|ing)|heal(?:s|ed|ing)?|guarantee[ds]?|proven|overcom(?:e|es|ing)|overcame|(?:feel|feels|feeling|felt|get|gets|getting|got|be|being|been) better)\b|\b100\s?%/i,
    why: (f) => `promises a result ("${f}"). Say what is offered and what happens in it, not what a person will feel.`,
  },
  {
    pattern: /\b(?:therap(?:y|ies|ists?|eutic(?:ally)?)|psychotherap\w*|counsell?(?:ing|ors?)|treat(?:s|ed|ing|ments?)?|patients?|clinics?|clinical(?:ly)?|clinicians?|diagnos\w*|prescri\w*|assessments?)\b/i,
    why: (f) => `uses a clinical word ("${f}"). The service is non-clinical: say wellbeing support, practitioner, client, session.`,
  },
  {
    pattern: /\b(?:anxiety|depress(?:ion|ed|ive)|disorders?|ptsd|ocd|adhd|autis\w*|bipolar|schizo\w*|psychos[ie]s|psychotic|trauma\w*|panic attacks?|insomnia|anorexi\w*|bulimi\w*|addict\w*|dementia|phobi\w*|mental illness(?:es)?)\b/i,
    why: (f) => `names a condition ("${f}"). Use everyday words: stress, worry, low mood, confidence.`,
  },
  {
    pattern: /\b(?:suicid\w*|self[- ]harm\w*|overdos\w*|abus(?:e|ed|ive)|medications?|medicines?|antidepressants?)\b/i,
    why: (f) => `touches a subject a video must not handle ("${f}"). Stop and ask a person.`,
  },
  {
    pattern: /\b(?:are you|struggling with|suffering from|if you can't|if you cannot)\b/i,
    why: (f) => `describes the viewer ("${f}"). Describe the service instead.`,
  },
  {
    pattern: /\b(?:don't wait|too late|last chance|limited time|hurry|act now|owe it to yourself|only \d+ (?:left|spaces?|places?)|going fast|filling (?:up )?fast|running out)\b/i,
    why: (f) => `puts pressure on the viewer ("${f}"). Invite, with no deadline.`,
  },
  {
    pattern: /\b(?:testimonials?|reviews?|(?:five|5|four|4)[- ]?stars?|rated|ratings?|success stor(?:y|ies)|clients? (?:says?|said|tells?|told))\b/i,
    why: (f) => `brings in a client's words or a rating ("${f}"). A video holds the service's own facts only.`,
  },
  {
    pattern: /\b(?:waiting lists?|instead of (?:your|a|the) (?:gp|doctor)|no need for (?:a |your )?(?:gp|doctor)|(?:better|cheaper|faster|quicker|easier) than|anywhere else)\b/i,
    why: (f) => `sets the service against other care ("${f}"). Say what ThriveSphere is and nothing about what others are.`,
  },
  {
    pattern: /\b(?:experts?|specialists?|nursing care)\b/i,
    why: (f) => `changes the credential ("${f}"). It is "Registered Mental Health Nurses", exactly.`,
  },
  {
    pattern: /\b(?:child(?:ren)?|kids?|teen(?:s|age|agers?)?|adolescen\w*|young people|under[- ]?(?:18|eighteen)s?|students?|schools?|pupils?)\b/i,
    why: (f) => `speaks to people under 18 ("${f}"). The service is for adults.`,
  },
  {
    pattern: /\b(?:crisis|crises|breaking point|emergenc(?:y|ies))\b/i,
    why: (f) => `frames the service as help in a crisis ("${f}"). It is not an emergency service.`,
  },
  {
    pattern: /\b(?:pounds?|quid|pence)\b|\b\d+p\b/i,
    why: (f) => `writes a price in words ("${f}"). Write it as figures with a pound sign, such as £35, so it can be checked against the price list.`,
  },
  {
    pattern: /[€$]\s?\d|\b(?:euros?|dollars?|eur|usd)\b|(?<![£\d.,])\b\d+(?:\.\d{2})?\s+(?:each|(?:a|per) session|(?:an|per) hour)\b/i,
    why: (f) => `gives a price that cannot be checked ("${f}"). Write every price in pounds as figures with a pound sign, such as £35, so it can be checked against the price list.`,
  },
  { pattern: /@/, why: () => `holds an "@". A video names and tags no one, and gives no email address.` },
];

/** In what the voice says only: it speaks about the business, never as a person. */
const FIRST_PERSON = /\b(?:i|i'm|i've|i'll|i'd|me|my|mine|myself|we|we're|we've|we'll|we'd|us|our|ours|ourselves)\b/i;

const PRICE = /£\s?(\d[\d,]*)(?:\.(\d{1,2}))?/g;
const penceOf = (m: RegExpMatchArray) => Number(m[1].replace(/,/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));

/**
 * Anything written like a phone number: nine to fifteen digits with nothing between them but
 * spaces, brackets, dots, slashes and dashes, however it is laid out. The only number a script
 * may hold is the one the website publishes.
 */
const PHONE = /(?<![\w£€$.,])\+?\(?\d(?:[\s().\/-]{0,3}\d){8,14}(?!\w)/g;
/** A number's digits, with the country code written as the leading 0 it stands for. */
const digits = (n: string) => {
  const d = n.replace(/\D/g, "");
  return d.startsWith("440") ? d.slice(2) : d.startsWith("44") ? `0${d.slice(2)}` : d;
};
const otherPhone = (text: string, facts: ScriptFacts) => {
  const own = digits(facts.phone);
  return [...text.matchAll(PHONE)].some((m) => ![own, own.replace(/^0/, "")].includes(digits(m[0])));
};

/** A web address as it is said aloud. The voice may say one: thrivsphere dot org. */
const SPOKEN_ADDRESS = /\b[a-z0-9-]+(?:\s+dot\s+(?:com|org|net|co|uk|io|info|me|app|health|care))+\b/gi;

/** The text as the checks read it: letters in their plain form, and nothing unseen. */
const readable = (text: string) => seen(text.normalize("NFKC"));

/** Whether the text holds a name the system knows belongs to a real person, as a whole name and not inside another word. */
function namesAPerson(text: string, facts: ScriptFacts): boolean {
  return (facts.people ?? []).some((name) => {
    const person = name.trim();
    return person.length > 2 && new RegExp(`(?<![\\p{L}\\p{N}])${person.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text);
  });
}

/** Why one piece of wording may not be used. Empty when it may. */
export function wordingProblems(written: string, facts: ScriptFacts): string[] {
  const out: string[] = [];
  const text = readable(written);
  const open = FIXED.reduce((t, fixed) => t.replace(fixed, " "), text);
  for (const rule of RULES) {
    const found = open.match(rule.pattern);
    if (found) out.push(rule.why(found[0]));
  }
  for (const m of text.matchAll(PRICE)) {
    if (!facts.pricesPence.includes(penceOf(m))) out.push(`gives a price (${m[0].replace(/\s/g, "")}) that is not on the price list.`);
  }
  if (otherPhone(text, facts)) out.push("gives a phone number that is not the one the website publishes.");
  for (const m of text.matchAll(SPOKEN_ADDRESS)) {
    if (!/^thrivsphere\s+dot\s+org$/i.test(m[0])) out.push(`gives a web address in words ("${m[0]}") other than thrivsphere dot org.`);
  }
  if (namesAPerson(text, facts)) out.push("names a real person. A video names no one.");
  const personal = personalDataFound(text);
  if (personal) out.push(`includes ${personal}.`);
  const elsewhere = addressElsewhere(text);
  if (elsewhere) out.push(`gives a web address (${elsewhere}) other than thrivsphere.org.`);
  return [...new Set(out)];
}

/**
 * Why a note may not be used. A note (the idea, the look, what is seen, how it moves) is never
 * heard or shown, so the advertising rules do not apply to it. But it is sent to the model with
 * the rest of the script, so it may hold nothing about a person and no address to go to.
 */
export function noteProblems(written: string, facts: ScriptFacts): string[] {
  const out: string[] = [];
  const text = readable(written);
  if (/@/.test(text)) out.push(`holds an "@". A note names and tags no one, and gives no email address.`);
  if (otherPhone(text, facts)) out.push("gives a phone number that is not the one the website publishes.");
  if (namesAPerson(text, facts)) out.push("names a real person. A video names no one.");
  const personal = personalDataFound(text);
  if (personal) out.push(`includes ${personal}.`);
  const elsewhere = addressElsewhere(text);
  if (elsewhere) out.push(`gives a web address (${elsewhere}) other than thrivsphere.org.`);
  return [...new Set(out)];
}

/**
 * Why a script may not go to a person for approval. Empty when it may. Each line says where the
 * problem is, in words that suit the AI employee who wrote it and a person who wrote it by hand.
 */
export function scriptProblems(s: MediaScript, facts: ScriptFacts): string[] {
  const out: string[] = [];
  for (const p of wordingProblems(s.title, facts)) out.push(`The title ${p}`);
  for (const p of noteProblems(s.idea, facts)) out.push(`The idea ${p}`);
  for (const [key, value] of Object.entries(s.look)) for (const p of noteProblems(`${key} ${value}`, facts)) out.push(`The note on the look called "${key.slice(0, 40)}" ${p}`);
  s.scenes.forEach((scene, i) => {
    const n = i + 1;
    for (const p of wordingProblems(scene.say, facts)) out.push(`Scene ${n}, the voice: it ${p}`);
    const first = scene.say.match(FIRST_PERSON);
    if (first) out.push(`Scene ${n}, the voice: it says "${first[0]}". The voice speaks about ThriveSphere and never as a person, so write it in the third person.`);
    scene.show.forEach((shown) => {
      for (const p of wordingProblems(shown, facts)) out.push(`Scene ${n}, on screen ("${shown.slice(0, 40)}"): it ${p}`);
    });
    for (const p of noteProblems(scene.see, facts)) out.push(`Scene ${n}, the note on what is seen: it ${p}`);
    for (const p of noteProblems(scene.move, facts)) out.push(`Scene ${n}, the note on how it moves: it ${p}`);
  });
  const seconds = estimatedSeconds(s);
  if (seconds > SCRIPT.seconds.most) out.push(`The film would run about ${seconds} seconds. The longest allowed is ${SCRIPT.seconds.most}: cut the spoken words to about ${Math.floor((SCRIPT.seconds.most - 8) * SCRIPT.wordsASecond)}.`);
  if (seconds < SCRIPT.seconds.least) out.push(`The film would run about ${seconds} seconds. The shortest allowed is ${SCRIPT.seconds.least}.`);
  return out;
}

/** The words a viewer hears and reads, as one text: for a person to read, and for the checks on the finished film. */
export const scriptText = (s: MediaScript) => s.scenes.map((x) => [x.say, ...x.show].join("\n")).join("\n\n");
