import sanitizeHtml from "sanitize-html";

/**
 * One of our own public pages, reduced to the words on it. Pure.
 *
 * The page and policy checker reads what the service itself wrote. Anything a client or a reader
 * wrote is left out before the text goes anywhere: a public page marks such a part with the
 * attribute below, and everything inside a marked element is dropped here, whatever it holds.
 * So are scripts and styles, the menus, the page's header and footer, and forms.
 */

/** Marks words a client or a reader wrote, wherever a public page shows them: `data-written-by="clients"`. */
export const WRITTEN_BY = "data-written-by";

/** Left out whole, with everything inside them. */
const DROPPED = new Set(["script", "style", "noscript", "title", "nav", "header", "footer", "form", "svg", "iframe", "button", "select", "textarea", "dialog", "canvas", "video", "audio", "object", "embed"]);

/** Elements that end a line. Everything else that is left sits inside a sentence. */
const LINE = "address|article|aside|blockquote|body|br|caption|dd|details|div|dl|dt|fieldset|figcaption|figure|h[1-6]|head|hr|html|li|main|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul";

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** The few character codes a page's own markup uses, as the characters they stand for. */
const decoded = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (whole, code: string) => {
    if (code[0] !== "#") return NAMED[code.toLowerCase()] ?? whole;
    const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** What a page tells a search engine about itself: its title and its description. Both are public wording. */
function headWords(html: string): string[] {
  const title = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1];
  const meta = html.match(/<meta\b[^>]*\bname=["']description["'][^>]*>/i)?.[0];
  const description = meta?.match(/\bcontent=("([^"]*)"|'([^']*)')/i);
  return [
    ...(title ? [`Page title, as search engines show it: ${oneLine(decoded(title))}`] : []),
    ...(description ? [`Description, as search engines show it: ${oneLine(decoded(description[2] ?? description[3] ?? ""))}`] : []),
  ];
}

/**
 * The words on a page, one line for each block of text. `cut` says the page was longer than
 * `most` characters and the rest was left off.
 */
export function pageText(html: string, most = Infinity): { text: string; cut: boolean } {
  // Every tag is let through this first pass, so that the filter sees each element as it closes and
  // can drop it whole. The output is well-formed: any "<" left in it starts a real tag.
  const kept = sanitizeHtml(html, {
    allowedTags: false,
    allowedAttributes: false,
    allowVulnerableTags: true,
    // Decoration that a screen reader is told to skip (a watermark, an icon) is not the page's wording either.
    exclusiveFilter: (frame) => DROPPED.has(frame.tag) || Object.hasOwn(frame.attribs, WRITTEN_BY) || frame.attribs["aria-hidden"] === "true",
  });
  const lines = kept
    .replace(new RegExp(`</?(?:${LINE})\\b[^>]*>`, "gi"), "\n")
    // Words in neighbouring spans are separate words on the page, whatever the markup between them. So are links set side by side.
    .replace(/<\/?span\b[^>]*>/gi, " ")
    .replace(/<\/a>(?=<)/gi, " ")
    .replace(/<[^>]*>/g, "")
    .split("\n")
    .map((line) => oneLine(decoded(line)))
    .filter(Boolean);
  const text = [...headWords(html), ...lines].join("\n");
  return text.length > most ? { text: text.slice(0, most), cut: true } : { text, cut: false };
}
