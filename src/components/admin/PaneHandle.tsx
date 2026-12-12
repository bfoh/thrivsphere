"use client";

import * as React from "react";
import { PANES, PANES_COOKIE, clampPane, readPanes, writePanes, type PaneName, type Panes } from "@/lib/admin-panes";

export function savePanes(change: Partial<Panes>) {
  const now = document.cookie.split("; ").find((c) => c.startsWith(`${PANES_COOKIE}=`))?.slice(PANES_COOKIE.length + 1);
  const value = encodeURIComponent(writePanes({ ...readPanes(now && decodeURIComponent(now)), ...change }));
  document.cookie = `${PANES_COOKIE}=${value}; path=/admin; max-age=31536000; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
}

/**
 * The line between two panes. Drag it, use the arrow keys, or double-click to
 * go back to the usual size. `width` is the pane on its left.
 */
export function PaneHandle({ name, label, width, onWidth }: { name: PaneName; label: string; width: number; onWidth: (width: number) => void }) {
  const [dragging, setDragging] = React.useState(false);
  const from = React.useRef({ x: 0, width: 0 });
  const set = (next: number, done: boolean) => {
    const w = clampPane(name, next);
    onWidth(w);
    if (done) savePanes({ [name]: w });
  };
  const stop = (e: React.PointerEvent) => {
    if (!dragging) return;
    setDragging(false);
    set(from.current.width + e.clientX - from.current.x, true);
  };
  return (
    <div
      className="adm-pane-handle no-print"
      data-dragging={dragging}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={PANES[name].min}
      aria-valuemax={PANES[name].max}
      tabIndex={0}
      title="Drag to resize. Double-click for the usual size."
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        // Where it really is: a narrow window can hold a pane smaller than its set width.
        const pane = e.currentTarget.parentElement!.getBoundingClientRect().width;
        from.current = { x: e.clientX, width: pane };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus({ preventScroll: true });
        setDragging(true);
      }}
      onPointerMove={(e) => dragging && set(from.current.width + e.clientX - from.current.x, false)}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => set(PANES[name].start, true)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        const to = { ArrowLeft: width - step, ArrowRight: width + step, Home: PANES[name].min, End: PANES[name].max }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        set(to, true);
      }}
    />
  );
}
