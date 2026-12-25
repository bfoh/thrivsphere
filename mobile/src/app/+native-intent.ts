import { BACK } from "@/lib/social";

/**
 * Links that open the app. Coming back from Google's page is not a screen: the
 * one that sent them there is waiting for the answer, so the app stays on it.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  const back = path.startsWith(BACK) || path.replace(/^\/+/, "").startsWith("sso-callback");
  if (!back) return path;
  // Closed while they were away, so that sign-in is lost and they begin again.
  return initial ? "/" : null;
}
