/**
 * The meeting someone was on their way to when asked to sign in, or null.
 *
 * Accepts only /join, where the button in our emails goes, and the exact shape
 * of one of our own meeting addresses, so the sign-in page can't be used to send anyone anywhere else.
 */
export function meetingToReturnTo(value: string | string[] | undefined): string | null {
  if (typeof value !== "string") return null;
  return /^(?:https?:\/\/[^/?#]+)?(\/join|\/meet\/[A-Za-z0-9_-]{24})$/.exec(value)?.[1] ?? null;
}
