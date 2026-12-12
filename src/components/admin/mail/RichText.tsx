"use client";

import * as React from "react";
import { NavIcon } from "../NavIcon";
import { followable, insertAtCursor, safeFragment, textFragment } from "./editor-dom";
import { MailIcon, type MailIconName } from "./MailIcon";

/**
 * A small formatted-text editor: the browser's own editing, with a toolbar.
 * The text lives in the page element, not in React, so typing stays quick;
 * `onChange` only says that something changed and `ref` reads it.
 */
export type RichTextHandle = { html: () => string; element: () => HTMLElement | null; focus: () => void };

const TOOLS: { command: string; icon: MailIconName; label: string; value?: string; keys?: string }[] = [
  { command: "bold", icon: "bold", label: "Bold", keys: "⌘B" },
  { command: "italic", icon: "italic", label: "Italic", keys: "⌘I" },
  { command: "underline", icon: "underline", label: "Underline", keys: "⌘U" },
  { command: "strikeThrough", icon: "strike", label: "Strikethrough" },
  { command: "insertUnorderedList", icon: "bullets", label: "Bulleted list" },
  { command: "insertOrderedList", icon: "numbers", label: "Numbered list" },
  { command: "formatBlock", value: "blockquote", icon: "quote", label: "Quote" },
];

export function RichText({
  ref,
  initialHtml,
  label,
  signature,
  autoFocus = false,
  disabled = false,
  onChange,
  onFiles,
  children,
}: {
  ref: React.Ref<RichTextHandle>;
  initialHtml: string;
  label: string;
  /** Added under the text in a part of its own, so it can be swapped. */
  signature?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  onChange: () => void;
  onFiles?: (files: File[]) => void;
  /** Extra buttons at the end of the toolbar. */
  children?: React.ReactNode;
}) {
  const root = React.useRef<HTMLDivElement>(null);
  const range = React.useRef<Range | null>(null);
  const [link, setLink] = React.useState<string | null>(null);
  const [badLink, setBadLink] = React.useState(false);
  const [on, setOn] = React.useState<Record<string, boolean>>({});

  React.useImperativeHandle(ref, () => ({
    html: () => root.current?.innerHTML ?? "",
    element: () => root.current,
    focus: () => root.current?.focus(),
  }));

  // Once, when it opens. After that the element belongs to the person typing.
  const start = React.useRef({ initialHtml, signature, autoFocus });
  React.useEffect(() => {
    const el = root.current;
    if (!el) return;
    const first = start.current;
    el.replaceChildren(safeFragment(first.initialHtml || "<div><br></div>"));
    if (first.signature) {
      const holder = document.createElement("div");
      holder.dataset.signature = "";
      holder.appendChild(safeFragment(first.signature));
      el.append(document.createElement("br"), holder);
    }
    document.execCommand("defaultParagraphSeparator", false, "div");
    if (first.autoFocus) {
      el.focus();
      window.getSelection()?.collapse(el.firstChild ?? el, 0);
    }
  }, []);

  const inside = () => {
    const s = window.getSelection();
    return s?.rangeCount && root.current?.contains(s.anchorNode) ? s.getRangeAt(0) : null;
  };
  const look = () => {
    if (!inside()) return;
    setOn(Object.fromEntries(TOOLS.filter((t) => !t.value).map((t) => [t.command, document.queryCommandState(t.command)])));
  };
  const use = (command: string, value?: string) => {
    root.current?.focus();
    document.execCommand("styleWithCSS", false, "false");
    if (value === "blockquote") {
      const node = window.getSelection()?.anchorNode;
      const quoted = (node instanceof Element ? node : node?.parentElement)?.closest("blockquote");
      document.execCommand(quoted && root.current?.contains(quoted) ? "outdent" : "formatBlock", false, "blockquote");
    } else document.execCommand(command, false, value);
    look();
    onChange();
  };
  const openLink = () => {
    range.current = inside()?.cloneRange() ?? null;
    const node = range.current?.startContainer;
    const existing = (node instanceof Element ? node : node?.parentElement)?.closest("a");
    setBadLink(false);
    setLink(existing?.getAttribute("href") ?? "");
  };
  const applyLink = () => {
    const href = followable(link ?? "");
    if (!href) {
      setBadLink(true);
      return;
    }
    const el = root.current!;
    el.focus();
    const s = window.getSelection();
    if (range.current && s) {
      s.removeAllRanges();
      s.addRange(range.current);
    }
    if (!s || s.isCollapsed) {
      const a = document.createElement("a");
      a.href = href;
      a.textContent = (link ?? "").trim();
      const f = document.createDocumentFragment();
      f.append(a, document.createTextNode(" "));
      insertAtCursor(el, f);
    } else document.execCommand("createLink", false, href);
    setLink(null);
    onChange();
  };

  return (
    <div className="mail-editor">
      <div
        ref={root}
        className="mail-editor-text"
        contentEditable={!disabled}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        onInput={onChange}
        onKeyUp={look}
        onMouseUp={look}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
            e.preventDefault();
            openLink();
          }
        }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          const html = e.clipboardData.getData("text/html");
          const text = e.clipboardData.getData("text/plain");
          if (files.length > 0 && !html && !text) {
            if (onFiles) {
              e.preventDefault();
              onFiles(files);
            }
            return;
          }
          e.preventDefault();
          insertAtCursor(e.currentTarget, html ? safeFragment(html) : textFragment(text));
          onChange();
        }}
        onDrop={(e) => {
          // Files are handled by the composer around this; dropped web content is not taken as it is.
          if (e.dataTransfer.files.length > 0) return;
          e.preventDefault();
          insertAtCursor(e.currentTarget, textFragment(e.dataTransfer.getData("text/plain")));
          onChange();
        }}
      />
      {link !== null && (
        <div className="mail-linkbar">
          <input
            type="text"
            inputMode="url"
            value={link}
            placeholder="https://"
            aria-label="Web address"
            aria-invalid={badLink}
            autoFocus
            onChange={(e) => {
              setLink(e.target.value);
              setBadLink(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
              if (e.key === "Escape") {
                e.stopPropagation();
                setLink(null);
              }
            }}
          />
          <button type="button" className="mail-btn" data-kind="main" onClick={applyLink}>
            Add link
          </button>
          <button type="button" className="mail-icon-btn" aria-label="Close" onClick={() => setLink(null)}>
            <NavIcon name="close" size={16} />
          </button>
          {badLink && <span role="alert">That isn&rsquo;t a web address.</span>}
        </div>
      )}
      <div className="mail-tools" role="toolbar" aria-label="Formatting">
        {TOOLS.map((t) => (
          // Pressing the mouse must not take the cursor out of the text.
          <button key={t.label} type="button" className="mail-icon-btn" aria-label={t.label} title={t.keys ? `${t.label} (${t.keys})` : t.label} aria-pressed={t.value ? undefined : !!on[t.command]} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => use(t.command, t.value)}>
            <MailIcon name={t.icon} size={16} />
          </button>
        ))}
        <button type="button" className="mail-icon-btn" aria-label="Link" title="Link (⌘K)" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={openLink}>
          <MailIcon name="link" size={16} />
        </button>
        <button type="button" className="mail-icon-btn" aria-label="Clear formatting" title="Clear formatting" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => use("removeFormat")}>
          <MailIcon name="clear" size={16} />
        </button>
        {children}
      </div>
    </div>
  );
}
