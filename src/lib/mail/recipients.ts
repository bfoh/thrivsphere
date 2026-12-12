/** Addresses on an email we send. Shared by the browser and the server, so both agree. */
export type Person = { address: string; name: string };

export const MAX_RECIPIENTS = 500;
const ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export const isAddress = (v: string) => v.length <= 254 && ADDRESS.test(v) && !v.includes("..");

/** Control characters end a header line early, which is how headers are injected. */
export const hasControl = (v: string) => /[\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(v);

/** "Ann Lee <ann@example.org>, bob@example.org": commas, semicolons and new lines all separate. */
export function parseRecipients(text: string): { people: Person[]; invalid: string[] } {
  const people: Person[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const piece of split(text)) {
    const m = /^(?:"?([^"<>]*)"?\s*)?<([^<>\s]+)>$/.exec(piece);
    const address = (m ? m[2] : piece).trim().toLowerCase();
    const name = (m?.[1] ?? "").trim();
    if (!isAddress(address) || hasControl(name)) invalid.push(piece);
    else if (!seen.has(address)) {
      seen.add(address);
      people.push({ address, name });
    }
  }
  return { people, invalid };
}

function split(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  let angled = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    if (ch === "<") angled = true;
    if (ch === ">") angled = false;
    if (!quoted && !angled && /[,;\n]/.test(ch)) {
      out.push(current);
      current = "";
    } else current += ch;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

export const formatPerson = (p: Person) => (p.name && p.name.toLowerCase() !== p.address ? `${/[",;<>@]/.test(p.name) ? `"${p.name.replace(/"/g, "")}"` : p.name} <${p.address}>` : p.address);

// ── Replies ──────────────────────────────────────────────────────────────────

export type Original = { from: Person | null; replyTo: Person[]; to: Person[]; cc: Person[] };

const unique = (list: Person[], not: Set<string>) => {
  const seen = new Set(not);
  return list.filter((p) => isAddress(p.address) && !seen.has(p.address) && seen.add(p.address));
};

/** Who a reply goes to. Our own addresses are left out, unless the email was one we sent. */
export function replyRecipients(original: Original, mine: string[], all: boolean): { to: Person[]; cc: Person[] } {
  const own = new Set(mine.map((a) => a.toLowerCase()));
  const sentByUs = !!original.from && own.has(original.from.address);
  const senders = sentByUs ? original.to : original.replyTo.length > 0 ? original.replyTo : original.from ? [original.from] : [];
  let to = unique(senders, own);
  // Writing to yourself is the one time your own address belongs there.
  if (to.length === 0 && senders.length > 0) to = unique(senders, new Set());
  if (!all) return { to, cc: [] };
  const others = sentByUs ? original.cc : [...original.to, ...original.cc];
  return { to, cc: unique(others, new Set([...own, ...to.map((p) => p.address)])) };
}

const PREFIX = { re: /^(?:re|aw|sv|antw)\s*(?:\[\d+\])?\s*:\s*/i, fwd: /^(?:fwd?|wg|tr)\s*:\s*/i };

export function replySubject(subject: string): string {
  return PREFIX.re.test(subject) ? subject : `Re: ${subject}`;
}
export function forwardSubject(subject: string): string {
  return PREFIX.fwd.test(subject) ? subject : `Fwd: ${subject}`;
}
