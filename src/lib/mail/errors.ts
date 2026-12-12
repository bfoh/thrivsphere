/**
 * What can go wrong with mail, in words for the person using it. `code` is
 * for our own logic; `larkCode` is Lark's number, kept for the server log.
 */
export type MailErrorCode =
  | "not_configured"
  | "not_connected"
  | "reconnect"
  | "no_access"
  | "not_found"
  | "invalid"
  | "rate_limited"
  | "quota"
  | "duplicate"
  | "rejected"
  | "unavailable";

const STATUS: Record<MailErrorCode, number> = {
  not_configured: 503,
  not_connected: 409,
  reconnect: 409,
  no_access: 403,
  not_found: 404,
  invalid: 400,
  rate_limited: 429,
  quota: 429,
  duplicate: 409,
  rejected: 422,
  unavailable: 502,
};

export class MailError extends Error {
  readonly code: MailErrorCode;
  readonly larkCode?: number;
  /** True when the request may have gone through even though no answer came back. */
  readonly uncertain: boolean;
  constructor(code: MailErrorCode, message: string, options: { larkCode?: number; uncertain?: boolean } = {}) {
    super(message);
    this.name = "MailError";
    this.code = code;
    this.larkCode = options.larkCode;
    this.uncertain = options.uncertain ?? false;
  }
  get status(): number {
    return STATUS[this.code];
  }
}

type Known = [MailErrorCode, string];

/** Lark's codes that mean the same wherever they come back. From the mail API's published error tables. */
const LARK_CODES: Record<number, Known> = {
  99991403: ["quota", "Lark's monthly limit for the free plan has been reached. Mail will work here again on the 1st, or after upgrading Lark. The Lark app still works."],
  99991400: ["rate_limited", "Lark is busy. Please try again in a moment."],
  99991663: ["reconnect", "Your Lark sign-in has ended. Please reconnect."],
  99991668: ["reconnect", "Your Lark sign-in has ended. Please reconnect."],
  99991677: ["reconnect", "Your Lark sign-in has ended. Please reconnect."],
  99991676: ["reconnect", "Lark needs you to approve access again. Please reconnect."],
  99991679: ["reconnect", "Lark needs you to approve access again. Please reconnect."],
  99991672: ["no_access", "The Lark app is missing a permission. Ask the founder to check its permissions in the Lark Developer Console."],
  99991662: ["not_configured", "The Lark app is switched off. Check it in the Lark Developer Console."],
  99991673: ["not_configured", "The Lark app isn't available to you. Check its availability in the Lark Developer Console."],
  1230002: ["no_access", "Lark says you're not a member of this mailbox."],
  1234017: ["no_access", "Lark says you don't have access to this mailbox."],
  1234013: ["not_found", "Lark can't find this mailbox, or it isn't active yet."],
  1234034: ["not_found", "That message is no longer there. It may have been moved or deleted."],
  1234050: ["not_found", "That draft is no longer there. It may have been sent or deleted."],
  1236001: ["invalid", "This email is too large to send. Remove an attachment and try again."],
  1236002: ["invalid", "Lark couldn't read this email's format. Please try again."],
  1236003: ["invalid", "That's more than 500 recipients. Please send to fewer people."],
  1236004: ["invalid", "That's too many attachments for one email."],
  1236005: ["duplicate", "This email has already been sent."],
  1236006: ["rate_limited", "Lark is still working on your last email. Please try again in a moment."],
  1236007: ["rate_limited", "You've reached Lark's daily limit for sending email. Please try again tomorrow."],
  1236008: ["rate_limited", "You've reached Lark's daily limit for people outside the organisation. Please try again tomorrow."],
  1236009: ["rate_limited", "The organisation has reached Lark's daily limit for outside recipients. Please try again tomorrow."],
  1236010: ["rate_limited", "Lark is limiting sending at the moment. Please try again shortly."],
  1236012: ["rate_limited", "Lark is limiting sending at the moment. Please try again shortly."],
  1236013: ["rejected", "The organisation's Lark storage is full."],
  1236014: ["rejected", "Lark's content check stopped this email."],
  1236017: ["rejected", "Lark won't send from this address. Check the mailbox in Lark."],
  1236018: ["rejected", "One of the addresses can't receive email. Please check the recipients."],
  1236020: ["rejected", "Lark doesn't allow one of these attachment types."],
  1236021: ["rejected", "One of the images in this email isn't a type Lark accepts."],
};

export function fromLark(larkCode: number, httpStatus: number, options: { modifying?: boolean } = {}): MailError {
  // The same number means something else on the move and label endpoints.
  if (options.modifying && larkCode === 1236008) return new MailError("not_found", "That folder is no longer there. Please refresh.", { larkCode });
  const known = LARK_CODES[larkCode];
  if (known) return new MailError(known[0], known[1], { larkCode });
  if (httpStatus === 429) return new MailError("rate_limited", "Lark is busy. Please try again in a moment.", { larkCode });
  if (httpStatus === 401) return new MailError("reconnect", "Your Lark sign-in has ended. Please reconnect.", { larkCode });
  if (httpStatus === 403) return new MailError("no_access", "Lark didn't allow that. Check you still have access to this mailbox.", { larkCode });
  if (httpStatus === 404) return new MailError("not_found", "Lark couldn't find that. Please refresh.", { larkCode });
  if (httpStatus >= 500) return new MailError("unavailable", "Lark isn't answering at the moment. Please try again.", { larkCode, uncertain: true });
  return new MailError("invalid", "Lark couldn't do that. Please try again.", { larkCode });
}
