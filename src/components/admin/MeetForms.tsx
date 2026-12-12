"use client";

import * as React from "react";
import { saveMeetSettings, startTeamCall } from "@/app/actions/meet";
import { initialMeetFormState } from "@/lib/meet/admin-state";
import type { Settings } from "@/lib/meet/rules";
import { useKeptForm } from "./useKeptForm";
import { FormField, Notice, field } from "./ui";

const pill: React.CSSProperties = { padding: "10px 20px", fontSize: 13.5 };
const row: React.CSSProperties = { display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end" };

export function CopyLink({ path }: { path: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      className="pill pill-ghost" style={pill}
      onClick={() =>
        navigator.clipboard.writeText(new URL(path, window.location.origin).href).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2500);
          },
          () => setCopied(false)
        )
      }
    >
      <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
    </button>
  );
}

export function TeamCallForm({ today }: { today: string }) {
  const { state, pending, onSubmit } = useKeptForm(startTeamCall, initialMeetFormState);
  const [when, setWhen] = React.useState<"now" | "later">("now");
  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 16 }}>
      <div style={row}>
        <FormField label="When" htmlFor="call-when">
          <select id="call-when" name="when" value={when} onChange={(e) => setWhen(e.target.value as "now" | "later")} style={field}>
            <option value="now">Now</option>
            <option value="later">At a set time</option>
          </select>
        </FormField>
        {when === "later" && (
          <>
            <FormField label="Date" htmlFor="call-date">
              <input id="call-date" name="date" type="date" min={today} defaultValue={today} required style={field} />
            </FormField>
            <FormField label="Start (UK time)" htmlFor="call-time">
              <input id="call-time" name="time" type="time" step={300} required style={field} />
            </FormField>
          </>
        )}
        <FormField label="For" htmlFor="call-minutes">
          <select id="call-minutes" name="minutes" defaultValue="60" style={field}>
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
            <option value="90">1½ hours</option>
            <option value="120">2 hours</option>
          </select>
        </FormField>
        <button className="pill pill-teal" style={pill} disabled={pending}>{pending ? "Setting up…" : when === "now" ? "Start a call" : "Set up the call"}</button>
      </div>
      {state.status === "error" && <Notice tone="danger" live>{state.message}</Notice>}
      {state.status === "ok" && state.path && (
        <Notice tone="ok" live>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <span>{state.message}</span>
            <a href={state.path} className="pill pill-teal" style={pill}>Open it</a>
            <CopyLink path={state.path} />
          </div>
        </Notice>
      )}
    </form>
  );
}

export function MeetSettingsForm({ settings }: { settings: Settings }) {
  const { state, pending, onSubmit } = useKeptForm(saveMeetSettings, initialMeetFormState);
  const number = (name: keyof Settings, label: string, min: number, max: number, hint?: string) => (
    <FormField label={label} htmlFor={name} hint={hint}>
      <input id={name} name={name} type="number" min={min} max={max} required defaultValue={Number(settings[name])} style={field} />
    </FormField>
  );
  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 18 }}>
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontWeight: 700, color: "var(--navy)" }}>
        <input type="checkbox" name="enabled" defaultChecked={settings.enabled} style={{ marginTop: 3 }} />
        <span>
          ThrivMeet is on
          <span className="adm-hint" style={{ display: "block", fontWeight: 400 }}>Turned off, everyone is sent to the backup room saved with their session, if there is one.</span>
        </span>
      </label>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {number("earlyMinutes", "Opens this many minutes early", 0, 60)}
        {number("graceMinutes", "Stays open this many minutes after", 0, 60)}
        {number("includedMinutes", "Minutes included each month", 1, 10_000_000, "LiveKit's free plan: 5,000")}
        {number("includedGb", "Data included each month (GB)", 1, 1_000_000, "LiveKit's free plan: 50")}
        <FormField label="Email a warning at (%)" htmlFor="warnAt">
          <input id="warnAt" name="warnAt" defaultValue={settings.warnAt.join(", ")} style={field} />
        </FormField>
        {number("fallbackAt", "Use other rooms from (%)", 50, 100, "New bookings then use the practitioner's own link, if they have one")}
      </div>
      <div>
        <button className="pill pill-teal" style={pill} disabled={pending}>{pending ? "Saving…" : "Save"}</button>
      </div>
      {state.status !== "idle" && <Notice tone={state.status === "ok" ? "ok" : "danger"} live>{state.message}</Notice>}
    </form>
  );
}
