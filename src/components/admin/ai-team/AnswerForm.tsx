"use client";

import * as React from "react";
import { useActionState } from "react";
import { answerAction, markReadAction } from "@/app/actions/ai-team";
import { initialAiTeamState } from "@/lib/ai-team/form-state";

/**
 * The answer to an inbox item. Full-width choices, none chosen to begin with, and one button
 * that sits at the bottom of the screen on a phone. An item that asks nothing has one button:
 * "Mark as read".
 */
export function AnswerForm({
  id,
  options,
  recommended,
  note,
  from,
}: {
  id: string;
  options: string[];
  /** The option the asker suggests, by its place in the list. */
  recommended: number | null;
  /** What happens if nobody answers. */
  note: string | null;
  /** The AI employee that wrote the item and its options. Null when the system raised it. */
  from: string | null;
}) {
  const asks = options.length > 0;
  const [state, action, pending] = useActionState(asks ? answerAction : markReadAction, initialAiTeamState);
  const [choice, setChoice] = React.useState<number | null>(null);

  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      {asks && (
        <>
          <h2 className="ait-h" id="answer-h">
            Your answer
          </h2>
          {from && <p className="ait-sub">{from} wrote these options.</p>}
          <fieldset className="ait-choices" aria-labelledby="answer-h">
            {options.map((label, i) => (
              <label key={i} className="ait-choice">
                <input type="radio" name="choice" value={i} required checked={choice === i} onChange={() => setChoice(i)} />
                <span className="ait-choice-text">
                  {label}
                  {recommended === i && <span className="ait-choice-hint">{from ?? "The system"} suggests this</span>}
                </span>
              </label>
            ))}
          </fieldset>
        </>
      )}

      {state.status === "error" && (
        <p className="adm-error" role="alert">
          {state.message}
        </p>
      )}

      <div className="ait-bar">
        {note && <p className="ait-bar-note">{note}</p>}
        <button type="submit" className="pill pill-teal" disabled={pending || (asks && choice === null)}>
          {pending ? "Saving…" : asks ? "Send answer" : "Mark as read"}
        </button>
      </div>
    </form>
  );
}
