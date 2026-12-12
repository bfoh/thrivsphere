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

export function TeamCallForm({ today, engines }: { today: string; engines: boolean }) {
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
        {engines && (
          <FormField label="Using" htmlFor="call-engine">
            <select id="call-engine" name="engine" defaultValue="" style={field}>
              <option value="">Whatever is set below</option>
              <option value="livekit">LiveKit</option>
              <option value="direct">A direct call (two people)</option>
            </select>
          </FormField>
        )}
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

const grid: React.CSSProperties = { display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" };

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset style={{ display: "grid", gap: 14, margin: 0, padding: "18px 0 0", border: 0, borderTop: "1px solid var(--a-line)" }}>
      <legend style={{ float: "left", width: "100%", padding: 0, fontWeight: 800, color: "var(--navy)" }}>{title}</legend>
      {children}
    </fieldset>
  );
}

export function MeetSettingsForm({ settings, setUp }: { settings: Settings; setUp: { livekit: boolean; direct: boolean } }) {
  const { state, pending, onSubmit } = useKeptForm(saveMeetSettings, initialMeetFormState);
  const number = (name: keyof Settings, label: string, min: number, max: number, hint?: string) => (
    <FormField label={label} htmlFor={name} hint={hint}>
      <input id={name} name={name} type="number" min={min} max={max} required defaultValue={Number(settings[name])} style={field} />
    </FormField>
  );
  const tick = (name: keyof Settings, label: string, hint: string) => (
    <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontWeight: 700, color: "var(--navy)" }}>
      <input type="checkbox" name={name} defaultChecked={settings[name] === true} style={{ marginTop: 3, flex: "none" }} />
      <span>
        {label}
        <span className="adm-hint" style={{ display: "block", fontWeight: 400 }}>{hint}</span>
      </span>
    </label>
  );
  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 22 }}>
      {tick("enabled", "ThrivMeet is on", "Turned off, everyone is sent to the backup room saved with their session, if there is one.")}

      <Group title="Video service">
        <FormField label="Use for new meetings" htmlFor="engineMode" hint="A meeting keeps the service it started with. Three or more people always use LiveKit.">
          <select id="engineMode" name="engineMode" defaultValue={settings.engineMode} style={{ ...field, maxWidth: 420 }}>
            <option value="livekit">LiveKit for everything</option>
            <option value="direct">Direct calls for two people, LiveKit for more</option>
            <option value="automatic">Choose for me</option>
          </select>
        </FormField>
        {tick("livekitEnabled", "LiveKit", setUp.livekit ? "Set up. Works for any number of people." : "Not set up: it needs the three LiveKit settings in Vercel.")}
        {tick("directEnabled", "Direct calls", setUp.direct ? "Set up. For two people, from one browser to the other, with Cloudflare passing it along." : "Not set up: they need the two Cloudflare settings in Vercel.")}
        {tick("failover", "Let a failing call move to the other service", "Both people are told, and are back within a few seconds at the same address. Never more than three times in one meeting.")}
        {tick("relayOnly", "Keep internet addresses private", "Direct calls always go through Cloudflare's relay, so neither person could learn the other's internet address. Turned off, some calls connect faster, but a browser can see where the other person is connecting from.")}
      </Group>

      <Group title="In a meeting">
        <div style={grid}>
          {number("earlyMinutes", "Opens this many minutes early", 0, 60)}
          {number("graceMinutes", "Stays open this many minutes after", 0, 60)}
          {number("maxPeople", "Most people in one meeting", 2, 100)}
          <FormField label="Picture quality to begin with" htmlFor="defaultQuality">
            <select id="defaultQuality" name="defaultQuality" defaultValue={settings.defaultQuality} style={field}>
              <option value="full">As good as the connection allows</option>
              <option value="low">Low, to save data</option>
            </select>
          </FormField>
        </div>
        {tick("guestsAllowed", "Hosts can invite a guest", "An interpreter or family member, with a link of their own. They still wait to be let in.")}
        {tick("shareDefault", "Everyone can share their screen", "How a meeting starts. The host can change it during the call.")}
        {tick("chatDefault", "Everyone can use chat and send files", "How a meeting starts. The host can change it during the call.")}
        <p className="adm-hint" style={{ margin: 0 }}>Everyone waits to be let in, and nothing is recorded or transcribed. Those aren&apos;t settings.</p>
      </Group>

      <Group title="Monthly allowances">
        <div style={grid}>
          {number("includedMinutes", "LiveKit minutes", 1, 10_000_000, "Free plan: 5,000")}
          {number("includedGb", "LiveKit data (GB)", 1, 1_000_000, "Free plan: 50")}
          {number("relayIncludedGb", "Cloudflare relay data (GB)", 1, 1_000_000, "Free: 1,000. After that Cloudflare charges")}
          <FormField label="Email a warning at (%)" htmlFor="warnAt">
            <input id="warnAt" name="warnAt" defaultValue={settings.warnAt.join(", ")} style={field} />
          </FormField>
          {number("fallbackAt", "Avoid a service from (%)", 50, 100, "With Choose for me, new meetings use the other service. New LiveKit bookings use the practitioner's own link, if they have one. Calls already going on are left alone")}
        </div>
      </Group>

      <div>
        <button className="pill pill-teal" style={pill} disabled={pending}>{pending ? "Saving…" : "Save"}</button>
      </div>
      {state.status !== "idle" && <Notice tone={state.status === "ok" ? "ok" : "danger"} live>{state.message}</Notice>}
    </form>
  );
}
