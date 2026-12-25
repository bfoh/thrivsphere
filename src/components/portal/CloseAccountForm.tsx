"use client";

import * as React from "react";
import { useActionState } from "react";
import { closeOwnAccount } from "@/app/actions/close-account";
import { initialBookingState } from "@/lib/booking-state";

export function CloseAccountForm({ agree, label }: { agree: string; label: string }) {
  const [state, action, pending] = useActionState(closeOwnAccount, initialBookingState);
  const [on, setOn] = React.useState(false);
  return (
    <form action={action}>
      <input type="hidden" name="from" value="website" />
      <label style={{ display: "flex", gap: 12, alignItems: "flex-start", fontSize: 15, lineHeight: 1.55, color: "var(--ink)", cursor: "pointer" }}>
        <input type="checkbox" name="agree" checked={on} onChange={(e) => setOn(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0 }} />
        {agree}
      </label>
      {state.status === "error" && (
        <p role="alert" style={{ margin: "14px 0 0", fontSize: 14, color: "#8c3f2e" }}>{state.message}</p>
      )}
      <button
        type="submit"
        disabled={!on || pending}
        style={{ marginTop: 20, fontFamily: "inherit", fontSize: 15, fontWeight: 800, color: "#fff", background: "#a3262e", border: "none", borderRadius: 999, padding: "13px 24px", cursor: !on || pending ? "default" : "pointer", opacity: !on || pending ? 0.5 : 1 }}
      >
        {pending ? "Deleting…" : label}
      </button>
    </form>
  );
}
