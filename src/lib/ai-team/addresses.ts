import { isTrustedHost } from "../blog-rules";

/**
 * Web addresses in what an AI employee writes for a person to read: a question, a proposed rule,
 * a finding's suggested wording, a summary, a note, its own account. None of these is shown as a
 * link, but a person may copy an address out of one or type it. So an address that leads away
 * from this website and the trusted list is refused where it is written, where the AI employee is
 * told and can take it out, and is not left to be hidden where it is shown.
 *
 * A blog draft has stricter rules of its own (tools/file-blog-draft.ts), because there a link is
 * really shown as one.
 *
 * What counts as an address is anything a browser would take as one: a name with a scheme in
 * front, a name with dots in it that ends in letters, and four numbers with dots between them.
 * No list of name endings is kept, because any such list is out of date the day it is written.
 * The price is that a full stop with no space after it reads as an address ("ends.Then"), which
 * the AI employee is told and can put right.
 *
 * It cannot find an address that is spelt out in words ("example dot com"), and does not try to.
 *
 * The text is read once, a word at a time, with no pattern that can be made to run slowly.
 */

/** This website. Written out here, as tools/public-pages.ts imports from the tools and this must not. */
const OWN_HOST = "thrivsphere.org";

/** Endings of file names that are not also the ending of any website's name. (.zip, .mov, .md and .sh are, so they are not here.) */
const FILE_ENDINGS = new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "png", "jpg", "jpeg", "gif", "svg", "webp", "txt", "csv", "json", "html", "htm", "js", "ts", "css", "wav"]);

/** Schemes that make an address even with no "//" after them. Only the first two are the web's. */
const SCHEMES = new Set(["http", "https", "ftp", "file", "javascript", "data", "vbscript"]);

/** Characters that cannot be seen and that a browser drops from an address, or that only steer how text is laid out. */
const UNSEEN = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;
/** Characters a browser reads as the dot in a name. */
const OTHER_DOTS = /[\u3002\uFF0E\uFF61\u2024]/g;
/** A reference to one of the system's totals. A value takes its place when a person reads it, so a digit stands in for it here. */
const REFERENCE = /\{\{[^{}]{0,120}\}\}/g;
/** Marks that are not shown where text is laid out as markdown, so that a name can be written in pieces around them. */
const MARKUP = /[*_~`]+/g;

const HOST_CHAR = /[\p{L}\p{N}.-]/u;
const SCHEME_CHAR = /[a-z0-9+.-]/i;
const LETTERS = /^\p{L}{2,24}$/u;
const NUMBER = /^\d{1,3}$/;
/** What follows a name when the address goes on: a path, a query, a part of the page, or a port. */
const GOES_ON = /^(?:[/?#]|:\d)/;
/** In what follows the name: a second address to be sent on to, a name to sign in with, or a backslash, plain or encoded. */
const SENDS_ON = /\/\/|\\|@|%2f%2f|%2f\/|\/%2f|%5c|%40/i;
const CLOSING = /[.,;:!?'"’”)\]}>*_~`]+$/;

const isOwn = (host: string) => host === OWN_HOST || host.endsWith(`.${OWN_HOST}`);
const ownOrTrusted = (host: string) => isOwn(host) || isTrustedHost(host);

/** The text as a browser, or a person copying from it, would take it. */
const asRead = (text: string) => text.normalize("NFKC").replace(UNSEEN, "").replace(OTHER_DOTS, ".").replace(REFERENCE, "0");

type Address = {
  /** As it was written, for showing to the AI employee. */
  shown: string;
  /** The name and what follows it, for telling whether two are the same address. */
  key: string;
  /** It leads to this website or a site on the trusted list, and nowhere on from there. */
  ok: boolean;
  /** It leads to this website, and nowhere on from there. */
  own: boolean;
};

/** Whether a run of name characters is a website's name or a numbered address, and not a word, a number or a file. */
function isName(name: string): boolean {
  const labels = name.split(".");
  if (labels.length < 2 || labels.some((label) => !label)) return false;
  if (labels.length === 4 && labels.every((label) => NUMBER.test(label) && Number(label) <= 255)) return true;
  const ending = labels[labels.length - 1].toLowerCase();
  if (ending.startsWith("xn--")) return true;
  return LETTERS.test(ending) && !FILE_ENDINGS.has(ending);
}

/** One address: its name, what follows, and whether it stays on this website or the trusted list. */
function address(shown: string, name: string, after: string, web = true): Address {
  const host = name.toLowerCase();
  const rest = after.replace(CLOSING, "");
  const stays = web && !SENDS_ON.test(rest);
  return { shown: shown.replace(CLOSING, ""), key: `${host.replace(/^www\./, "")}${rest}`, ok: stays && ownOrTrusted(host), own: stays && isOwn(host) };
}

/** Every address in one run of characters with no space in it. */
function inWord(word: string, out: Address[]): void {
  const trick = /[@\\]/.test(word);
  let at = 0;
  while (at < word.length) {
    // The next thing that could begin an address: a colon with a scheme before it, or a name character.
    const colon = word.indexOf(":", at);
    let schemeFrom = colon;
    while (schemeFrom > at && colon - schemeFrom < 16 && SCHEME_CHAR.test(word[schemeFrom - 1])) schemeFrom--;
    const scheme = colon < 0 ? "" : word.slice(schemeFrom, colon).toLowerCase();
    const slashes = colon >= 0 && (word.startsWith("//", colon + 1) || word.startsWith("\\\\", colon + 1) || word.startsWith("/\\", colon + 1) || word.startsWith("\\/", colon + 1));

    if (colon >= 0 && scheme && (slashes || (SCHEMES.has(scheme) && colon + 1 < word.length))) {
      // Names before the scheme, in the same word, are looked at first.
      names(word.slice(at, schemeFrom), out);
      let from = colon + 1;
      while (from < word.length && (word[from] === "/" || word[from] === "\\")) from++;
      let to = from;
      while (to < word.length && HOST_CHAR.test(word[to])) to++;
      const name = word.slice(from, to).replace(/[.-]+$/, "");
      const web = scheme === "http" || scheme === "https";
      const goesOn = GOES_ON.test(word.slice(to));
      // A name to sign in with, or a backslash, anywhere in the word: a browser may take what follows it as the real name.
      const tricked = trick;
      if (tricked || goesOn || !web || !name) {
        // The whole of the rest of the word belongs to it.
        const found = address(word.slice(schemeFrom), name, word.slice(to), web && !tricked && !!name);
        out.push(tricked || !name ? { ...found, ok: false, own: false } : found);
        return;
      }
      out.push(address(word.slice(schemeFrom, to), name, ""));
      at = to;
      continue;
    }

    // No scheme at this colon, or no colon at all: read names up to it, and go on after it.
    const upTo = colon < 0 ? word.length : colon + 1;
    if (names(word.slice(at), out, upTo - at)) return;
    at = upTo;
  }
}

/**
 * Names written with no scheme, in a piece of a word. `limit` is how much of the piece to start
 * names in: what lies beyond it is there only so that a name's port or path can be read.
 * Returns true when an address took the rest of the word with it.
 */
function names(piece: string, out: Address[], limit = piece.length): boolean {
  let at = 0;
  while (at < limit) {
    if (!HOST_CHAR.test(piece[at])) {
      at++;
      continue;
    }
    let to = at;
    while (to < piece.length && HOST_CHAR.test(piece[to])) to++;
    // Two dots together end one name and may begin another.
    for (const part of spans(piece, at, to)) {
      const name = piece.slice(part.from, part.to);
      if (!isName(name)) continue;
      const last = part.to === to || /^[.-]*$/.test(piece.slice(part.to, to));
      const after = last ? piece.slice(to) : "";
      if (last && GOES_ON.test(after)) {
        out.push(address(piece.slice(part.from), name, after));
        return true;
      }
      out.push(address(name, name, ""));
    }
    at = to;
  }
  return false;
}

/** A run of name characters as the names in it: split where two dots meet, with dots and hyphens trimmed from each end. */
function spans(piece: string, from: number, to: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let start = from;
  for (let i = from; i <= to; i++) {
    const breaks = i === to || (piece[i] === "." && piece[i + 1] === ".");
    if (!breaks) continue;
    let a = start;
    let b = i;
    while (a < b && (piece[a] === "." || piece[a] === "-")) a++;
    while (b > a && (piece[b - 1] === "." || piece[b - 1] === "-")) b--;
    if (b > a) out.push({ from: a, to: b });
    start = i + 1;
  }
  return out;
}

/** Every web address in a text, in the order they are written. */
function addressesIn(text: string): Address[] {
  const out: Address[] = [];
  for (const word of text.split(/\s+/)) if (word) inWord(word, out);
  return out;
}

/**
 * The first web address in a text that leads somewhere other than this website or a site on the
 * trusted list, as a few words to show the AI employee. Null when there is none.
 *
 * `alreadyThere` is text a person already reads, such as the passage of a page that a suggested
 * wording replaces: an address that stands there, written the same way, may be kept.
 */
export function strangeAddress(text: string, alreadyThere = ""): string | null {
  const kept = new Set(alreadyThere ? addressesIn(asRead(alreadyThere)).map((a) => a.key) : []);
  const read = asRead(text);
  const squeezed = read.replace(MARKUP, "");
  for (const version of squeezed === read ? [read] : [read, squeezed]) {
    const found = addressesIn(version).find((a) => !a.ok && !kept.has(a.key));
    if (found) return found.shown.slice(0, 80);
  }
  return null;
}

/**
 * The first web address in a text that is not this website's own. For words that go out in public
 * under the business's name, such as the script of a video: there even a trusted site is somewhere
 * else to send a viewer. Null when there is none.
 */
export function addressElsewhere(text: string): string | null {
  const read = asRead(text);
  const squeezed = read.replace(MARKUP, "");
  for (const version of squeezed === read ? [read] : [read, squeezed]) {
    const found = addressesIn(version).find((a) => !a.own);
    if (found) return found.shown.slice(0, 80);
  }
  return null;
}

/** What the AI employee is told when what it wrote holds such an address. */
export const addressWords = (address: string) => `a web address (${address}) that is not this website's or on the trusted list`;

const strangeIn = (word: string) => {
  const found: Address[] = [];
  inWord(word, found);
  return found.some((a) => !a.ok);
};

/**
 * What an AI employee wrote, as it is shown to a person where the system did not refuse it,
 * because no person was meant to act on it: what it wrote between its steps, and what it sent in a
 * step. Every word that holds an address leading away from this website and the trusted list is
 * replaced. A reference to one of the system's totals is left as it was written.
 */
export function hideStrangeAddresses(text: string): string {
  return text
    .normalize("NFKC")
    .replace(UNSEEN, "")
    .replace(OTHER_DOTS, ".")
    .split(/(\{\{[^{}]{0,120}\}\}|\s+)/)
    .map((piece, i) => (i % 2 === 0 && piece && (strangeIn(piece) || strangeIn(piece.replace(MARKUP, ""))) ? "[web address hidden]" : piece))
    .join("");
}
