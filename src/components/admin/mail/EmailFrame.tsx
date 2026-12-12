"use client";

import * as React from "react";

/**
 * Shows one cleaned email. The frame may not run scripts or send forms, and
 * has a policy of its own on top of that (see `emailDocument`). It shares our
 * origin only so this component can measure it and fill in pictures; with
 * scripts off, nothing inside can use that.
 */
export function EmailFrame({
  html,
  title,
  showRemote,
  inline,
}: {
  html: string;
  title: string;
  showRemote: boolean;
  /** Pictures sent inside the email, by the name the email gives them. */
  inline: Record<string, string> | null;
}) {
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = React.useState(120);
  const [loaded, setLoaded] = React.useState(0);

  React.useEffect(() => {
    const body = frame.current?.contentDocument?.body;
    if (!loaded || !body) return;
    const measure = () => setHeight(Math.min(60_000, Math.max(40, Math.ceil(body.getBoundingClientRect().height) + (body.scrollWidth > body.clientWidth ? 18 : 2))));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(body);
    return () => watch.disconnect();
  }, [loaded]);

  React.useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!loaded || !doc) return;
    if (showRemote) {
      doc.querySelectorAll<HTMLImageElement>('img[data-blocked="remote"][data-src]').forEach((img) => {
        // Only ever an address on this site, signed by our server.
        if (img.dataset.src?.startsWith("/api/admin/mail/image?")) img.src = img.dataset.src;
        img.removeAttribute("data-blocked");
      });
    }
    if (inline) {
      doc.querySelectorAll<HTMLImageElement>('img[data-blocked="inline"][data-cid]').forEach((img) => {
        const data = inline[img.dataset.cid ?? ""];
        if (!data?.startsWith("data:image/")) return;
        img.src = data;
        img.removeAttribute("data-blocked");
      });
    }
  }, [loaded, showRemote, inline]);

  return (
    <iframe
      ref={frame}
      className="mail-frame"
      title={title}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={html}
      style={{ height }}
      onLoad={() => setLoaded((n) => n + 1)}
    />
  );
}
