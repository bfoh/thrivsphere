import type { Condition, FormTemplate, Item } from "../../../src/lib/forms/types";

/**
 * Worksheets are the website's own form templates, sent as plain data
 * (src/lib/forms/types.ts there; only its types are used here, and they are
 * gone from the built app). The website checks and stores the answers.
 */
export type Raw = Record<string, string[]>;

/** What the app can show. A test on the website's side checks its client worksheets need nothing else. */
export const KINDS: readonly Item["kind"][] = ["text", "textarea", "rating", "choice", "checkboxes", "repeat", "info", "table"];

const given = (v: string[] | undefined) => (v ?? []).filter((x) => x.trim() !== "");

/** The website's conditionHolds, over what has been typed so far. */
export function shows(c: Condition | undefined, raw: Raw): boolean {
  if (!c) return true;
  const v = given(raw[c.field]);
  if (c.equals !== undefined) return v.length === 1 && v[0] === c.equals;
  if (c.includesAny) return v.some((x) => c.includesAny!.includes(x));
  return v.length > 0;
}

/** Ticks or unticks one box, keeping to an answer that can't go with any other. */
export function tick(now: string[], value: string, exclusive?: string): string[] {
  if (now.includes(value)) return now.filter((v) => v !== value);
  return value === exclusive ? [value] : [...now.filter((v) => v !== exclusive), value];
}

/** How many of a repeated group to show at first: every one that has something in it, and at least one. */
export function groupsIn(raw: Raw, id: string): number {
  const used = Object.keys(raw)
    .filter((k) => k.startsWith(`${id}.`) && given(raw[k]).length)
    .map((k) => Number(k.slice(id.length + 1).split(".")[0]) + 1);
  return Math.max(1, ...used);
}

export type Template = FormTemplate;

/** Whether what the website holds is what was sent. It trims answers and leaves out those to questions that no longer show. */
export function holds(there: Raw, was: Raw): boolean {
  const tidy = (v: string[] | undefined) => given(v).map((x) => x.replace(/\r\n/g, "\n").trim()).sort().join("\0");
  return Object.keys(there).every((k) => tidy(there[k]) === tidy(was[k]));
}
