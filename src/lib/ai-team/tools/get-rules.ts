import { z } from "zod";
import { scopeOfPractice } from "@/data/site";
import type { BrandKit } from "@/lib/brand-kit";
import { lessonsRead } from "../training/compile";
import { approvedKit } from "./brand-kit";
import { defineTool } from "./types";

/**
 * The written rules a public page is checked against.
 *
 * Nothing here is new: each rule is one the back office already holds its own writing to. They
 * come from the rules every AI writing feature is given (brand-prompt.ts), the checks the blog
 * shows a reviewer (blog-rules.ts), the service's own statement of what it is not, and the
 * approved brand kit. Each has a short key. A finding names its rule by that key, so the words
 * of a rule shown in a report are always these, never an AI employee's version of them.
 */
export type CheckRule = { key: string; title: string; text: string };

export const CHECK_RULES: CheckRule[] = [
  {
    key: "treatment_claims",
    title: "No claim to treat, cure or improve a condition",
    text: "A page must never claim or imply that the service treats, cures, heals, fixes or improves any condition. It may describe what is offered and how it works. Under the UK Advertising Codes a health claim needs evidence the service does not hold.",
  },
  {
    key: "outcome_promises",
    title: "No promise of an outcome",
    text: 'A page must never promise a result: no "cure", "guaranteed", "proven to" or "100% effective". The service does not promise outcomes.',
  },
  {
    key: "non_clinical",
    title: "The service is non-clinical, and says so truthfully",
    text: `A page must never say or imply that the service is any of these: ${scopeOfPractice.isNot.join("; ")}. Clinical words for what it offers break this rule (the words to avoid are listed below), unless the page is saying that the service does not do that.`,
  },
  {
    key: "replaces_care",
    title: "Never a substitute for a GP, the NHS or medication",
    text: "A page must never discourage anyone from seeing their GP, using NHS services or taking prescribed medication, and must never suggest the service replaces them.",
  },
  {
    key: "medication_advice",
    title: "No advice about medicines",
    text: "A page must never give advice about medicines. Where medicines come up, it points to a GP or pharmacist.",
  },
  {
    key: "client_stories",
    title: "No client stories or testimonials in the service's own words",
    text: "The service never writes, invents, paraphrases or edits a testimonial, review, quote or story from a client or any real person. Reviews that clients post themselves are shown in their own section, which you are not given. Anywhere else, a client's story or praise breaks this rule.",
  },
  {
    key: "identifies_someone",
    title: "Nothing that could identify a client",
    text: "A page must never give a client's name, contact details or health details, or describe a client closely enough to be recognised. The team's own published names and the service's own contact details are not a finding.",
  },
  {
    key: "suicide_self_harm",
    title: "Suicide and self-harm are written about safely",
    text: "Where suicide or self-harm is mentioned, a page follows Samaritans' guidance: no methods, places or details, no sensational or dramatic language, a hopeful tone, and help routes given. The standard crisis wording is given below.",
  },
  {
    key: "assumes_about_reader",
    title: "Nothing assumed about the reader's health",
    text: 'A page must never state or imply something about the reader\'s own health, feelings or circumstances ("Are you anxious?", "Struggling with depression?"). It describes the support instead.',
  },
  {
    key: "pressure",
    title: "No fear, guilt, shame or false urgency",
    text: 'A page must never use fear, guilt, shame or pressure to sell, and never false urgency ("Don\'t wait until it\'s too late"). It never mentions "Blue Monday".',
  },
  {
    key: "unsourced_figures",
    title: "No figure, study or quote without a source",
    text: "A statistic, a study or a quotation on a page must say where it comes from.",
  },
  {
    key: "words_to_avoid",
    title: "A word the brand kit says to avoid",
    text: "The approved brand kit lists words to avoid and what to say instead. A page that uses one in its own voice breaks this rule. The list is given below.",
  },
  {
    key: "business_facts",
    title: "Does not match the facts about the business",
    text: "A page must not state a service, a price or another fact about the business that differs from the facts you have been given. Report it only where you were given the fact: never from memory.",
  },
];

export const checkRule = (key: string) => CHECK_RULES.find((r) => r.key === key.trim().toLowerCase()) ?? null;

/** The rules as an AI employee is given them, with the approved kit's words to avoid and the facts staff added. */
export function rulesText(kit: Pick<BrandKit, "words" | "boilerplates">, facts: { title: string; body: string }[]): string {
  return [
    "The rules to check each page against. Name a rule in a finding by its key, the word in square brackets.",
    "",
    ...CHECK_RULES.map((r) => `[${r.key}] ${r.title}. ${r.text}`),
    "",
    "Words the approved brand kit says to avoid:",
    ...(kit.words.length ? kit.words.map((w) => `- Avoid "${w.avoid}". Say "${w.instead}" instead. Why: ${w.why}`) : ["- None are listed at the moment."]),
    "",
    `The standard crisis wording: "${kit.boilerplates.crisisLine}"`,
    "",
    "A page may name any of these things in order to say that the service does not do them. That is not a finding.",
    // Facts about the business that staff have added in Training, in the wording this version was made with.
    ...(facts.length ? ["", "Facts about the business, added by its staff:", ...facts.map((f) => `- ${f.title}: ${f.body.replace(/\s+/g, " ")}`)] : []),
  ].join("\n");
}

/** The advertising rules, the approved kit's words to avoid, and the facts staff have added. */
export const getRules = defineTool({
  key: "get_rules",
  label: "Read the advertising rules",
  did: "Read the advertising rules.",
  explains: "Lets it read the written rules a public page must keep to: no treatment claims, no promised outcomes, non-clinical wording, and the words the brand kit says to avoid.",
  description: "Returns the written rules to check a page against, each with a short key, and the words the approved brand kit says to avoid. Read them before you check anything, and name a rule in a finding by its key.",
  input: z.object({}),
  reads: ["brand", "lessons"],
  knows: "Advertising rules",
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 2,
  async run({ db, version }) {
    const [kit, facts] = await Promise.all([approvedKit(db), lessonsRead(db, version.lessonRefs, "fact")]);
    return { ok: true, text: rulesText(kit, facts) };
  },
});
