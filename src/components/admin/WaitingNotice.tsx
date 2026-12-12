"use client";

import * as React from "react";
import { NavIcon } from "./NavIcon";

const EVERY_MS = 20_000;

type Waiting = { publicId: string; startsAt: string; count: number };

/**
 * Tells a practitioner, wherever they are in the back office, that someone is
 * in their waiting room. Times only, never names: other people may see the
 * screen. Asks only while the tab is being looked at; an email covers the rest.
 */
export function WaitingNotice() {
  const [waiting, setWaiting] = React.useState<Waiting[]>([]);
  React.useEffect(() => {
    let gone = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/admin/meet/waiting", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { waiting: Waiting[] };
        if (!gone) setWaiting(body.waiting);
      } catch {
        // Offline for a moment; the next check will say.
      }
    };
    void check();
    const timer = window.setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      gone = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  return (
    <div className="adm-waiting no-print" role="status">
      {waiting.map((w) => (
        <p key={w.publicId}>
          <NavIcon name="video" size={18} />
          <span>
            {w.count === 1 ? "Someone is" : `${w.count} people are`} in the waiting room for your{" "}
            {new Date(w.startsAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })} meeting.
          </span>
          {/* A full page load: the meeting page has its own security settings. */}
          <a href={`/meet/${w.publicId}`} className="pill pill-teal">Open the meeting</a>
        </p>
      ))}
    </div>
  );
}
