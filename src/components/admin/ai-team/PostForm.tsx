"use client";

import * as React from "react";
import { approvePostingAction, handedOverAction, setWeeklyCapAction, settleUnsureAction } from "@/app/actions/ai-posts";
import { FormField, field } from "@/components/admin/ui";
import { useKeptEntries } from "@/components/useKeptEntries";
import { initialAiTeamState } from "@/lib/ai-team/form-state";
import { CAPTION, type MediaCaptions } from "@/lib/ai-team/media/caption-parts";
import { PLATFORM_NAME, type PostPlatform } from "@/lib/ai-team/media/platforms/types";
import { Problems } from "./ScriptForm";

const choice: React.CSSProperties = { display: "flex", gap: 10, alignItems: "center", minHeight: 44 };
const box: React.CSSProperties = { width: 20, height: 20, flex: "none" };
const group: React.CSSProperties = { border: 0, margin: 0, padding: 0, minWidth: 0 };

export type PostFormProps = {
  id: string;
  /** The fingerprint of the video as this page shows it. */
  file: string;
  /** Every platform that is switched on. `why`: it cannot be chosen, and why. */
  platforms: { key: PostPlatform; why: string | null }[];
  captions: MediaCaptions | null;
  /** The first and last day it may go out, as "2026-12-25". */
  days: { first: string; last: string };
};

/** Approve the finished video for the platforms ticked. The words can be changed here, and what is approved is what stands in the form. */
export function PostForm({ id, file, platforms, captions, days }: PostFormProps) {
  const { state, pending, form } = useKeptEntries(approvePostingAction, initialAiTeamState);
  const [on, setOn] = React.useState<PostPlatform[]>([]);
  const [later, setLater] = React.useState(false);
  const names = platforms.filter((p) => on.includes(p.key)).map((p) => PLATFORM_NAME[p.key]);

  return (
    <form {...form} style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="file" value={file} />
      <fieldset style={{ ...group, display: "grid", gap: 14 }}>
        <legend className="adm-label" style={{ padding: 0 }}>
          Where to post it
        </legend>
        {platforms.map(({ key, why }) => (
          <div key={key}>
            <label style={choice}>
              <input type="checkbox" name={`on-${key}`} value="yes" disabled={!!why} checked={on.includes(key)} onChange={(e) => setOn((all) => (e.target.checked ? [...all, key] : all.filter((k) => k !== key)))} style={box} />
              <span>
                {PLATFORM_NAME[key]}
                {why && <span className="ait-facts"> · {why}</span>}
              </span>
            </label>
            {on.includes(key) && (
              <div style={{ display: "grid", gap: 12, marginTop: 6 }}>
                {key === "youtube" && (
                  <>
                    <FormField label="YouTube title" htmlFor="p-title">
                      <input id="p-title" name="title" type="text" required maxLength={CAPTION.title} defaultValue={captions?.youtubeTitle} style={field} />
                    </FormField>
                    <FormField label="Who can see it on YouTube" htmlFor="p-visibility" hint="Private is only you, so you can check it there first. You can change this on YouTube afterwards.">
                      <select id="p-visibility" name="visibility" defaultValue="private" style={field}>
                        <option value="private">Private: only you</option>
                        <option value="unlisted">Unlisted: anyone with the link</option>
                        <option value="public">Public: everyone</option>
                      </select>
                    </FormField>
                  </>
                )}
                <FormField label={key === "youtube" ? "YouTube description" : `${PLATFORM_NAME[key]} caption`} htmlFor={`p-${key}`} hint={key === "tiktok" ? "TikTok is posted by hand. Once approved, its page gives you the video and these words to copy." : undefined}>
                  <textarea id={`p-${key}`} name={`words-${key}`} rows={7} required maxLength={CAPTION.most} defaultValue={captions?.[key]} style={{ ...field, resize: "vertical" }} />
                </FormField>
              </div>
            )}
          </div>
        ))}
      </fieldset>

      <fieldset style={group}>
        <legend className="adm-label" style={{ padding: 0 }}>
          When
        </legend>
        <label style={choice}>
          <input type="radio" name="when" value="now" checked={!later} onChange={() => setLater(false)} style={box} />
          <span>Now</span>
        </label>
        <label style={choice}>
          <input type="radio" name="when" value="later" checked={later} onChange={() => setLater(true)} style={box} />
          <span>At a time I choose</span>
        </label>
        {later && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
            <FormField label="Day" htmlFor="p-date">
              <input id="p-date" name="date" type="date" required min={days.first} max={days.last} style={field} />
            </FormField>
            <FormField label="Time (UK)" htmlFor="p-time">
              <input id="p-time" name="time" type="time" required style={field} />
            </FormField>
          </div>
        )}
      </fieldset>

      {state.status === "error" && <Problems message={state.message} />}
      <div>
        <button type="submit" className="pill pill-teal" disabled={pending || !on.length} style={{ minHeight: 48 }}>
          {pending ? "Checking…" : !names.length ? "Approve and post" : `Approve for ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`}
        </button>
      </div>
    </form>
  );
}

/** For a post the system could not follow to its end: the person has looked, and says. */
export function UnsureForm({ id, platform }: { id: string; platform: PostPlatform }) {
  const { state, pending, form } = useKeptEntries(settleUnsureAction, initialAiTeamState);
  return (
    <form {...form} style={{ display: "grid", gap: 12, marginTop: 10 }}>
      <input type="hidden" name="id" value={id} />
      <FormField label={`Look at ${PLATFORM_NAME[platform]}. Is the video there?`} htmlFor={`u-${id}`}>
        <select id={`u-${id}`} name="there" required defaultValue="" style={field}>
          <option value="" disabled>
            Choose
          </option>
          <option value="yes">Yes, it is there</option>
          <option value="no">No, it is not there</option>
        </select>
      </FormField>
      <FormField label="Its link, if it is there (optional)" htmlFor={`l-${id}`}>
        <input id={`l-${id}`} name="link" type="url" inputMode="url" style={field} />
      </FormField>
      {state.status === "error" && <Problems message={state.message} />}
      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 44 }}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

/** TikTok, by hand: the person says it is posted. */
export function HandedOverForm({ id }: { id: string }) {
  const { state, pending, form } = useKeptEntries(handedOverAction, initialAiTeamState);
  return (
    <form {...form} style={{ display: "grid", gap: 12 }}>
      <input type="hidden" name="id" value={id} />
      <FormField label="The post's link (optional)" htmlFor="t-link" hint="In TikTok, open the post, press Share, then Copy link.">
        <input id="t-link" name="link" type="url" inputMode="url" style={field} />
      </FormField>
      {state.status === "error" && <Problems message={state.message} />}
      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48 }}>
          {pending ? "Saving…" : "I have posted it"}
        </button>
      </div>
    </form>
  );
}

export function WeeklyCapForm({ cap, most }: { cap: number; most: number }) {
  const { state, pending, form } = useKeptEntries(setWeeklyCapAction, initialAiTeamState);
  return (
    <form {...form} style={{ display: "grid", gap: 12, padding: "0 14px 14px" }}>
      <FormField label="Most posts on each platform in any seven days" htmlFor="w-cap">
        <input id="w-cap" name="cap" type="number" inputMode="numeric" min={1} max={most} required defaultValue={cap} style={{ ...field, maxWidth: 140 }} />
      </FormField>
      {state.status === "error" && <Problems message={state.message} />}
      <div>
        <button type="submit" className="pill pill-ghost" disabled={pending} style={{ minHeight: 44 }}>
          {pending ? "Saving…" : "Save the limit"}
        </button>
      </div>
    </form>
  );
}
