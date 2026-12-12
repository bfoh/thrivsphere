"use client";

import { CARD_STYLES, LOGO, cardPart } from "@/lib/mail/signature-card";

/**
 * Putting formatted text into the editor safely. HTML (a paste, a saved
 * signature, a draft from Lark) is read by an inert parser and rebuilt from
 * an allow-list, node by node, so nothing from it is ever run or kept as is.
 * The server cleans it again before anything is saved or sent.
 */
const KEEP: Record<string, string> = {
  P: "p", DIV: "div", BR: "br", B: "b", STRONG: "b", I: "i", EM: "i", U: "u", S: "s", STRIKE: "s", DEL: "s", A: "a", UL: "ul", OL: "ol", LI: "li", BLOCKQUOTE: "blockquote",
  H1: "h2", H2: "h2", H3: "h3", H4: "h3", H5: "h3", H6: "h3", HR: "hr",
  // Tables and their like lose the grid but keep their lines.
  TR: "div", SECTION: "div", ARTICLE: "div", HEADER: "div", FOOTER: "div", PRE: "div", ADDRESS: "div",
};
const DROP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH", "TITLE", "HEAD", "META", "LINK", "BASE", "FORM", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "IMG", "VIDEO", "AUDIO", "CANVAS"]);

export function followable(raw: string): string | null {
  const value = raw.trim();
  const guess = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value) ? `mailto:${value}` : `https://${value}`;
  try {
    const url = new URL(guess);
    if (url.protocol === "mailto:" || url.protocol === "tel:") return url.href;
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") ? url.href : null;
  } catch {
    return null;
  }
}

function copy(from: Node, to: Node, depth: number) {
  for (const node of Array.from(from.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      to.appendChild(document.createTextNode(node.textContent ?? ""));
      continue;
    }
    if (!(node instanceof Element) && node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    // The one picture allowed in: our own logo, in the standard signature.
    if (tag === "IMG" && el.getAttribute("src") === LOGO.src) {
      const logo = document.createElement("img");
      Object.entries(LOGO).forEach(([k, v]) => logo.setAttribute(k, v));
      to.appendChild(logo);
      continue;
    }
    if (DROP.has(tag) || depth > 60) continue;
    const part = cardPart(tag, el.getAttribute("data-card"));
    const name = part ? tag.toLowerCase() : KEEP[tag];
    if (!name) {
      copy(el, to, depth + 1);
      if (tag === "TD" || tag === "TH") to.appendChild(document.createTextNode(" "));
      continue;
    }
    const made = document.createElement(name);
    if (name === "a") {
      const href = followable(el.getAttribute("href") ?? "");
      if (href) made.setAttribute("href", href);
    }
    if (part) {
      made.setAttribute("data-card", part);
      if (CARD_STYLES[part]) made.setAttribute("style", CARD_STYLES[part]);
    }
    copy(el, made, depth + 1);
    to.appendChild(made);
  }
}

export function safeFragment(html: string): DocumentFragment {
  const out = document.createDocumentFragment();
  copy(new DOMParser().parseFromString(html, "text/html").body, out, 0);
  return out;
}

export function textFragment(text: string): DocumentFragment {
  const out = document.createDocumentFragment();
  text.replace(/\r\n?/g, "\n").split("\n").forEach((line, i) => {
    if (i > 0) out.appendChild(document.createElement("br"));
    if (line) out.appendChild(document.createTextNode(line));
  });
  return out;
}

/** Puts something where the cursor is, keeping the browser's own undo where it can. */
export function insertAtCursor(root: HTMLElement, fragment: DocumentFragment) {
  root.focus();
  const holder = document.createElement("div");
  holder.appendChild(fragment);
  // Built from the allow-list above, so this is our own markup being written back out.
  if (document.execCommand("insertHTML", false, holder.innerHTML)) return;
  const selection = window.getSelection();
  if (selection?.rangeCount && root.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0);
    range.deleteContents();
    range.insertNode(safeFragment(holder.innerHTML));
    range.collapse(false);
  } else root.appendChild(safeFragment(holder.innerHTML));
}

export const isBlank = (root: HTMLElement) => !root.textContent?.replace(/​/g, "").trim();
