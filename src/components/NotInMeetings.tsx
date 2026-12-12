"use client";

import { usePathname } from "next/navigation";

/** For site-wide extras that don't belong in a private meeting: analytics above all. */
export function NotInMeetings({ children }: { children: React.ReactNode }) {
  return usePathname()?.startsWith("/meet/") ? null : children;
}
