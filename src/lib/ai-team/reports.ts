import { addressWords, strangeAddress } from "./addresses";
import type { AiFinding, AiReportBody } from "@/db/schema";
import { personalDataFound } from "@/lib/ai/personal-data";

/**
 * Reports: what the page and policy checker and the report writer file. Pure: no database.
 *
 * A findings report quotes our own public pages. A summary is text around the system's own
 * totals. In both, the part that matters most is not the AI employee's to write: a quoted passage
 * must be on a page the task read, and a figure is put in by code from a total the task was
 * handed. The checks here are run when a report is filed, and again from the stored record when
 * its task ends.
 */

/**
 * How long each part of a report may be, and how many of each it may hold. `pages` is how many
 * pages one task may read: enough for a sweep of every listed page inside a task's limit on steps.
 */
export const REPORT = { title: 120, findings: 40, passage: 600, passageMin: 12, suggestion: 800, pages: 34, sections: 8, heading: 80, section: 2400, pageChars: 20_000 } as const;

/** How what a task read or was handed is kept with it, for the filing tool and the check at the end. */
export const PAGE_KEPT = "page_read";
export const TOTALS_KEPT = "totals_handed";

/** One of the system's own totals: the value as it is written, what it counts, and where it came from. */
export type Figure = { value: string; label: string; source: string };
export type Figures = Record<string, Figure>;
/** A page as the task read it. */
export type PageRead = { path: string; text: string };

/** A report as a dry run keeps it with its task, in place of filing it. */
export type KeptReport = { report: { kind: AiReportBody["kind"]; title: string; body: AiReportBody } };
export const isKeptReport = (kept: unknown): kept is KeptReport => {
  const report = (kept as KeptReport | null)?.report;
  return !!report && typeof report.title === "string" && !!report.body && (report.body.kind === "findings" || report.body.kind === "summary") && report.kind === report.body.kind;
};

// ---------------------------------------------------------------------------
// Findings

/**
 * Text as it is compared: the same letters in the same order, whatever the spacing, the case or
 * the kind of quote mark and dash. A passage has to be on the page word for word; it does not
 * have to be typed with the page's own curly quotes.
 */
export const squeezed = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201B\u2032\u0060]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, "")
    .toLowerCase();

/** The words of a text, in order, as they are compared: letters and digits, with an apostrophe or hyphen inside a word kept out of it. */
const WORD = /[\p{L}\p{N}]+/gu;
const wordsOf = (text: string) => [...text.normalize("NFKC").matchAll(WORD)].map((m) => ({ word: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length }));

/** What the system puts in front of a page's title and description when it hands a page over. Not the page's wording. */
const HANDED_LABEL = /^(?:Page title|Description), as search engines show it: /;

/**
 * Where a passage is on a page, word for word: the page's own wording for it, or null when it
 * is not there. The words must be whole words, in the same order with none between, and all in
 * one block of the page: a passage is never pieced together from the end of one block and the
 * start of the next, and never matches inside a longer word. Spacing, case and punctuation may
 * differ, because what is kept is the page's own text, not what was typed.
 */
export function quoteOn(passage: string, pageText: string): string | null {
  const wanted = wordsOf(passage).map((w) => w.word);
  if (!wanted.length || squeezed(passage).length < REPORT.passageMin) return null;
  for (const whole of pageText.split("\n")) {
    const line = whole.replace(HANDED_LABEL, "").normalize("NFKC");
    const words = wordsOf(line);
    for (let i = 0; i + wanted.length <= words.length; i++) {
      if (!wanted.every((word, j) => words[i + j].word === word)) continue;
      // The page's own text from the first word to the last, with the marks that touch them: an opening quote or a pound sign before, a full stop after.
      let from = words[i].from;
      let to = words[i + wanted.length - 1].to;
      while (from > 0 && /[^\s\p{L}\p{N}]/u.test(line[from - 1])) from--;
      while (to < line.length && /[^\s\p{L}\p{N}]/u.test(line[to])) to++;
      return line.slice(from, to);
    }
  }
  return null;
}

/** Whether a passage is on a page, word for word. */
export const quotedFrom = (passage: string, pageText: string) => quoteOn(passage, pageText) !== null;

/** Everything in a findings report that the AI employee wrote, as one text. */
const findingsWritten = (title: string, findings: AiFinding[]) => [title, ...findings.flatMap((f) => [f.passage, f.suggestion])].join("\n");

/**
 * Why a findings report may not be filed. Empty when it may.
 * `read` is every page the task read, as it was returned; `listed` says whether a path is one of
 * our public pages.
 */
export function findingsProblems(report: { title: string; pagesChecked: string[]; findings: AiFinding[] }, read: PageRead[], listed: (path: string) => boolean): string[] {
  const problems: string[] = [];
  const textOf = new Map(read.map((p) => [p.path, p.text]));
  if (!report.pagesChecked.length) problems.push("List the pages you checked.");
  for (const path of new Set([...report.pagesChecked, ...report.findings.map((f) => f.page)])) {
    if (!listed(path)) problems.push(`"${path.slice(0, 80)}" is not one of the public pages. Use a page's address exactly as list_public_pages gives it.`);
    else if (!textOf.has(path)) problems.push(`You did not read ${path} in this task. Read it with get_public_page first, or leave it out.`);
  }
  for (const f of report.findings) {
    if (!report.pagesChecked.includes(f.page)) problems.push(`A finding is about ${f.page.slice(0, 80)}, which is not in the pages you checked. Add it to that list.`);
    const text = textOf.get(f.page);
    if (text !== undefined && !quotedFrom(f.passage, text)) problems.push(`The passage "${f.passage.slice(0, 60)}…" is not on ${f.page} word for word. Quote it exactly as the page has it.`);
  }
  const found = personalDataFound(findingsWritten(report.title, report.findings));
  if (found) problems.push(`The report includes ${found}. Take it out.`);
  // A suggested wording may keep an address the page's own passage already has. Any other leads away from the website.
  const address = strangeAddress(report.title) ?? report.findings.map((f) => strangeAddress(f.suggestion, f.passage)).find(Boolean);
  if (address) problems.push(`The report includes ${addressWords(address)}. Take it out.`);
  return [...new Set(problems)];
}

// ---------------------------------------------------------------------------
// Summaries

/** A reference to one of the system's totals, as it is written in a summary: {{sessions.delivered.2026-12}}. */
const REFERENCE = /\{\{\s*([a-z0-9][a-z0-9._-]{0,80})\s*\}\}/g;

/** Every total a text refers to, in the order they appear. */
export const referencesIn = (text: string): string[] => [...text.matchAll(REFERENCE)].map((m) => m[1]);

/** A text with each reference replaced by the system's value. A reference to nothing is shown as a gap. */
export const filled = (text: string, figures: Figures): string => text.replace(REFERENCE, (_whole, key: string) => (Object.hasOwn(figures, key) ? figures[key].value : "[figure not kept]"));

/** A number written in words. Only words that state an amount: "one", "first" and "second" have too many other uses. */
const NUMBER_WORDS =
  /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?|twice|thrice|doubled?|trebled?|tripled?|half|halved|per ?cent)\b/i;

/** An amount as a share or a rough count: "a third", "two fifths", "a couple", "zero". */
const SHARE_WORDS = /\b(?:(?:a|an|one|two|three|four)[ -](?:thirds?|quarters?|fifths?|sixths?|eighths?|tenths?)|three-quarters|a couple|couple of|zero|nil|doubling|trebling|tripling|halving|quadrupled?)\b/i;

/** A month typed by name. "May" only where it can be nothing else, because it is also an ordinary word. */
const MONTH_NAMES = /\b(?:january|february|march|april|june|july|august|september|october|november|december)\b|\b(?:in|during|for|since|of|by|from|to|until|through|last|this|next) May\b|\bMay(?:'s| was| had| saw)\b/i;

/**
 * Two references that would be read as one figure: touching, joined by a mark alone, or with only
 * a space between ({{a}}{{b}}, {{a}},{{b}}, {{a}} {{b}}). A word between them, or a mark and then a space, keeps them apart.
 */
const RUN_TOGETHER = /\}\}(?:[^\s\p{L}]*|\s+)\{\{/u;

/** Why a piece of a summary may not be used, apart from what it refers to. Null when it may. */
function typedNumberProblem(text: string): string | null {
  if (RUN_TOGETHER.test(text)) return "Two references stand together, so their values would read as one figure. Put a word between them, or a comma and then a space.";
  const rest = text.replace(REFERENCE, " ");
  if (rest.includes("{{") || rest.includes("}}")) return "A reference is not written correctly. Write each one as {{key}}, with the key exactly as get_business_totals gave it.";
  if (/\p{N}/u.test(rest)) return "The text has a number in it that is not a reference. Every figure, month and date must be a reference such as {{period.this.label}}: the system puts the value in.";
  const word = rest.match(NUMBER_WORDS) ?? rest.match(SHARE_WORDS);
  if (word || rest.includes("%")) return `The text states an amount in words (“${word?.[0] ?? "%"}”). Use a reference for every figure, and say only more, fewer or the same where there is none.`;
  const month = rest.match(MONTH_NAMES);
  if (month) return `The text names a month (“${month[0]}”). Name a period only by its reference, such as {{period.last.label}}: the system puts the month in.`;
  return null;
}

/** A summary's own words, as one text: its title and every heading and section, references left in. */
const summaryWritten = (title: string, sections: { heading: string; text: string }[]) => [title, ...sections.flatMap((s) => [s.heading, s.text])].join("\n");

/**
 * Why a summary may not be filed. Empty when it may. `handed` is every total the task was handed.
 * The model never types a number: a figure is a reference, and code puts the value in.
 */
export function summaryProblems(summary: { title: string; sections: { heading: string; text: string }[] }, handed: Figures): string[] {
  const problems: string[] = [];
  if (referencesIn(summary.title).length || typedNumberProblem(summary.title)) problems.push("Give the title in plain words, with no figure, amount, month or reference in it. Say which period it covers in the first section.");
  const body = summary.sections.flatMap((s) => [s.heading, s.text]);
  for (const text of body) {
    const problem = typedNumberProblem(text);
    if (problem) problems.push(problem);
  }
  const used = body.flatMap(referencesIn);
  for (const key of new Set(used)) if (!Object.hasOwn(handed, key)) problems.push(`{{${key}}} is not a total you were handed in this task. Use only the references get_business_totals gave you.`);
  if (!used.length) problems.push("The summary refers to none of the totals. A summary is written around the figures you were handed.");
  const found = personalDataFound(summaryWritten(summary.title, summary.sections).replace(REFERENCE, " "));
  if (found) problems.push(`The summary includes ${found}. Take it out.`);
  // As it was written, and as a person reads it, with each figure in the place of its reference.
  const written = summaryWritten(summary.title, summary.sections);
  const address = strangeAddress(written) ?? strangeAddress(filled(written, handed));
  if (address) problems.push(`The summary includes ${addressWords(address)}. Take it out.`);
  return [...new Set(problems)];
}

/** The totals a summary uses, as they stood when it was filed. */
export const figuresUsed = (sections: { heading: string; text: string }[], handed: Figures): Figures =>
  Object.fromEntries([...new Set(sections.flatMap((s) => [...referencesIn(s.heading), ...referencesIn(s.text)]))].filter((key) => Object.hasOwn(handed, key)).map((key) => [key, handed[key]]));

// ---------------------------------------------------------------------------
// What a reader sees, and the line under a checked result

/** Everything a reader would see in a report, as one text. */
export function reportText(report: { title: string; body: AiReportBody }): string {
  const { body } = report;
  if (body.kind === "findings") return [report.title, ...body.findings.flatMap((f) => [f.page, f.passage, f.rule, f.suggestion])].join("\n");
  return [report.title, ...body.sections.flatMap((s) => [filled(s.heading, body.figures), filled(s.text, body.figures)]), ...Object.values(body.figures).map((f) => `${f.label}: ${f.value}`)].join("\n");
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The checks a stored report is put through again when its task ends, against what the task read
 * or was handed. Returns the line shown under a checked result, or null when a check fails.
 */
export function reportCheckedLine(report: { title: string; body: AiReportBody }, kept: { pages: PageRead[]; figures: Figures }, listed: (path: string) => boolean, lead: string): string | null {
  const { body } = report;
  if (body.kind === "findings") {
    if (findingsProblems({ title: report.title, pagesChecked: body.pagesChecked, findings: body.findings }, kept.pages, listed).length) return null;
    const pages = count(body.pagesChecked.length, "page");
    if (!body.findings.length) return `${lead} · nothing was found on the ${pages} checked · no personal details found`;
    return `${lead} · ${count(body.findings.length, "finding")}, each quoted word for word from a page read in this task · ${pages} checked · no personal details found`;
  }
  if (summaryProblems({ title: report.title, sections: body.sections }, kept.figures).length) return null;
  // Every figure it shows must be exactly what the system handed over, and it must show every one it refers to.
  const used = figuresUsed(body.sections, kept.figures);
  const keys = Object.keys(body.figures);
  if (keys.length !== Object.keys(used).length) return null;
  for (const key of keys) {
    const now = used[key];
    const then = body.figures[key];
    if (!now || now.value !== then.value || now.label !== then.label || now.source !== then.source) return null;
  }
  return `${lead} · ${count(keys.length, "figure")}, each one the system's own · no number typed by the AI employee · no personal details found`;
}
