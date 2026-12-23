"use client";

import * as React from "react";
import Link from "next/link";
import { useActionState } from "react";
import { submitRating, withdrawReview } from "@/app/actions/ratings";
import { initialRatingState } from "@/lib/rating-state";
import { RATING_LIMITS, type NameStyle } from "@/lib/rating-rules";

const STAR_WORDS = ["", "Poor", "Not great", "Okay", "Good", "Excellent"];

/**
 * Rate a session: stars, an optional comment and, only if the client ticks it, sharing it on the
 * website. Sharing asks for explicit consent and how their name should appear, with the choice
 * shown exactly as it would be published.
 */
export function RatingForm({
  appointmentId,
  names,
  initial,
}: {
  appointmentId: string;
  /** What each name style would publish, worked out on the server from the client's record. */
  names: Record<NameStyle, string>;
  initial?: { stars: number; comment: string | null; share: boolean; nameStyle: NameStyle | null };
}) {
  const [state, action, pending] = useActionState(submitRating, initialRatingState);
  const [stars, setStars] = React.useState(initial?.stars ?? 0);
  const [hover, setHover] = React.useState(0);
  const [share, setShare] = React.useState(initial?.share ?? false);
  const [comment, setComment] = React.useState(initial?.comment ?? "");
  const shown = hover || stars;

  if (state.status === "ok") {
    return (
      <div className="card" style={{ padding: 26 }}>
        <p role="status" style={{ margin: 0, fontSize: 15.5, lineHeight: 1.6, color: "var(--navy)", fontWeight: 600 }}>{state.message}</p>
        <Link href="/portal/appointments" style={{ display: "inline-block", marginTop: 14, fontSize: 14, fontWeight: 700, color: "var(--teal-deep)" }}>
          Back to your appointments
        </Link>
      </div>
    );
  }

  const err = state.errors ?? {};
  const label: React.CSSProperties = { display: "block", fontSize: 14.5, fontWeight: 800, color: "var(--navy)", marginBottom: 8 };
  const errText: React.CSSProperties = { margin: "6px 0 0", fontSize: 13.5, color: "#8c3f2e" };

  return (
    <form
      // Submitted by hand rather than with `action`: React resets a form after every action, even
      // one that comes back with an error, which silently unticked "Share" and put the stars back.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        React.startTransition(() => action(fd));
      }}
      className="card"
      style={{ padding: 26, display: "flex", flexDirection: "column", gap: 22 }}
    >
      <input type="hidden" name="appointmentId" value={appointmentId} />

      <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
        <legend style={label}>How was your session?</legend>
        <div className="rate-stars" onMouseLeave={() => setHover(0)} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} onMouseEnter={() => setHover(n)} style={{ cursor: "pointer", lineHeight: 0 }}>
              <input
                type="radio"
                name="stars"
                value={n}
                checked={stars === n}
                onChange={() => setStars(n)}
                className="sr-only"
                aria-label={`${n} star${n === 1 ? "" : "s"}, ${STAR_WORDS[n].toLowerCase()}`}
              />
              <Star filled={n <= shown} />
            </label>
          ))}
          <span aria-hidden style={{ marginLeft: 8, fontSize: 14, fontWeight: 700, color: "var(--navy-soft)", minWidth: 80 }}>
            {STAR_WORDS[shown]}
          </span>
        </div>
        {err.stars && <p role="alert" style={errText}>{err.stars}</p>}
      </fieldset>

      <div>
        <label htmlFor="rating-comment" style={label}>
          Anything you&apos;d like to tell us? <span style={{ fontWeight: 600, color: "var(--navy-soft)" }}>(optional)</span>
        </label>
        <textarea
          id="rating-comment"
          name="comment"
          rows={5}
          maxLength={RATING_LIMITS.comment}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          style={{ width: "100%", fontFamily: "inherit", fontSize: 15, lineHeight: 1.55, padding: "12px 14px", borderRadius: 12, border: "1px solid rgba(31,58,95,0.2)", resize: "vertical" }}
        />
        <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--navy-soft)" }}>
          {comment.length}/{RATING_LIMITS.comment} · Please don&apos;t include anyone&apos;s full name or contact details.
        </p>
        {err.comment && <p role="alert" style={errText}>{err.comment}</p>}
      </div>

      <div style={{ padding: "16px 18px", borderRadius: 12, background: "rgba(79,168,168,0.07)", border: "1px solid rgba(79,168,168,0.25)" }}>
        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
          <input type="checkbox" name="share" checked={share} onChange={(e) => setShare(e.target.checked)} style={{ marginTop: 4 }} />
          <span>
            <strong style={{ fontSize: 15, color: "var(--navy)" }}>Share on our website</strong>
            <span style={{ display: "block", marginTop: 3, fontSize: 13.5, lineHeight: 1.55, color: "var(--ink)" }}>
              Optional. If you leave this unticked, only our team sees your rating.
            </span>
          </span>
        </label>

        {share && (
          <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 16 }}>
            <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
              <legend style={{ ...label, fontSize: 14 }}>How your name appears</legend>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {(["initials", "first_initial", "anonymous"] as NameStyle[]).map((s) => (
                  <label key={s} style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 14.5, color: "var(--ink)", cursor: "pointer" }}>
                    <input type="radio" name="nameStyle" value={s} defaultChecked={(initial?.nameStyle ?? "initials") === s} />
                    {names[s]}
                  </label>
                ))}
              </div>
              {err.nameStyle && <p role="alert" style={errText}>{err.nameStyle}</p>}
            </fieldset>

            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
              <input type="checkbox" name="consent" style={{ marginTop: 4 }} />
              <span style={{ fontSize: 13.5, lineHeight: 1.6, color: "var(--ink)" }}>
                I agree to ThriveSphere publishing my star rating and comment on its website, with my name as chosen above,
                the kind of session and the month. I understand this shows I have used a wellbeing service, that the team
                reads it first, and that I can remove it at any time from my account. See the{" "}
                <Link href="/review-policy" target="_blank" style={{ color: "var(--teal-deep)", fontWeight: 700 }}>Review Policy</Link>.
              </span>
            </label>
            {err.consent && <p role="alert" style={{ ...errText, marginTop: -8 }}>{err.consent}</p>}
          </div>
        )}
      </div>

      {state.status === "error" && !Object.keys(err).length && (
        <p role="alert" style={{ margin: 0, fontSize: 14, color: "#8c3f2e" }}>{state.message}</p>
      )}

      <div>
        <button className="pill pill-gold" disabled={pending} style={{ padding: "11px 24px", fontSize: 14.5, opacity: pending ? 0.6 : 1 }}>
          {pending ? "Sending…" : share ? "Send for review" : "Send rating"}
        </button>
      </div>
    </form>
  );
}

function Star({ filled }: { filled: boolean }) {
  return (
    <svg width="36" height="36" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M12 3.2l2.7 5.5 6 .9-4.35 4.25 1.03 6-5.38-2.83-5.38 2.83 1.03-6L3.3 9.6l6-.9z"
        fill={filled ? "#bd951f" : "none"}
        stroke={filled ? "#bd951f" : "rgba(31,58,95,0.35)"}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Take a review off the website, or stop it going on. Two steps, so it isn't done by accident. */
export function WithdrawReview({ appointmentId, published }: { appointmentId: string; published: boolean }) {
  const [confirming, setConfirming] = React.useState(false);
  const [state, action, pending] = useActionState(withdrawReview, initialRatingState);
  const link: React.CSSProperties = { fontFamily: "inherit", fontSize: 14, fontWeight: 700, color: "#8c3f2e", background: "none", border: "none", padding: 0, cursor: "pointer", textDecoration: "underline" };

  if (state.status === "ok") return <p role="status" style={{ margin: 0, fontSize: 14, color: "var(--teal-deep)" }}>{state.message}</p>;
  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} style={link}>
        {published ? "Remove it from the website" : "Don't put it on the website"}
      </button>
    );
  }
  return (
    <form action={action} style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <span style={{ fontSize: 14, color: "var(--ink)" }}>
        {published ? "It stops showing straight away. Our team still sees your rating." : "It stays private to our team."}
      </span>
      <button className="pill" disabled={pending} style={{ padding: "7px 16px", fontSize: 13.5, background: "#8c3f2e", color: "#fff", opacity: pending ? 0.6 : 1 }}>
        {pending ? "Removing…" : "Yes, remove it"}
      </button>
      <button type="button" onClick={() => setConfirming(false)} style={{ ...link, color: "var(--navy)", textDecoration: "none" }}>
        Keep it
      </button>
      {state.status === "error" && <span role="alert" style={{ fontSize: 13.5, color: "#8c3f2e" }}>{state.message}</span>}
    </form>
  );
}
