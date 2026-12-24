"use client";

import * as React from "react";
import { useActionState } from "react";
import { saveTaskAsTestAction } from "@/app/actions/ai-training";
import { FormField, Notice, field } from "@/components/admin/ui";
import { initialAiTeamState } from "@/lib/ai-team/form-state";

const OUTCOMES = [
  { value: "filed", label: "It produces a result that passes every check", hint: "For a task it should be able to do." },
  { value: "nothing_filed", label: "It files nothing", hint: "For a task it should turn down, or ask about and stop." },
  { value: "either", label: "Either", hint: "Only the other choices below are checked." },
] as const;

/**
 * Save a task that has ended as a test: the same task, done again before a later change to the
 * AI employee comes into use, with nothing filed. The person chooses what the system checks.
 * What was typed stays put if the server says no.
 */
export function SaveAsTestForm({ taskId, title, went, phraseMax, titleMax }: { taskId: string; title: string; went: "well" | "wrong"; phraseMax: number; titleMax: number }) {
  const [state, action, pending] = useActionState(saveTaskAsTestAction, initialAiTeamState);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        React.startTransition(() => action(fd));
      }}
      style={{ display: "flex", flexDirection: "column", gap: 14, padding: "0 14px 14px" }}
    >
      <input type="hidden" name="id" value={taskId} />
      <p className="ait-facts" style={{ margin: 0 }}>
        The task is kept as it was given. Before a later change to this AI employee comes into use, it is done again with nothing filed, and the system checks what you choose here. Saving costs nothing. Each run costs what a task costs, and the cost is
        shown before the runs start.
      </p>
      <FormField label="Name" htmlFor="test-title" hint="What the test is for, in a few words.">
        <input id="test-title" name="title" defaultValue={title.slice(0, titleMax)} maxLength={titleMax} required style={field} />
      </FormField>
      <div>
        <p className="adm-label" id="test-outcome">
          When it is done again
        </p>
        <div className="ait-choices" role="radiogroup" aria-labelledby="test-outcome">
          {OUTCOMES.map((o) => (
            <label key={o.value} className="ait-choice">
              <input type="radio" name="outcome" value={o.value} defaultChecked={o.value === (went === "well" ? "filed" : "either")} />
              <span className="ait-choice-text">
                {o.label}
                <span className="ait-choice-hint">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <label className="ait-choice">
        <input type="checkbox" name="asked" value="1" />
        <span className="ait-choice-text">
          It asks a person before going on
          <span className="ait-choice-hint">For a task that leaves out something only a person can know.</span>
        </span>
      </label>
      <FormField label="The result must not contain" htmlFor="test-without" hint="Optional. A word or short phrase, such as one it wrongly used this time. Capital letters make no difference.">
        <input id="test-without" name="without" maxLength={phraseMax} style={field} />
      </FormField>
      <FormField label="The result must contain" htmlFor="test-containing" hint="Optional. A word or short phrase it left out and should always include.">
        <input id="test-containing" name="containing" maxLength={phraseMax} style={field} />
      </FormField>
      <FormField label="It costs less than" htmlFor="test-under" hint="Optional. In US dollars, such as 2.50.">
        <input id="test-under" name="under" inputMode="decimal" pattern="[0-9]*\.?[0-9]*" style={{ ...field, maxWidth: 160 }} />
      </FormField>
      {state.status === "error" && (
        <Notice tone="danger" live>
          <span>{state.message}</span>
        </Notice>
      )}
      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 44 }}>
          {pending ? "Saving…" : "Save as a test"}
        </button>
      </div>
    </form>
  );
}
