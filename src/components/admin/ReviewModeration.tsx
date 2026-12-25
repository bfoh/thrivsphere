"use client";

import * as React from "react";
import { moderateReview } from "@/app/actions/ratings";
import { initialRatingState } from "@/lib/rating-state";
import { DECLINE_REASONS, NOT_A_REASON, allowedDecisions, type ReviewStatus } from "@/lib/rating-rules";
import { useKeptEntries } from "@/components/useKeptEntries";

/**
 * Publish a client's review, or hold it back with one of the fixed reasons. The reminder that a
 * low rating is never a reason sits next to the buttons, every time.
 */
export function ReviewModeration({ ratingId, status }: { ratingId: string; status: ReviewStatus }) {
  const { state, pending, form } = useKeptEntries(moderateReview, initialRatingState);
  const [holding, setHolding] = React.useState(false);
  const decisions = allowedDecisions(status);
  if (!decisions.length) return null;

  if (state.status === "ok") {
    return <p role="status" style={{ margin: "8px 0 0", fontSize: 13, fontWeight: 700, color: "var(--teal-deep)" }}>{state.message}</p>;
  }

  const btn: React.CSSProperties = { padding: "7px 14px", fontSize: 12.5, opacity: pending ? 0.6 : 1 };
  const holdDecision = decisions.includes("unpublish") ? "unpublish" : "decline";

  return (
    <div>
      {holding ? (
        <form {...form} style={{ display: "flex", flexDirection: "column", gap: 10, padding: "12px 14px", borderRadius: 10, background: "var(--a-subtle)", border: "1px solid var(--a-line)" }}>
          <input type="hidden" name="ratingId" value={ratingId} />
          <input type="hidden" name="decision" value={holdDecision} />
          <label htmlFor={`reason-${ratingId}`} style={{ fontSize: 12.5, fontWeight: 700, color: "var(--navy)" }}>
            Why it can&apos;t be published (the client is told)
          </label>
          <select
            id={`reason-${ratingId}`}
            name="reason"
            required
            defaultValue=""
            style={{ fontFamily: "inherit", fontSize: 13, padding: "7px 10px", borderRadius: 8, border: "1px solid var(--a-line-strong)", background: "#fff", maxWidth: 420 }}
          >
            <option value="" disabled>Choose a reason</option>
            {Object.entries(DECLINE_REASONS).map(([k, r]) => (
              <option key={k} value={k}>{r.label}</option>
            ))}
          </select>
          <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--a-muted)" }}>{NOT_A_REASON}</p>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button className="pill" disabled={pending} style={{ ...btn, background: "var(--a-danger)", color: "#fff", border: "none" }}>
              {holdDecision === "unpublish" ? "Take it down" : "Hold it back"}
            </button>
            <button type="button" onClick={() => setHolding(false)} style={{ background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 12.5, color: "var(--navy-soft)", textDecoration: "underline" }}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {decisions.includes("publish") && (
            <form {...form}>
              <input type="hidden" name="ratingId" value={ratingId} />
              <input type="hidden" name="decision" value="publish" />
              <button className="pill pill-teal" disabled={pending} style={btn}>Publish</button>
            </form>
          )}
          {(decisions.includes("decline") || decisions.includes("unpublish")) && (
            <button type="button" className="pill pill-ghost" disabled={pending} style={btn} onClick={() => setHolding(true)}>
              {holdDecision === "unpublish" ? "Take down" : "Can't publish"}
            </button>
          )}
        </div>
      )}
      {state.status === "error" && (
        <p role="alert" style={{ margin: "8px 0 0", fontSize: 13, fontWeight: 700, color: "var(--a-danger)" }}>{state.message}</p>
      )}
    </div>
  );
}
