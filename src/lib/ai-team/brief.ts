import { AUDIENCES, LENGTHS } from "@/lib/blog-rules";

/**
 * A task's brief in words. The same rows are shown to staff on the task page and sent to the AI
 * employee as its first message, so nobody reads a code where the other reads a sentence.
 */

/** The parts of a blog brief, in the order they are asked for. */
const PARTS: Record<string, string> = {
  topic: "Topic",
  audience: "Who it is for",
  takeaway: "The one thing a reader should take away",
  length: "Length",
  notes: "Notes",
  request: "What to do",
};

function spelledOut(key: string, value: string): string {
  if (key === "audience") return AUDIENCES.find((a) => a.value === value)?.label ?? value;
  if (key === "length") {
    const length = LENGTHS.find((l) => l.value === value);
    return length ? `${length.label}, ${length.words[0].toLocaleString("en-GB")} to ${length.words[1].toLocaleString("en-GB")} words` : value;
  }
  return value;
}

/**
 * One row for each part of the brief that was filled in. The parts come in the order they are
 * asked for, whatever order they were stored in: the database does not keep one.
 */
export function briefRows(brief: Record<string, unknown>): { label: string; value: string }[] {
  const known = Object.keys(PARTS);
  const place = (key: string) => (known.includes(key) ? known.indexOf(key) : known.length);
  return Object.entries(brief)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .sort(([a], [b]) => place(a) - place(b) || a.localeCompare(b))
    .map(([key, value]) => ({ label: PARTS[key] ?? key, value: spelledOut(key, typeof value === "string" ? value : JSON.stringify(value)) }));
}

/** The brief as the AI employee is to read it: the same rows, keyed by their label. */
export const briefForModel = (brief: Record<string, unknown>): Record<string, string> => Object.fromEntries(briefRows(brief).map((row) => [row.label, row.value]));

/** A task's title, from its brief: the first thing the AI employee reads, and what the lists show. */
export const taskTitle = (brief: Record<string, unknown>): string =>
  typeof brief.topic === "string" ? `Blog draft: ${brief.topic}`.slice(0, 200) : (typeof brief.request === "string" ? brief.request : "").split("\n")[0].slice(0, 120);
