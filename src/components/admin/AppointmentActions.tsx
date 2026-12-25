"use client";

import * as React from "react";
import { useActionState } from "react";
import { reassignAppointment, returnSession, setAppointmentStatus, setMeetingRoom } from "@/app/actions/booking";
import { initialBookingState } from "@/lib/booking-state";
import { RoomFields } from "./RoomFields";
import { useKeptForm } from "./useKeptForm";

const btn: React.CSSProperties = {
  fontFamily: "inherit", fontSize: 12.5, fontWeight: 700, cursor: "pointer",
  padding: "7px 13px", borderRadius: 50, border: "1px solid var(--a-line-strong)",
  background: "#fff", color: "var(--navy)",
};

type Outcome = "completed" | "no_show" | "cancelled_by_service";

export function StatusButtons({ appointmentId, show = ["completed", "no_show", "cancelled_by_service"] }: { appointmentId: string; show?: Outcome[] }) {
  const [state, action, pending] = useActionState(setAppointmentStatus, initialBookingState);
  return (
    <form action={action} style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <button name="status" value="completed" disabled={pending} style={{ ...btn, borderColor: "var(--teal)", color: "var(--teal-deep)" }}>
        Attended
      </button>
      <button name="status" value="no_show" disabled={pending} style={{ ...btn, borderColor: "#c8a24a", color: "var(--a-gold)" }}>
        No-show
      </button>
      {show.includes("cancelled_by_service") && (
        <button name="status" value="cancelled_by_service" disabled={pending} style={{ ...btn, borderColor: "#c86b52", color: "var(--a-danger)" }}>
          Cancel
        </button>
      )}
      {state.status !== "idle" && (
        <span style={{ fontSize: 12, fontWeight: 700, color: state.status === "ok" ? "var(--teal-deep)" : "var(--a-danger)" }}>
          {state.message}
        </span>
      )}
    </form>
  );
}

/** Stop a late cancellation or missed session counting as used. */
export function ReturnSessionButton({ appointmentId }: { appointmentId: string }) {
  const [state, action, pending] = useActionState(returnSession, initialBookingState);
  if (state.status === "ok") {
    return <span style={{ fontSize: 12, fontWeight: 700, color: "var(--teal-deep)" }}>{state.message}</span>;
  }
  return (
    <form action={action} style={{ display: "inline-flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <button disabled={pending} style={{ ...btn, padding: "4px 11px", fontSize: 12 }}>
        {pending ? "Returning…" : "Don't count it"}
      </button>
      {state.status === "error" && (
        <span style={{ fontSize: 12, fontWeight: 700, color: "var(--a-danger)" }}>{state.message}</span>
      )}
    </form>
  );
}

/**
 * Where the session takes place.
 *
 * A pasted link is stored encrypted and shown only inside the client's
 * authenticated portal. The reminder is on screen because the safe habit has to
 * be the obvious one.
 */
export function MeetingRoomForm({ appointmentId, provider, hasLink, thrivMeet }: { appointmentId: string; provider: string; hasLink: boolean; thrivMeet: boolean }) {
  const { state, saves, pending, onSubmit } = useKeptForm(setMeetingRoom, initialBookingState);
  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 10, marginTop: 10 }}>
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <RoomFields key={`${provider}-${hasLink}-${saves}`} id={appointmentId} provider={provider} hasLink={hasLink} thrivMeet={thrivMeet} />
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <button className="pill pill-teal" disabled={pending} style={{ padding: "8px 16px", fontSize: 12.5, opacity: pending ? 0.6 : 1 }}>
          {pending ? "Saving…" : "Save"}
        </button>
        <span style={{ fontSize: 12, color: "var(--navy-soft)" }}>Shown only in the client&apos;s account, never emailed.</span>
      </div>
      {state.status !== "idle" && (
        <span role="status" style={{ fontSize: 12, fontWeight: 700, color: state.status === "ok" ? "var(--teal-deep)" : "var(--a-danger)" }}>
          {state.message}
        </span>
      )}
    </form>
  );
}

/** Give a session to another practitioner. */
export function ReassignForm({
  appointmentId,
  currentPractitionerId,
  staff,
}: {
  appointmentId: string;
  currentPractitionerId: string;
  staff: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState(reassignAppointment, initialBookingState);
  return (
    <form action={action} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
      <input type="hidden" name="appointmentId" value={appointmentId} />
      <label htmlFor={`reassign-${appointmentId}`} style={{ fontSize: 12.5, fontWeight: 700, color: "var(--navy)" }}>
        Practitioner
      </label>
      {/* Keyed, so that after a move it shows who has the session now. React
          resets the form to the name it first opened with. */}
      <select
        key={currentPractitionerId}
        id={`reassign-${appointmentId}`}
        name="practitionerId"
        defaultValue={currentPractitionerId}
        style={{ fontFamily: "inherit", fontSize: 13, padding: "7px 10px", borderRadius: 8, border: "1px solid var(--a-line-strong)", background: "#fff" }}
      >
        {staff.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
      <button disabled={pending} style={{ ...btn, opacity: pending ? 0.6 : 1 }}>
        {pending ? "Reassigning…" : "Reassign"}
      </button>
      {state.status !== "idle" && (
        <span style={{ fontSize: 12, fontWeight: 700, color: state.status === "ok" ? "var(--teal-deep)" : "var(--a-danger)" }}>
          {state.message}
        </span>
      )}
    </form>
  );
}
