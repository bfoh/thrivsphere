"use client";

import { useEffect, useRef } from "react";

/** For a strip of tabs that scrolls sideways on a phone: brings the current one into view, without moving the page. */
export function useCurrentTabInView(path: string) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tab) return;
    const [box, at] = [nav.getBoundingClientRect(), tab.getBoundingClientRect()];
    nav.scrollLeft += at.left + at.width / 2 - (box.left + box.width / 2);
  }, [path]);
  return strip;
}
