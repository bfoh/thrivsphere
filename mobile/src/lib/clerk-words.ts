/** Clerk's refusals in our own plain words. Anything new falls back to Clerk's, which are fit to show. */
const OURS: Record<string, string> = {
  form_password_incorrect: "That email and password don't match. Please check them and try again.",
  form_identifier_not_found: "We can't find an account with that email address.",
  form_identifier_exists: "There is already an account with that email address. Please sign in instead.",
  form_code_incorrect: "That code isn't right. Please check it and try again.",
  verification_expired: "That code has run out. Please ask for a new one.",
  verification_failed: "Too many tries with that code. Please ask for a new one.",
  form_password_pwned: "That password has been seen in a data leak elsewhere, so it isn't safe. Please choose a different one.",
  form_param_format_invalid: "Please check your email address.",
  too_many_requests: "Too many tries. Please wait a few minutes.",
  strategy_for_user_invalid: "This account signs in another way. Please use an emailed code instead.",
};

type Refusal = { code?: string; message?: string; longMessage?: string; errors?: Refusal[] };

export function clerkWords(error: unknown): string {
  const e = error as Refusal;
  const first = e.errors?.[0] ?? e;
  const known = first.code && OURS[first.code];
  return known || first.longMessage || (first.code ? first.message : undefined) || "We couldn't do that just now. Check your internet connection and try again.";
}
