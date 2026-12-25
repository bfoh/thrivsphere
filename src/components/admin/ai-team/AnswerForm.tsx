"use client";

import * as React from "react";
import { answerAction, markReadAction } from "@/app/actions/ai-team";
import { FormField, field } from "@/components/admin/ui";
import { initialAiTeamState } from "@/lib/ai-team/form-state";
import { useKeptEntries } from "@/components/useKeptEntries";

const OWN = "own";

/**
 * The answer to an inbox item. Full-width choices, none chosen to begin with, and one button
 * that sits at the bottom of the screen on a phone. An item that asks nothing has one button:
 * "Mark as read".
 *
 * A question from an AI employee can also be answered in the person's own words, and the answer
 * can be saved as a proposed rule. What is typed is kept in state, because a form is cleared
 * after every action, even one that comes back with an error.
 */
export function AnswerForm({
  id,
  options,
  recommended,
  note,
  from,
  ownMax,
  ruleMax,
}: {
  id: string;
  options: string[];
  /** The option the asker suggests, by its place in the list. */
  recommended: number | null;
  /** What happens if nobody answers. */
  note: string | null;
  /** The AI employee that wrote the item and its options. Null when the system raised it. */
  from: string | null;
  /** The longest a person's own answer, and a rule saved from it, may be. */
  ownMax: number;
  ruleMax: number;
}) {
  const asks = options.length > 0;
  const { state, pending, form } = useKeptEntries(asks ? answerAction : markReadAction, initialAiTeamState);
  const [choice, setChoice] = React.useState<number | typeof OWN | null>(null);
  const [own, setOwn] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [rule, setRule] = React.useState("");
  const [ruleFor, setRuleFor] = React.useState("one");

  const answer = choice === OWN ? own.trim() : choice === null ? "" : options[choice];
  const ready = !asks || (choice !== null && answer !== "" && (!saving || rule.trim() !== ""));

  return (
    <form {...form}>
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
            {from && (
              <label className="ait-choice">
                <input type="radio" name="choice" value={OWN} required checked={choice === OWN} onChange={() => setChoice(OWN)} />
                <span className="ait-choice-text">Or write your own answer</span>
              </label>
            )}
          </fieldset>

          {choice === OWN && (
            <div style={{ marginTop: 12 }}>
              <FormField label="Your answer, in your own words" htmlFor="a-own" hint={`${from} reads this and carries on. Do not include anything about a client, or anyone's contact details.`}>
                <textarea id="a-own" name="own" rows={4} required maxLength={ownMax} value={own} onChange={(e) => setOwn(e.target.value)} style={{ ...field, resize: "vertical" }} />
              </FormField>
            </div>
          )}

          {from && (
            <div className="ait-save">
              <label className="ait-check">
                <input
                  type="checkbox"
                  name="saveRule"
                  value="1"
                  checked={saving}
                  onChange={(e) => {
                    setSaving(e.target.checked);
                    // Start from the answer, so there is something to edit.
                    if (e.target.checked && !rule.trim()) setRule(answer);
                  }}
                />
                <span>
                  Save this as a rule for next time
                  <small>It goes to Training as a proposed rule. Nothing changes until it is accepted there.</small>
                </span>
              </label>
              {saving && (
                <>
                  <FormField label="The rule" htmlFor="a-rule" hint="Write it so that it makes sense on its own, without the question. No details about a client or anyone else.">
                    <textarea id="a-rule" name="rule" rows={3} required maxLength={ruleMax} value={rule} onChange={(e) => setRule(e.target.value)} style={{ ...field, resize: "vertical" }} />
                  </FormField>
                  <FormField label="For" htmlFor="a-for">
                    <select id="a-for" name="ruleFor" value={ruleFor} onChange={(e) => setRuleFor(e.target.value)} style={field}>
                      <option value="one">{from}</option>
                      <option value="everyone">Every AI employee</option>
                    </select>
                  </FormField>
                </>
              )}
            </div>
          )}
        </>
      )}

      {state.status === "error" && (
        <p className="adm-error" role="alert">
          {state.message}
        </p>
      )}

      <div className="ait-bar">
        {note && <p className="ait-bar-note">{note}</p>}
        <button type="submit" className="pill pill-teal" disabled={pending || !ready}>
          {pending ? "Saving…" : asks ? "Send answer" : "Mark as read"}
        </button>
      </div>
    </form>
  );
}
