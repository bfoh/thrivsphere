"use client";

import * as React from "react";
import { useActionState } from "react";
import { refuseScriptAction, saveScriptAction } from "@/app/actions/ai-videos";
import { FormField, Notice, field } from "@/components/admin/ui";
import { initialAiTeamState } from "@/lib/ai-team/form-state";
import { useKeptEntries } from "@/components/useKeptEntries";

const stack: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 18 };

type Scene = { say: string; show: string; see: string; move: string };
const EMPTY: Scene = { say: "", show: "", see: "", move: "" };

export type ScriptFormProps = {
  /** A script that is being changed. Left out for a new one. */
  script?: { id: string; title: string; idea: string; scenes: { say: string; show: string[]; see: string; move: string }[]; look: Record<string, string> };
  /** The longest each part may be, and how many scenes a script may have. */
  max: { title: number; idea: number; say: number; showLines: number; showLine: number; note: number; scenes: number };
  least: { scenes: number };
  /** What the length is worked out from, and the shortest and longest a video may be, in seconds. */
  pace: { wordsASecond: number; leadIn: number; gap: number; tail: number; least: number; most: number };
};

const spokenWords = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** An error from the server: the first line says what happened, and each line after it is one problem. */
export function Problems({ message }: { message: string }) {
  const [first, ...rest] = message.split("\n");
  return (
    <Notice tone="danger" live>
      <div>
        <span>{first}</span>
        {rest.length > 0 && (
          <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
            {rest.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    </Notice>
  );
}

/**
 * A video's script: what the voice says and what is written on screen, scene by scene, with notes
 * for the motion designer on what is seen and how it moves. The words are checked when it is
 * saved, and nothing is made until a person approves it.
 */
export function ScriptForm({ script, max, least, pace }: ScriptFormProps) {
  const [state, action, pending] = useActionState(saveScriptAction, initialAiTeamState);
  const [scenes, setScenes] = React.useState<Scene[]>(() =>
    script ? script.scenes.map((s) => ({ say: s.say, show: s.show.join("\n"), see: s.see, move: s.move })) : Array.from({ length: Math.max(least.scenes, 3) }, () => ({ ...EMPTY }))
  );
  const change = (i: number, part: keyof Scene, value: string) => setScenes((all) => all.map((s, n) => (n === i ? { ...s, [part]: value } : s)));

  const used = scenes.filter((s) => s.say.trim());
  const words = used.reduce((n, s) => n + spokenWords(s.say), 0);
  const seconds = words ? Math.round(pace.leadIn + words / pace.wordsASecond + pace.gap * Math.max(0, used.length - 1) + pace.tail) : 0;
  const lengthNote = !words
    ? `A video runs ${pace.least} to ${pace.most} seconds. The voice says about ${pace.wordsASecond} words a second.`
    : `${words} spoken words: about ${seconds} seconds. ${seconds > pace.most ? `That is over the longest allowed, ${pace.most} seconds.` : seconds < pace.least ? `That is under the shortest allowed, ${pace.least} seconds.` : "That is within the limits."}`;

  return (
    <form
      // Submitted by hand: React clears a form after every action, even one that comes back with
      // an error, and the script would have to be typed again.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        React.startTransition(() => action(fd));
      }}
      style={stack}
    >
      {script && <input type="hidden" name="id" value={script.id} />}

      <FormField label="Title" htmlFor="v-title" hint="For your own use. It is not shown in the video.">
        <input id="v-title" name="title" type="text" required maxLength={max.title} defaultValue={script?.title} style={field} />
      </FormField>

      <FormField label="The idea (optional)" htmlFor="v-idea" hint="The idea of the video in a sentence or two, for the motion designer.">
        <textarea id="v-idea" name="idea" rows={2} maxLength={max.idea} defaultValue={script?.idea} style={{ ...field, resize: "vertical" }} />
      </FormField>

      {scenes.map((scene, i) => (
        <fieldset key={i} className="adm-card" style={{ margin: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          <legend className="adm-label" style={{ padding: "0 6px" }}>
            Scene {i + 1}
          </legend>
          <FormField label="What the voice says" htmlFor={`v-say-${i}`} hint="Spoken exactly as written. Write about ThriveSphere, not as it: no I, we or our.">
            <textarea id={`v-say-${i}`} name="say" rows={3} maxLength={max.say} value={scene.say} onChange={(e) => change(i, "say", e.target.value)} style={{ ...field, resize: "vertical" }} />
          </FormField>
          <FormField label="Words on screen" htmlFor={`v-show-${i}`} hint={`One line of words to a line here, up to ${max.showLines} lines. These are the only words the video may show in this scene.`}>
            <textarea id={`v-show-${i}`} name="show" rows={3} value={scene.show} onChange={(e) => change(i, "show", e.target.value)} style={{ ...field, resize: "vertical" }} />
          </FormField>
          <FormField label="What is seen (optional)" htmlFor={`v-see-${i}`} hint="A note for the motion designer. No people, faces or photographs: a video is made of type, shape and colour.">
            <textarea id={`v-see-${i}`} name="see" rows={2} maxLength={max.note} value={scene.see} onChange={(e) => change(i, "see", e.target.value)} style={{ ...field, resize: "vertical" }} />
          </FormField>
          <FormField label="How it moves (optional)" htmlFor={`v-move-${i}`}>
            <textarea id={`v-move-${i}`} name="move" rows={2} maxLength={max.note} value={scene.move} onChange={(e) => change(i, "move", e.target.value)} style={{ ...field, resize: "vertical" }} />
          </FormField>
          {scenes.length > least.scenes && (
            <div>
              <button type="button" className="pill pill-ghost" style={{ minHeight: 44 }} onClick={() => setScenes((all) => all.filter((_, n) => n !== i))}>
                Remove scene {i + 1}
              </button>
            </div>
          )}
        </fieldset>
      ))}

      {scenes.length < max.scenes && (
        <div>
          <button type="button" className="pill pill-ghost" style={{ minHeight: 44 }} onClick={() => setScenes((all) => [...all, { ...EMPTY }])}>
            Add a scene
          </button>
        </div>
      )}

      <p className="adm-hint" role="status" style={{ margin: 0 }}>
        {lengthNote}
      </p>

      <FormField
        label="The look of the whole video (optional)"
        htmlFor="v-look"
        hint="Notes for the motion designer, one to a line. A line can start with a name, such as “colours: navy and gold”."
      >
        <textarea
          id="v-look"
          name="look"
          rows={3}
          maxLength={max.note}
          defaultValue={script ? Object.entries(script.look).map(([k, v]) => (k === "notes" ? v : `${k}: ${v}`)).join("\n") : ""}
          style={{ ...field, resize: "vertical" }}
        />
      </FormField>

      {state.status === "error" && <Problems message={state.message} />}

      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48, minWidth: 200 }}>
          {pending ? "Checking…" : "Save the script"}
        </button>
        <p className="adm-hint">The words are checked against the advertising rules when you save. Nothing is made, and nothing is spent, until the script is approved on the next page.</p>
      </div>
    </form>
  );
}

/** Refuse a script, with the reason. Nothing was made, so nothing is undone. */
export function RefuseScriptForm({ id }: { id: string }) {
  const { state, pending, form } = useKeptEntries(refuseScriptAction, initialAiTeamState);
  return (
    <form {...form} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <input type="hidden" name="id" value={id} />
      <FormField label="Why are you refusing it?" htmlFor="v-reason" hint="Kept with the script.">
        <input id="v-reason" name="reason" type="text" required minLength={3} maxLength={500} style={field} />
      </FormField>
      {state.status === "error" && <Problems message={state.message} />}
      <div>
        <button type="submit" className="pill pill-ghost" disabled={pending} style={{ minHeight: 44 }}>
          {pending ? "Saving…" : "Refuse the script"}
        </button>
      </div>
    </form>
  );
}

/** The script as a person approves it: one button, with the fingerprint of the script this page showed. */
export function ApproveScriptForm({ id, hash, action, label }: { id: string; hash: string; action: typeof saveScriptAction; label: string }) {
  const [state, run, pending] = useActionState(action, initialAiTeamState);
  return (
    <form action={run} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="hash" value={hash} />
      {state.status === "error" && <Problems message={state.message} />}
      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48, minWidth: 220 }}>
          {pending ? "Making the voice…" : label}
        </button>
      </div>
    </form>
  );
}
