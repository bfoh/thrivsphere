"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

/** Reads the page again every few seconds while a task is running, and only while the tab is being looked at. */
export function AutoRefresh({ seconds = 8 }: { seconds?: number }) {
  const router = useRouter();
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);
  return null;
}
