"use client";

import * as React from "react";
import type { StatusView } from "@/lib/mail/types";
import { mailApi, statusPath } from "./api";

const EVENT = "thrivesphere:unread-mail";
const EVERY_MS = 2 * 60_000;

/** The mail pages keep their own count; this passes it to the menu. */
export function announceUnread(total: number) {
  window.dispatchEvent(new CustomEvent<number>(EVENT, { detail: total }));
}

/**
 * The menu's unread count, kept fresh while someone works elsewhere in the
 * back office. Null when the person has no mail. Only asks while the tab is
 * being looked at, and the answer comes from our own records, not Lark.
 */
export function useUnreadMail(initial: number | null): number {
  const [live, setLive] = React.useState<{ from: number | null; total: number } | null>(null);
  const on = initial !== null;
  React.useEffect(() => {
    if (!on) return;
    const heard = (e: Event) => setLive({ from: initial, total: (e as CustomEvent<number>).detail });
    const check = () => {
      if (document.visibilityState !== "visible" || window.location.pathname === "/admin/mail") return;
      mailApi<StatusView>(statusPath).then(
        (s) => setLive({ from: initial, total: s.mailboxes.reduce((n, m) => n + m.unread, 0) }),
        () => {}
      );
    };
    const timer = window.setInterval(check, EVERY_MS);
    window.addEventListener(EVENT, heard);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(EVENT, heard);
    };
  }, [on, initial]);
  // A newer total from the server wins over one counted before it.
  return live && live.from === initial ? live.total : (initial ?? 0);
}
