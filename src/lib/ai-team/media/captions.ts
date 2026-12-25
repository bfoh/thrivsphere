import { z } from "zod";
import { CAPTION, PLATFORMS, type CaptionKey, type MediaCaptions } from "./caption-parts";
import { wordingProblems, withoutUnseen, type ScriptFacts } from "./script";

/**
 * The words that go with a video when a person posts it: one caption for each platform, and a
 * title for YouTube. They go out in public under the business's name, so they are held to the
 * same advertising rules as the script, when they are written and again when a post is approved and
 * sent. Nothing here posts anything.
 */

export { CAPTION, PLATFORMS, type CaptionKey, type MediaCaptions };

const words = (max: number) => z.string().trim().min(1).max(max);

/** What captions are sent as, by an AI employee or from a form. */
export const captionsInput = z.object({
  instagram: words(CAPTION.most).describe("The Instagram caption."),
  facebook: words(CAPTION.most).describe("The Facebook caption."),
  tiktok: words(CAPTION.most).describe("The TikTok caption."),
  youtubeTitle: words(CAPTION.title).describe("The YouTube title."),
  youtube: words(CAPTION.most).describe("The YouTube description."),
});

/** Line breaks are kept, because a caption is laid out in short lines. Everything unseen is taken out. */
const tidy = (text: string) =>
  withoutUnseen(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[\u2018\u2019]/g, "'")
    .trim();

export function parseCaptions(input: unknown): { ok: true; captions: MediaCaptions } | { ok: false; message: string } {
  const parsed = captionsInput.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const label = PLATFORMS.find((p) => p.key === first?.path[0])?.label;
    return { ok: false, message: `${label ? `${label}: ` : ""}${first?.code === "too_small" ? "write something here." : first?.code === "too_big" ? `keep it to ${label === "YouTube title" ? CAPTION.title : CAPTION.most} characters.` : "the words to post could not be read."}` };
  }
  return { ok: true, captions: Object.fromEntries(PLATFORMS.map(({ key }) => [key, tidy(parsed.data[key])])) as MediaCaptions };
}

const HASHTAG = /#[\p{L}\p{N}_]+/gu;
/** The business may say "we" beside a video, as it does on the website. No one person may speak. */
const ONE_PERSON = /\b(?:i|i'm|i've|i'll|i'd|me|my|mine|myself)\b/i;
const NOT_EMERGENCY = /\bnot an emergency service\b/i;

type CaptionFacts = ScriptFacts & { hashtags: string[] };

/** Why one platform's words may not be used. Empty when they may. */
export function captionProblemsFor(key: CaptionKey, text: string, facts: CaptionFacts): string[] {
  const label = PLATFORMS.find((p) => p.key === key)!.label;
  const allowed = new Set(facts.hashtags.map((h) => h.toLowerCase()));
  const out: string[] = [];
  const say = (problem: string) => out.push(`${label}: it ${problem}`);
  for (const problem of wordingProblems(text, facts)) say(problem);
  const person = text.match(ONE_PERSON);
  if (person) say(`says "${person[0]}". The business may say "we", but no one person speaks.`);
  const tags = text.match(HASHTAG) ?? [];
  const other = tags.find((t) => !allowed.has(t.toLowerCase()));
  if (other) say(`uses ${other}, which is not one of the brand kit's hashtags.`);
  if (tags.length > CAPTION.hashtags) say(`has ${tags.length} hashtags. Use ${CAPTION.hashtags} at most.`);
  if (key === "youtubeTitle") {
    if (/[<>\n]/.test(text)) say("must be one line with no angle brackets.");
  } else if (!NOT_EMERGENCY.test(text)) say('leaves out the line "ThriveSphere is not an emergency service."');
  // YouTube refuses a description that has one.
  if (key === "youtube" && /[<>]/.test(text)) say("must have no angle brackets.");
  return out;
}

/** Why the words to post may not be used. Empty when they may. */
export const captionProblems = (captions: MediaCaptions, facts: CaptionFacts): string[] => PLATFORMS.flatMap(({ key }) => captionProblemsFor(key, captions[key], facts));

/** One platform's words, tidied the way they are kept, or why they cannot be read. */
export function parseCaption(key: CaptionKey, input: string): { ok: true; text: string } | { ok: false; message: string } {
  const label = PLATFORMS.find((p) => p.key === key)!.label;
  const parsed = captionsInput.shape[key].safeParse(input);
  if (parsed.success) return { ok: true, text: tidy(parsed.data) };
  return { ok: false, message: `${label}: ${input.trim() ? `keep it to ${key === "youtubeTitle" ? CAPTION.title : CAPTION.most} characters.` : "write something here."}` };
}

export const captionsText = (c: MediaCaptions) => PLATFORMS.map(({ key, label }) => `${label}\n${c[key]}`).join("\n\n");
