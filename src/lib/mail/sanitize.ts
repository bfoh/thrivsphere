import sanitizeHtml, { type IOptions } from "sanitize-html";

/**
 * Making email HTML safe. Email is written by strangers, so this is an
 * allow-list: anything not named here is dropped, scripts and their contents
 * included.
 *
 * It is the first of three layers. The result is shown in a frame that cannot
 * run scripts (`emailDocument`), under a policy that can't load anything but
 * our own images.
 */

const CSS_VALUE = [/^(?!.*(?:url\s*\(|expression|javascript:|@import|\\|\/\*)).{1,200}$/i];
const STYLE_NAMES = [
  "color", "background-color", "background", "font", "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing",
  "text-align", "text-decoration", "text-transform", "text-indent", "vertical-align", "white-space", "word-break", "overflow-wrap", "direction",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border", "border-top", "border-right", "border-bottom", "border-left", "border-color", "border-style", "border-width", "border-radius", "border-collapse", "border-spacing",
  "width", "max-width", "min-width", "height", "max-height", "display", "list-style-type", "table-layout",
];
const STYLES = Object.fromEntries(STYLE_NAMES.map((n) => [n, CSS_VALUE]));

const READING_TAGS = [
  "a", "abbr", "address", "b", "big", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup", "dd", "del", "div", "dl", "dt", "em", "font",
  "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "kbd", "li", "ol", "p", "pre", "q", "s", "small", "span", "strike", "strong", "sub", "sup",
  "table", "tbody", "td", "tfoot", "th", "thead", "tr", "tt", "u", "ul",
];

/** A link a person may follow. Anything else loses its address but keeps its words. */
export function safeHref(raw: string | undefined): string | null {
  const value = (raw ?? "").replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028\u2029\ufeff]+/g, (m) => (m.includes(" ") ? " " : "")).trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:", "tel:"].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

export type ImageResolver = {
  /**
   * A picture on the web. "hold" leaves the picture out but keeps where to get
   * it, so it loads only if the reader asks. "use" puts it straight in.
   */
  remote: (url: string) => { hold?: string; use?: string } | null;
  /** A picture sent inside the email: its new address, or null to fill it in later. */
  inline: (cid: string) => string | null;
};

export type CleanEmail = { html: string; remoteImages: number; cids: string[] };

export function cleanEmailHtml(raw: string, images: ImageResolver): CleanEmail {
  let remoteImages = 0;
  const cids: string[] = [];
  const options: IOptions = {
    allowedTags: READING_TAGS,
    // "discard" drops the tag and keeps its words; these lose their contents too.
    disallowedTagsMode: "discard",
    nonTextTags: ["script", "style", "textarea", "option", "noscript", "title", "template", "xmp", "noembed", "noframes", "svg", "math", "iframe", "object", "select"],
    allowedAttributes: {
      "*": ["style", "align", "valign", "dir", "lang"],
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "width", "height", "data-blocked", "data-src", "data-cid"],
      table: ["width", "cellpadding", "cellspacing", "border", "bgcolor"],
      td: ["width", "height", "colspan", "rowspan", "bgcolor"],
      th: ["width", "height", "colspan", "rowspan", "bgcolor"],
      tr: ["bgcolor"],
      col: ["span", "width"],
      colgroup: ["span", "width"],
      font: ["color", "face", "size"],
      ol: ["start", "type"],
    },
    allowedStyles: { "*": STYLES },
    allowedSchemes: ["http", "https", "mailto", "tel", "data"],
    allowedSchemesByTag: { a: ["http", "https", "mailto", "tel"], img: ["data", "http", "https"] },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = safeHref(attribs.href);
        return {
          tagName,
          attribs: {
            ...(attribs.style ? { style: attribs.style } : {}),
            // The real destination shows on hover, whatever the words claim.
            ...(href ? { href, title: href.slice(0, 300), target: "_blank", rel: "noopener noreferrer nofollow" } : {}),
          },
        };
      },
      img: (tagName, attribs) => {
        const src = (attribs.src ?? "").trim();
        const kept = { alt: attribs.alt ?? "", ...pick(attribs, ["width", "height", "style"]) };
        if (/^cid:/i.test(src)) {
          const cid = decodeCid(src.slice(4));
          cids.push(cid);
          const resolved = images.inline(cid);
          return { tagName, attribs: resolved ? { ...kept, src: resolved } : { ...kept, "data-blocked": "inline", "data-cid": cid } };
        }
        if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(src)) return { tagName, attribs: { ...kept, src } };
        if (/^(?:https?:)?\/\//i.test(src)) {
          remoteImages++;
          const resolved = images.remote(src.startsWith("//") ? `https:${src}` : src);
          if (resolved?.use) return { tagName, attribs: { ...kept, src: resolved.use } };
          return { tagName, attribs: { ...kept, "data-blocked": "remote", ...(resolved?.hold ? { "data-src": resolved.hold } : {}) } };
        }
        return { tagName, attribs: kept };
      },
    },
    // Our own image addresses have no scheme, which is allowed; nothing else does.
    allowedSchemesAppliedToAttributes: ["href", "src", "cite"],
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src && !frame.attribs["data-blocked"],
  };
  return { html: sanitizeHtml(raw, options), remoteImages, cids: [...new Set(cids)] };
}

function pick(from: Record<string, string>, names: string[]): Record<string, string> {
  return Object.fromEntries(names.filter((n) => from[n] !== undefined).map((n) => [n, from[n]]));
}

export function decodeCid(value: string): string {
  let v = value.trim();
  try {
    v = decodeURIComponent(v);
  } catch {}
  return v.replace(/^<|>$/g, "");
}

// ── What staff write ─────────────────────────────────────────────────────────

/** The formatting the composer offers, and nothing else. Also used on saved signatures and on drafts opened again. */
export function cleanComposedHtml(raw: string): string {
  return sanitizeHtml(raw, {
    allowedTags: ["p", "div", "br", "b", "strong", "i", "em", "u", "s", "strike", "a", "ul", "ol", "li", "blockquote", "h2", "h3", "span", "hr"],
    allowedAttributes: { a: ["href", "target", "rel"] },
    nonTextTags: ["script", "style", "textarea", "option", "noscript", "title", "template", "xmp", "noembed", "noframes", "svg", "math", "iframe", "object", "select"],
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = safeHref(attribs.href);
        return { tagName, attribs: href ? { href, target: "_blank", rel: "noopener noreferrer" } : ({} as Record<string, string>) };
      },
    },
  }).trim();
}

// ── Words ────────────────────────────────────────────────────────────────────

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** A plain-text email as HTML: escaped, with its web addresses made into links. */
export function plainTextToHtml(text: string): string {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/g);
  const html = parts
    .map((part, i) => {
      if (i % 2 === 0) return escapeHtml(part);
      const url = part.replace(/[.,;:!?)\]]+$/, "");
      const href = safeHref(url);
      if (!href) return escapeHtml(part);
      return `<a href="${escapeHtml(href)}" title="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(url)}</a>${escapeHtml(part.slice(url.length))}`;
    })
    .join("");
  return `<div style="white-space:pre-wrap;overflow-wrap:anywhere">${html}</div>`;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

/** The plain-text half of an email we send. */
export function htmlToText(html: string): string {
  const marked = html
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, words: string) => {
      const plain = words.replace(/<[^>]+>/g, "").trim();
      const target = href.replace(/^mailto:/i, "");
      return plain === target || plain === href ? plain : `${plain} (${target})`;
    })
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(?:br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(?:p|div|h[1-6]|blockquote|ul|ol|tr|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ");
  return sanitizeHtml(marked, { allowedTags: [], allowedAttributes: {} })
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e])
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── The frame ────────────────────────────────────────────────────────────────

/**
 * The whole page shown in the reading frame. It has its own policy on top of
 * the site's: no scripts, no forms, no fonts, no frames, and pictures only
 * from us.
 */
export function emailDocument(body: string): string {
  const policy = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">` +
    `<meta name="referrer" content="no-referrer"><style>` +
    `html,body{margin:0;padding:0;background:#fff;color:#1d2b3c}` +
    `body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-wrap:anywhere;padding:2px 1px 8px}` +
    `img{max-width:100%!important;height:auto}table{max-width:100%}pre{white-space:pre-wrap}a{color:#235f5f}` +
    `blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #d3cdc2;color:#566579}` +
    `img[data-blocked]{display:inline-block;min-width:24px;min-height:24px;background:#f1efe9;border:1px dashed #d3cdc2;border-radius:4px;font-size:12px;color:#566579}` +
    `</style></head><body>${body}</body></html>`
  );
}
