/**
 * Session ratings and client reviews: the rules, kept pure so they can be tested on their own.
 *
 * A client rates a session they attended (1–5 stars, an optional comment). That rating is private to
 * the founder, admins and the practitioner who gave the session. If the client also asks for it to be
 * shared, with explicit consent, it waits for the team to vet it and is then published on the website
 * (owner's decision, 23 December 2026).
 *
 * Vetting is not a filter for good reviews. Under the Digital Markets, Competition and Consumers Act
 * 2024 and the CMA's guidance on fake reviews, a business that publishes consumer reviews must not
 * suppress or hide negative ones. So a review may be held back only for one of `DECLINE_REASONS`, all
 * of which are about privacy, safety, the law or relevance; never about the star rating or criticism.
 */
import { commentFlags } from "./blog-comment-rules";
import { kindLabel } from "./allocation";

/** How long after a session the client may rate it. */
export const RATING_WINDOW_DAYS = 30;
export const RATING_LIMITS = { comment: 1000 };

export const REVIEW_STATUSES = ["private", "pending", "published", "declined", "withdrawn"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** How the client's name appears on the website, chosen by them. */
export const NAME_STYLES = ["first_initial", "initials", "anonymous"] as const;
export type NameStyle = (typeof NAME_STYLES)[number];

/**
 * The only reasons a shared review may be held back or taken down. Each is told to the client, who
 * can edit their comment and send it again where the reason is something they can fix.
 */
export const DECLINE_REASONS = {
  personal_details: {
    label: "Contains personal details",
    client: "It includes details that could identify you or someone else, such as a full name, a place or contact details.",
    fixable: true,
  },
  health_details: {
    label: "Shares private health details",
    client: "It shares health or personal circumstances we don't think you'd want on a public website.",
    fixable: true,
  },
  health_claim: {
    label: "Makes a treatment or health-outcome claim",
    client: "It describes a health outcome, such as a condition being cured or treated. Advertising rules don't let us publish that, because we are a non-clinical wellbeing service.",
    fixable: true,
  },
  safety: {
    label: "Raises a safety concern",
    client: "Something in it made us want to check you're safe. We'll be in touch privately rather than publish it.",
    fixable: false,
  },
  abusive: {
    label: "Abusive, offensive or unlawful",
    client: "It includes language or content we can't publish.",
    fixable: true,
  },
  not_about_service: {
    label: "Not about a ThriveSphere session",
    client: "It isn't about the session you had with us.",
    fixable: true,
  },
} as const;
export type DeclineReason = keyof typeof DECLINE_REASONS;
export const isDeclineReason = (v: string): v is DeclineReason => Object.hasOwn(DECLINE_REASONS, v);

/** What the moderator is reminded of, every time. */
export const NOT_A_REASON =
  "A low star rating or criticism of the service is never a reason. Publish fair reviews whatever their rating; the law doesn't let us hide negative ones.";

// ---------- who may rate what, and when

export type RateableAppointment = { status: string; startsAt: Date; endsAt: Date; attendedAt?: Date | null };

/** When the window to rate a session closes: 30 days after it ended (or was marked attended, if later). */
export function ratingDeadline(a: RateableAppointment): Date {
  const from = a.attendedAt && a.attendedAt > a.endsAt ? a.attendedAt : a.endsAt;
  return new Date(from.getTime() + RATING_WINDOW_DAYS * 86_400_000);
}

/** Only a session the practitioner marked as attended, and only for 30 days. */
export function canRate(a: RateableAppointment, now: Date): { ok: true } | { ok: false; reason: string } {
  if (a.status !== "completed") return { ok: false, reason: "You can rate a session once your practitioner has marked it as attended." };
  if (now > ratingDeadline(a)) return { ok: false, reason: `Sessions can be rated for ${RATING_WINDOW_DAYS} days afterwards.` };
  return { ok: true };
}

// ---------- the form

export type RatingInput = {
  stars: string;
  comment: string;
  share: boolean;
  nameStyle: string;
  consent: boolean;
};
export type ParsedRating = { stars: number; comment: string | null; share: boolean; nameStyle: NameStyle | null };
export type RatingErrors = Partial<Record<"stars" | "comment" | "nameStyle" | "consent", string>>;

export function tidyComment(raw: string): string {
  return raw.replace(/\r\n/g, "\n").trim().replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
}

export function parseRating(input: RatingInput): { ok: true; value: ParsedRating } | { ok: false; errors: RatingErrors } {
  const errors: RatingErrors = {};
  const stars = Number(input.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) errors.stars = "Choose from 1 to 5 stars.";

  const comment = tidyComment(input.comment);
  if (comment.length > RATING_LIMITS.comment) errors.comment = `Keep it under ${RATING_LIMITS.comment.toLocaleString("en-GB")} characters.`;

  let nameStyle: NameStyle | null = null;
  if (input.share) {
    if ((NAME_STYLES as readonly string[]).includes(input.nameStyle)) nameStyle = input.nameStyle as NameStyle;
    else errors.nameStyle = "Choose how your name appears.";
    if (!input.consent) errors.consent = "Please tick to agree, or untick “Share on our website”.";
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { stars, comment: comment || null, share: input.share, nameStyle } };
}

// ---------- how the name appears

const word = (s: string | null | undefined) => (s ?? "").trim().split(/\s+/).filter(Boolean);
const initial = (s: string) => s.charAt(0).toLocaleUpperCase("en-GB");
const firstName = (s: string) => s.charAt(0).toLocaleUpperCase("en-GB") + s.slice(1);

/**
 * The name shown with a review. Built from the client's own record, never typed freely, so a review
 * can't be posted under someone else's name. A surname comes from the legal name when there is one.
 */
export function publicName(style: NameStyle, preferredName: string, legalName?: string | null): string {
  if (style === "anonymous") return "A ThriveSphere client";
  const first = word(preferredName)[0] ?? word(legalName)[0] ?? "";
  const legal = word(legalName);
  const surname = legal.length > 1 ? legal[legal.length - 1] : word(preferredName).length > 1 ? word(preferredName).at(-1)! : "";
  if (!first) return "A ThriveSphere client";
  if (style === "initials") return surname ? `${initial(first)}.${initial(surname)}.` : `${initial(first)}.`;
  return surname ? `${firstName(first)} ${initial(surname)}.` : firstName(first);
}

// ---------- what the vetting is told

/** Treatment or outcome claims a non-clinical service can't publish (CAP Code 12.1). */
const HEALTH_CLAIM = /\b(?:cured?|healed|fixed|treated|got rid of|no longer (?:have|suffer|depressed|anxious)|(?:depression|anxiety|ptsd|ocd|bipolar|panic attacks?|eating disorder)\s+(?:is |has |have )?(?:gone|cured|disappeared|over))\b|\b(?:better than|instead of|replaced?) (?:my )?(?:therapy|medication|meds|the nhs|my gp|counselling)\b/i;
const CONDITION = /\b(?:depress(?:ion|ed)|anxiety disorder|ptsd|ocd|bipolar|schizo\w*|eating disorder|anorexi\w*|bulimi\w*|diagnos\w*|medication|antidepressants?)\b/i;

export function reviewFlags(comment: string | null): { flags: string[]; needsAttention: boolean } {
  if (!comment) return { flags: [], needsAttention: false };
  const base = commentFlags(comment);
  const flags = base.flags.filter((f) => f !== "Names a practitioner or describes sessions");
  if (HEALTH_CLAIM.test(comment)) flags.push("May make a treatment or outcome claim");
  else if (CONDITION.test(comment)) flags.push("Mentions a health condition or medication");
  return { flags, needsAttention: base.needsAttention };
}

/** What the client is told once they've sent it. Help comes first if the comment suggests risk. */
export function ratingThanks(shared: boolean, needsAttention: boolean): string {
  if (needsAttention) {
    return "Thank you for telling us. Ratings are read by our team, but not straight away. If you're struggling right now, please call Samaritans free on 116 123, any time, or 999 if you're in danger.";
  }
  return shared
    ? "Thank you. Our team will read your review before it goes on the website. You can remove it whenever you like."
    : "Thank you. Your rating helps us improve, and only our team will see it.";
}

// ---------- what the client sees about their review

export function clientStatusLine(status: ReviewStatus, reason: string | null): string {
  switch (status) {
    case "private":
      return "Seen only by our team.";
    case "pending":
      return "Waiting for our team to read it before it goes on the website.";
    case "published":
      return "On our website.";
    case "withdrawn":
      return "Removed from our website at your request. Our team can still see your rating.";
    case "declined":
      return reason && isDeclineReason(reason)
        ? `Not on our website. ${DECLINE_REASONS[reason].client}`
        : "Not on our website.";
  }
}

/** Whether the client can edit and send their review again: after it was held back for something they can fix. */
export function canResubmit(status: ReviewStatus, reason: string | null): boolean {
  return status === "declined" && !!reason && isDeclineReason(reason) && DECLINE_REASONS[reason].fixable;
}

// ---------- the moderation transitions

export type Decision = "publish" | "decline" | "unpublish";

/** Which decisions make sense from which state. A private rating is never touched: the client didn't ask to share it. */
export function allowedDecisions(status: ReviewStatus): Decision[] {
  if (status === "pending") return ["publish", "decline"];
  if (status === "published") return ["unpublish"];
  if (status === "declined") return ["publish"];
  return [];
}

// ---------- the public summary

export type StarCount = { stars: number; n: number };

/** Average (one decimal) and the count at each star, from published reviews only. */
export function summarise(starsList: number[]): { count: number; average: number | null; distribution: StarCount[] } {
  const count = starsList.length;
  const distribution = [5, 4, 3, 2, 1].map((s) => ({ stars: s, n: starsList.filter((x) => x === s).length }));
  if (!count) return { count, average: null, distribution };
  const average = Math.round((starsList.reduce((a, b) => a + b, 0) / count) * 10) / 10;
  return { count, average, distribution };
}

export const starsLabel = (n: number) => `${n} out of 5 star${n === 1 ? "" : "s"}`;
export const reviewsLabel = (n: number) => `${n.toLocaleString("en-GB")} review${n === 1 ? "" : "s"}`;

/** "Initial Wellbeing Needs Review, December 2026": what's shown under a review. Never the date or the practitioner. */
export function reviewContext(kind: string, startsAt: Date): string {
  const month = startsAt.toLocaleDateString("en-GB", { timeZone: "Europe/London", month: "long", year: "numeric" });
  return `${kindLabel(kind)}, ${month}`;
}

// ---------- what the client can change

/**
 * Whether the client can change their rating: a private one while the window is open, and one held
 * back for something they can fix at any time. Once shared, it's with the team; once published, the
 * client can remove it but not rewrite what's on the website.
 */
export function canEdit(status: ReviewStatus, reason: string | null, windowOpen: boolean): boolean {
  if (status === "private" || status === "withdrawn") return windowOpen;
  return canResubmit(status, reason);
}

/** Taking a review off the website. One the team hasn't read yet simply goes back to private. */
export function afterWithdraw(status: ReviewStatus): ReviewStatus | null {
  if (status === "pending") return "private";
  if (status === "published") return "withdrawn";
  return null;
}

/** The website shows an average only once there are this many published reviews: before that it says little. */
export const SUMMARY_MIN = 5;

// ---------- the homepage

/** How many reviews the homepage shows, and how much of a long one. */
export const HOME_REVIEWS = 3;
export const HOME_EXCERPT = 260;

/** A long comment cut at a word, with "…", so the homepage can link to the whole review. */
export function excerpt(text: string, max = HOME_EXCERPT): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  const head = text.slice(0, max + 1);
  const at = head.search(/\s\S*$/);
  const kept = (at > max * 0.6 ? head.slice(0, at) : text.slice(0, max)).replace(/[\s,;:.–—-]+$/, "");
  return { text: `${kept}…`, cut: true };
}

export type HomeReview = { id: string; stars: number; starsText: string; text: string | null; cut: boolean; name: string; context: string };
export type HomeReviews = { cards: HomeReview[]; count: number; average: number | null };

/**
 * What the homepage shows: the most recent published reviews, whatever their rating. They are never
 * picked by stars, because giving good reviews more prominence than bad ones is the same in law as
 * hiding the bad ones. The average is of every published review, not of the ones shown.
 */
export function forHomepage(
  newestFirst: { id: string; stars: number; comment: string | null; publicName: string; kind: string; sessionAt: Date }[]
): HomeReviews {
  const s = summarise(newestFirst.map((r) => r.stars));
  return {
    count: s.count,
    average: s.count >= SUMMARY_MIN ? s.average : null,
    cards: newestFirst.slice(0, HOME_REVIEWS).map((r) => {
      const e = r.comment ? excerpt(r.comment) : null;
      return {
        id: r.id,
        stars: r.stars,
        starsText: starsLabel(r.stars),
        text: e?.text ?? null,
        cut: e?.cut ?? false,
        name: r.publicName,
        context: reviewContext(r.kind, r.sessionAt),
      };
    }),
  };
}
