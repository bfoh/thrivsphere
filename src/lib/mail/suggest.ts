import { formatPerson, parseRecipients, type Person } from "./recipients";

/** Choosing who to suggest while someone types an address. Runs in the browser. */

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** `people` come most recent first, and stay that way among equally good matches. */
export function suggest(people: Person[], typed: string, skip: Set<string> = new Set(), max = 6): Person[] {
  const q = plain(typed.trim().replace(/^["<]+/, ""));
  if (!q) return [];
  const good: Person[] = [];
  const fair: Person[] = [];
  for (const p of people) {
    if (skip.has(p.address)) continue;
    const name = plain(p.name);
    const starts = p.address.startsWith(q) || name.startsWith(q) || `${name} ${p.address}`.split(/[\s.@_,"'()-]+/).some((w) => w.startsWith(q));
    if (starts) good.push(p);
    else if (q.length > 1 && (p.address.includes(q) || name.includes(q))) fair.push(p);
  }
  const found = [...good, ...fair].slice(0, max);
  // Nothing to offer once the only match has been typed out in full.
  return found.length === 1 && found[0].address === q ? [] : found;
}

/** The address being typed: the stretch around the cursor, between the separators `parseRecipients` uses. */
export function pieceAt(text: string, cursor: number): { start: number; end: number; typed: string } {
  let start = 0;
  let quoted = false;
  let angled = false;
  let end = text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    if (ch === "<") angled = true;
    if (ch === ">") angled = false;
    if (quoted || angled || !/[,;\n]/.test(ch)) continue;
    if (i < cursor) start = i + 1;
    else {
      end = i;
      break;
    }
  }
  return { start, end, typed: text.slice(start, Math.max(start, Math.min(cursor, end))).trim() };
}

/** The field with that stretch replaced by the person chosen, ready for the next one. */
export function choose(text: string, cursor: number, person: Person): { text: string; cursor: number } {
  const { start, end } = pieceAt(text, cursor);
  const before = text.slice(0, start);
  const after = text.slice(end).replace(/^[,;\s]+/, "");
  const head = `${before}${before && !/\s$/.test(before) ? " " : ""}${formatPerson(person)}, `;
  return { text: head + after, cursor: head.length };
}

/** Everyone already in a field, so they aren't offered twice. */
export const alreadyIn = (...fields: string[]) => new Set(fields.flatMap((f) => parseRecipients(f).people.map((p) => p.address)));
