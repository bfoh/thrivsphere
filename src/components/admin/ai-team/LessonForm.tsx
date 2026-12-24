"use client";

import * as React from "react";
import { useActionState } from "react";
import { addLessonAction, saveLessonAction } from "@/app/actions/ai-training";
import { FormField, Notice, field } from "@/components/admin/ui";
import { initialAiTeamState } from "@/lib/ai-team/form-state";

const stack: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 18 };
const KINDS = ["rule", "fact", "method"] as const;
const KIND_LABEL: Record<string, string> = { rule: "Rule", fact: "Fact", method: "Method" };

export type LessonFormProps = {
  /** add: propose one by hand. accept: decide on a proposed one. reword: change one that is in force. */
  mode: "add" | "accept" | "reword";
  lesson?: { id: string; kind: string; title: string; body: string; employeeId: string | null };
  employees: { id: string; name: string }[];
  /** What each kind is, in a line. */
  kindHelp: Record<string, string>;
  /** The longest each part may be. */
  max: { title: number; rule: number; method: number; reason: number; phrase: number };
  /** Saved tests the decision would run first, and what running them is likely to cost, in words. */
  tests?: { cases: number; cost: string };
  /** Accepting saves the task this came from as a test. */
  willSave?: boolean;
};

/**
 * The wording of one fact, rule or method: its kind, its title, what it says and who it is for.
 * Accepting or changing one that has saved tests offers two buttons, because running the tests
 * costs money and skipping them is a decision that is recorded.
 */
export function LessonForm({ mode, lesson, employees, kindHelp, max, tests, willSave = false }: LessonFormProps) {
  const [state, action, pending] = useActionState(mode === "add" ? addLessonAction : saveLessonAction, initialAiTeamState);
  const [kind, setKind] = React.useState(lesson?.kind ?? "rule");
  const most = kind === "method" ? max.method : max.rule;
  const verb = mode === "accept" ? "Accept" : "Save";
  const several = (tests?.cases ?? 0) > 1;

  return (
    <form
      // Submitted by hand: React clears a form after every action, even one that comes back with
      // an error, and the wording would have to be typed again.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        React.startTransition(() => action(fd));
      }}
      style={stack}
    >
      {lesson && <input type="hidden" name="id" value={lesson.id} />}
      <input type="hidden" name="mode" value={mode} />

      <div>
        <p className="adm-label" id="l-kind">
          Kind
        </p>
        <div className="ait-choices" role="radiogroup" aria-labelledby="l-kind">
          {KINDS.map((k) => (
            <label key={k} className="ait-choice">
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
              <span className="ait-choice-text">
                {KIND_LABEL[k]}
                <span className="ait-choice-hint">{kindHelp[k]}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="adm-hint">This must never vary, whatever the task? Then it should not be taught: ask the developer to build it in.</p>
      </div>

      <FormField label="Title" htmlFor="l-title" hint="A few words that say what it is about.">
        <input id="l-title" name="title" type="text" required maxLength={max.title} defaultValue={lesson?.title} style={field} />
      </FormField>

      <FormField
        label={kind === "method" ? "The steps" : "Wording"}
        htmlFor="l-body"
        hint={`${kind === "rule" ? "AI employees read this exactly as you write it, at the start of every task. " : ""}Up to ${most.toLocaleString("en-GB")} characters. Nothing about a client, or anyone's contact details.`}
      >
        <textarea id="l-body" name="body" rows={kind === "method" ? 10 : 4} required maxLength={most} defaultValue={lesson?.body} style={{ ...field, resize: "vertical" }} />
      </FormField>

      <FormField label="Applies to" htmlFor="l-for">
        <select id="l-for" name="for" defaultValue={lesson ? (lesson.employeeId ?? "everyone") : (employees[0]?.id ?? "everyone")} style={field}>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
          <option value="everyone">Every AI employee</option>
        </select>
      </FormField>

      {mode === "accept" && willSave && (
        <FormField
          label="A phrase the result must never contain (optional)"
          htmlFor="l-phrase"
          hint="Accepting saves the task this came from as a test. The test is that task done again with nothing filed. If you give a phrase here, the test also fails when the result contains it."
        >
          <input id="l-phrase" name="phrase" type="text" maxLength={max.phrase} style={field} />
        </FormField>
      )}

      {mode !== "add" && (
        <FormField label={mode === "reword" ? "Why are you changing it?" : "Reason (optional)"} htmlFor="l-reason" hint="Kept with this wording, beside your name.">
          <input id="l-reason" name="reason" type="text" required={mode === "reword"} maxLength={max.reason} style={field} />
        </FormField>
      )}

      {state.status === "error" && (
        <Notice tone="danger" live>
          <span>{state.message}</span>
        </Notice>
      )}

      {mode === "add" ? (
        <div>
          <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48, minWidth: 200 }}>
            {pending ? "Saving…" : "Add as a proposal"}
          </button>
          <p className="adm-hint">Nothing changes until it is accepted.</p>
        </div>
      ) : tests && tests.cases > 0 ? (
        <div>
          <div className="ait-actions" style={{ marginTop: 0 }}>
            <button type="submit" name="then" value="test" className="pill pill-teal" disabled={pending} style={{ minHeight: 48 }}>
              {pending ? "Saving…" : `${verb} and run ${several ? `${tests.cases} saved tests` : "the saved test"}`}
            </button>
            <button type="submit" name="then" value="skip" className="pill pill-ghost" disabled={pending} style={{ minHeight: 48 }}>
              {verb} without testing
            </button>
          </div>
          <p className="adm-hint">
            Running {several ? "the saved tests" : "the saved test"} costs {tests.cost}. {several ? "Each is" : "It is"} an earlier task done again with nothing filed, to check the change before it is used: it comes into use only if{" "}
            {several ? "they pass" : "it passes"}. Without testing, it is in use from the next task, and that choice is recorded.
          </p>
        </div>
      ) : (
        <div>
          <button type="submit" name="then" value="skip" className="pill pill-teal" disabled={pending} style={{ minHeight: 48, minWidth: 200 }}>
            {pending ? "Saving…" : mode === "accept" ? "Accept" : "Save the new wording"}
          </button>
          <p className="adm-hint">It is in use from the next task.</p>
        </div>
      )}
    </form>
  );
}
