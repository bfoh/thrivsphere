"use client";

import * as React from "react";
import { useActionState } from "react";
import {
  addAvailabilityException,
  addAvailabilityRule,
  removeAvailabilityException,
  removeAvailabilityRule,
  setDefaultRoom,
} from "@/app/actions/booking";
import { initialBookingState } from "@/lib/booking-state";
import { RoomFields } from "./RoomFields";
import { useKeptForm } from "./useKeptForm";
import { useKeptEntries } from "@/components/useKeptEntries";

const input: React.CSSProperties = { fontFamily: "inherit" };
const lbl: React.CSSProperties = { fontSize: 12, fontWeight: 800, color: "var(--navy)", display: "block", marginBottom: 5 };

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function Status({ state }: { state: { status: string; message: string } }) {
  if (state.status === "idle") return null;
  return (
    <p role="status" style={{ margin: 0, fontSize: 13, fontWeight: 700, color: state.status === "ok" ? "var(--teal-deep)" : "var(--a-danger)" }}>
      {state.message}
    </p>
  );
}

/** Whose calendar a form changes; empty means the signed-in practitioner's own. */
function For({ practitionerId }: { practitionerId?: string }) {
  return practitionerId ? <input type="hidden" name="practitionerId" value={practitionerId} /> : null;
}

export function AddRuleForm({ practitionerId }: { practitionerId?: string }) {
  const { state, pending, form } = useKeptEntries(addAvailabilityRule, initialBookingState);
  return (
    <form {...form} style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
      <For practitionerId={practitionerId} />
      <div>
        <label htmlFor="dayOfWeek" style={lbl}>Day</label>
        <select id="dayOfWeek" name="dayOfWeek" defaultValue="1" style={input}>
          {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="startTime" style={lbl}>From</label>
        <input id="startTime" name="startTime" type="time" defaultValue="18:00" style={input} />
      </div>
      <div>
        <label htmlFor="endTime" style={lbl}>To</label>
        <input id="endTime" name="endTime" type="time" defaultValue="20:00" style={input} />
      </div>
      <button className="pill pill-teal" disabled={pending} style={{ padding: "10px 20px", fontSize: 13.5, opacity: pending ? 0.6 : 1 }}>
        {pending ? "Adding…" : "Add window"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function RemoveRuleButton({ ruleId }: { ruleId: string }) {
  const [, action, pending] = useActionState(removeAvailabilityRule, initialBookingState);
  return (
    <form action={action} style={{ display: "inline" }}>
      <input type="hidden" name="ruleId" value={ruleId} />
      <button
        disabled={pending}
        style={{ background: "none", border: "none", cursor: "pointer", color: "var(--a-danger)", fontWeight: 700, fontSize: 13, fontFamily: "inherit", padding: 0 }}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
    </form>
  );
}

export function BlockDateForm({ practitionerId }: { practitionerId?: string }) {
  const { state, pending, form } = useKeptEntries(addAvailabilityException, initialBookingState);
  return (
    <form {...form} style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
      <For practitionerId={practitionerId} />
      <div>
        <label htmlFor="date" style={lbl}>Date</label>
        <input id="date" name="date" type="date" style={input} />
      </div>
      <div>
        <label htmlFor="bStart" style={lbl}>From (optional)</label>
        <input id="bStart" name="startTime" type="time" style={input} />
      </div>
      <div>
        <label htmlFor="bEnd" style={lbl}>To (optional)</label>
        <input id="bEnd" name="endTime" type="time" style={input} />
      </div>
      <div>
        <label htmlFor="reason" style={lbl}>Reason</label>
        <input id="reason" name="reason" placeholder="Leave, training…" style={{ ...input, minWidth: 180 }} />
      </div>
      <button className="pill pill-ghost" disabled={pending} style={{ padding: "10px 20px", fontSize: 13.5, opacity: pending ? 0.6 : 1 }}>
        {pending ? "Blocking…" : "Block time"}
      </button>
      <Status state={state} />
    </form>
  );
}

/** Hours on one date outside the weekly pattern. */
export function OpenHoursForm({ practitionerId }: { practitionerId?: string }) {
  const { state, pending, form } = useKeptEntries(addAvailabilityException, initialBookingState);
  return (
    <form {...form} style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
      <For practitionerId={practitionerId} />
      <input type="hidden" name="kind" value="open" />
      <div>
        <label htmlFor="oDate" style={lbl}>Date</label>
        <input id="oDate" name="date" type="date" required style={input} />
      </div>
      <div>
        <label htmlFor="oStart" style={lbl}>From</label>
        <input id="oStart" name="startTime" type="time" required defaultValue="10:00" style={input} />
      </div>
      <div>
        <label htmlFor="oEnd" style={lbl}>To</label>
        <input id="oEnd" name="endTime" type="time" required defaultValue="13:00" style={input} />
      </div>
      <button className="pill pill-teal" disabled={pending} style={{ padding: "10px 20px", fontSize: 13.5, opacity: pending ? 0.6 : 1 }}>
        {pending ? "Opening…" : "Open hours"}
      </button>
      <Status state={state} />
    </form>
  );
}

export function RemoveExceptionButton({ exceptionId }: { exceptionId: string }) {
  const [, action, pending] = useActionState(removeAvailabilityException, initialBookingState);
  return (
    <form action={action} style={{ display: "inline" }}>
      <input type="hidden" name="exceptionId" value={exceptionId} />
      <button
        disabled={pending}
        style={{ background: "none", border: "none", cursor: "pointer", color: "var(--a-danger)", fontWeight: 700, fontSize: 13, fontFamily: "inherit", padding: 0 }}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
    </form>
  );
}

/** Where this practitioner's sessions take place, so nobody has to set it one session at a time. */
export function DefaultRoomForm({ practitionerId, provider, hasLink, thrivMeet }: { practitionerId?: string; provider: string; hasLink: boolean; thrivMeet: boolean }) {
  const { state, saves, pending, onSubmit } = useKeptForm(setDefaultRoom, initialBookingState);
  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 12 }}>
      <For practitionerId={practitionerId} />
      <RoomFields key={`${provider}-${hasLink}-${saves}`} id="default" provider={provider} hasLink={hasLink} thrivMeet={thrivMeet} />
      <label key={saves} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--navy)" }}>
        <input type="checkbox" name="moveBooked" /> Change sessions already booked too, except any given their own link
      </label>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <button className="pill pill-teal" disabled={pending} style={{ padding: "10px 20px", fontSize: 13.5, opacity: pending ? 0.6 : 1 }}>
          {pending ? "Saving…" : "Save"}
        </button>
        <span style={{ fontSize: 12, color: "var(--navy-soft)" }}>Links are encrypted and shown only in the client&apos;s account, never emailed.</span>
      </div>
      <Status state={state} />
    </form>
  );
}
