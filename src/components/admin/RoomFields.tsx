"use client";

import * as React from "react";
import { PROVIDER_CHOICES, type Provider } from "@/lib/meet/rules";

const control: React.CSSProperties = { fontFamily: "inherit", fontSize: 13.5, padding: "9px 12px", borderRadius: 8, border: "1px solid var(--a-line-strong)", background: "#fff" };
const label: React.CSSProperties = { fontSize: 12.5, fontWeight: 700, color: "var(--navy)", display: "block", marginBottom: 5 };

const HINT: Partial<Record<Provider, string>> = {
  google_meet: "https://meet.google.com/…",
  zoom: "https://zoom.us/j/…",
  external_link: "https://…",
};

/**
 * Where a session takes place, and its link.
 *
 * ThrivMeet needs no link. A saved one is kept as the room to fall back on if
 * ThrivMeet is ever unavailable.
 */
export function RoomFields({ id, provider, hasLink, thrivMeet }: { id: string; provider: string; hasLink: boolean; thrivMeet: boolean }) {
  const choices = PROVIDER_CHOICES.filter((c) => thrivMeet || c.value !== "thrivmeet");
  const [chosen, setChosen] = React.useState<Provider>(choices.find((c) => c.value === provider)?.value ?? "external_link");
  const own = chosen === "thrivmeet";
  return (
    <>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div>
          <label htmlFor={`provider-${id}`} style={label}>Where</label>
          <select id={`provider-${id}`} name="provider" value={chosen} onChange={(e) => setChosen(e.target.value as Provider)} style={control}>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
        </div>
        <div style={{ flex: "1 1 280px" }}>
          <label htmlFor={`link-${id}`} style={label}>{own ? "Backup room link (optional)" : "Joining link"}</label>
          <input
            id={`link-${id}`}
            name="meetingLink"
            type="url"
            required={!own && !hasLink}
            placeholder={hasLink ? "Link saved. Paste a new one to replace it" : own ? "A Zoom or Google Meet room, just in case" : HINT[chosen]}
            style={{ ...control, width: "100%", boxSizing: "border-box" }}
          />
        </div>
      </div>
      {hasLink && (
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--navy)" }}>
          <input type="checkbox" name="removeLink" /> Remove the saved link
        </label>
      )}
    </>
  );
}
