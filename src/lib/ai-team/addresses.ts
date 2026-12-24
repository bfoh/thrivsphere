import { hostOf, isTrustedHost } from "../blog-rules";

/**
 * Web addresses in what an AI employee writes for a person to read: a question, a proposed rule,
 * a finding's suggested wording, a summary, a note, its own account. None of these is shown as a
 * link, but a person may copy an address out of one or type it. So an address that leads away
 * from this website and the trusted list is refused where it is written, where the AI employee is
 * told and can take it out, and is not left to be hidden where it is shown.
 *
 * A blog draft has stricter rules of its own (tools/file-blog-draft.ts), because there a link is
 * really shown as one.
 */

/** This website. Written out here, as tools/public-pages.ts imports from the tools and this must not. */
const OWN_HOST = "thrivsphere.org";

/** Name endings that are common enough to give an address away with no "https://" or "www." in front. Ordinary words are left out. */
const ENDINGS = new Set(["com", "org", "net", "info", "biz", "io", "co", "uk", "app", "dev", "xyz", "online", "site", "shop", "link", "click", "top", "ai", "eu", "de", "fr", "ru", "cn", "test", "example", "invalid"]);

/** An address with a scheme or "www." in front. */
const MARKED = /(?:\b[a-z][a-z0-9+.-]{0,15}:\/\/|\bwww\.)[^\s<>"'`)\]]+/gi;
/** A bare name with dots in it, and whether a path follows. */
const BARE = /(?<![@\w.-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24}))(\/)?/gi;

const ownOrTrusted = (host: string) => host === OWN_HOST || host.endsWith(`.${OWN_HOST}`) || isTrustedHost(host);

/**
 * The first web address in a text that leads somewhere other than this website or a site on the
 * trusted list, as a few words to show the AI employee. Null when there is none.
 *
 * It finds an address written with "https://" or "www.", and a bare name such as example.com or
 * example.xyz/page. It cannot find one that is spelt out in words, and does not try to.
 */
export function strangeAddress(text: string, alreadyThere = ""): string | null {
  const given = alreadyThere.toLowerCase();
  const strange = (shown: string, host: string | null) => (host && ownOrTrusted(host)) || (shown.length > 3 && given.includes(shown.toLowerCase())) ? null : shown.slice(0, 80);

  for (const m of text.matchAll(MARKED)) {
    const raw = m[0].replace(/[.,;:!?]+$/, "");
    // Anything with a scheme that is not the web's, such as javascript: or data:, has no host here and is refused.
    const found = strange(raw, hostOf(/^www\./i.test(raw) ? `https://${raw}` : raw));
    if (found) return found;
  }
  for (const m of text.matchAll(BARE)) {
    const [, name, ending, path] = m;
    if (!path && !ENDINGS.has(ending.toLowerCase())) continue;
    const found = strange(name, name.toLowerCase().replace(/^www\./, ""));
    if (found) return found;
  }
  return null;
}

/** What the AI employee is told when what it wrote holds such an address. */
export const addressWords = (address: string) => `a web address (${address}) that is not this website's or on the trusted list`;
