"use client";

import * as React from "react";
import { saveCaptionsAction } from "@/app/actions/ai-videos";
import { FormField, field } from "@/components/admin/ui";
import { useKeptEntries } from "@/components/useKeptEntries";
import { initialAiTeamState } from "@/lib/ai-team/form-state";
import { CAPTION, PLATFORMS, type MediaCaptions } from "@/lib/ai-team/media/caption-parts";
import { Problems } from "./ScriptForm";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [said, setSaid] = React.useState("");
  return (
    <button
      type="button"
      className="pill pill-ghost"
      style={{ minHeight: 44 }}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setSaid("Copied"),
          () => setSaid("Could not copy. Select the words instead.")
        )
      }
    >
      <span aria-live="polite">{said || `Copy the ${label}`}</span>
    </button>
  );
}

const named = (label: string) => (label.startsWith("YouTube") ? label : `${label} caption`);

/** The words to post with a video, each with a button that copies it. Nothing here posts anything. */
export function Captions({ captions }: { captions: MediaCaptions }) {
  return (
    <dl style={{ margin: 0, display: "grid", gap: 18 }}>
      {PLATFORMS.map(({ key, label }) => (
        <div key={key}>
          <dt className="adm-label">{label}</dt>
          <dd style={{ margin: 0 }}>
            <p style={{ margin: "0 0 10px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{captions[key]}</p>
            <CopyButton key={captions[key]} text={captions[key]} label={named(label)} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function CaptionsForm({ id, captions }: { id: string; captions: MediaCaptions | null }) {
  const { state, pending, form } = useKeptEntries(saveCaptionsAction, initialAiTeamState);
  return (
    <form {...form} style={{ display: "flex", flexDirection: "column", gap: 16, padding: "0 14px 14px" }}>
      <input type="hidden" name="id" value={id} />
      {PLATFORMS.map(({ key, label }) => (
        <FormField key={key} label={label} htmlFor={`c-${key}`} hint={key === "instagram" ? "Each caption needs the line “ThriveSphere is not an emergency service.” Use the brand kit's hashtags only." : undefined}>
          {key === "youtubeTitle" ? (
            <input id={`c-${key}`} name={key} type="text" required maxLength={CAPTION.title} defaultValue={captions?.[key]} style={field} />
          ) : (
            <textarea id={`c-${key}`} name={key} rows={7} required maxLength={CAPTION.most} defaultValue={captions?.[key]} style={{ ...field, resize: "vertical" }} />
          )}
        </FormField>
      ))}
      {state.status === "error" && <Problems message={state.message} />}
      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48 }}>
          {pending ? "Checking…" : "Save these words"}
        </button>
      </div>
    </form>
  );
}
