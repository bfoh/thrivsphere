"use client";

import * as React from "react";
import { useActionState } from "react";
import Link from "next/link";
import { changeEmployeeAction, hireAction } from "@/app/actions/ai-employees";
import { Card, FormField, Notice, field } from "@/components/admin/ui";
import type { Ability } from "@/lib/ai-team/employees";
import { initialAiTeamState } from "@/lib/ai-team/form-state";

/** What the form holds. Money is in US dollars, to the cent. */
export type EmployeeFormValues = {
  name: string;
  role: string;
  duties: string[];
  /** Each ability's key, and whether it is on. */
  tools: Record<string, boolean>;
  ownerId: string;
  taskBudget: number;
  monthlyBudget: number;
  weekly: number;
};

type Range = { min: number; max: number };
export type EmployeeFormLimits = { name: Range; role: Range; duties: { most: number; chars: number }; reason: Range; task: Range; monthly: Range; weekly: Range };

type Props = {
  initial: EmployeeFormValues;
  abilities: Ability[];
  owners: { id: string; name: string }[];
  limits: EmployeeFormLimits;
  /** Said once under the abilities: why nothing can be set to ask first yet. */
  askFirstLater: string;
} & (
  | { mode: "new"; /** A ready-made AI employee's key, or "blank". */ from: string }
  | { mode: "edit"; id: string; name: string; /** Its saved tests, when it has any: how many, and what running them is likely to cost. */ tests: { cases: number; /** What running them has usually cost, in US cents, at the limit it has now. */ likelyCents: number } | null }
);

const stack: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 18 };
const money: React.CSSProperties = { ...field, maxWidth: 160 };

/**
 * Hire an AI employee, or change one. A person writes its name, role and duties, chooses what it
 * may do from what the system can already do, and sets its limits. Its way of working and its
 * fixed rules are not typed here: the system writes them.
 */
export function EmployeeForm(props: Props) {
  const { initial, abilities, owners, limits } = props;
  const editing = props.mode === "edit";
  const [state, action, pending] = useActionState(editing ? changeEmployeeAction : hireAction, initialAiTeamState);
  const [duties, setDuties] = React.useState(initial.duties.length ? initial.duties : [""]);
  const [tools, setTools] = React.useState(initial.tools);
  const [spend, setSpend] = React.useState({ taskBudget: String(initial.taskBudget), monthlyBudget: String(initial.monthlyBudget), weekly: String(initial.weekly) });
  // Which of the two buttons was pressed, for its words while it works.
  const [intent, setIntent] = React.useState<"draft" | "on">("draft");

  const ownerListed = owners.some((o) => o.id === initial.ownerId);
  // What its saved tests would cost: each runs under the limit for one task as the form now has it.
  const testsMost = editing && props.tests ? props.tests.cases * (Number(spend.taskBudget) || 0) : 0;
  const testsLikely = editing && props.tests ? Math.min(Math.max(1, Math.round(props.tests.likelyCents / 100)), testsMost) : 0;
  const testsCost = testsLikely >= testsMost ? `up to $${testsMost}` : `about $${testsLikely}, at most $${testsMost}`;

  const does = abilities.filter((a) => !a.knows);
  const knows = abilities.filter((a) => a.knows);
  // More reach than it has now: an ability switched on, or a limit raised. The server decides for the record; this only warns.
  const widens =
    editing &&
    (abilities.some((a) => tools[a.key] && !initial.tools[a.key]) || Number(spend.taskBudget) > initial.taskBudget || Number(spend.monthlyBudget) > initial.monthlyBudget || Number(spend.weekly) > initial.weekly);

  const setDuty = (i: number, value: string) => setDuties((list) => list.map((d, j) => (j === i ? value : d)));
  const number = (name: keyof typeof spend, id: string, range: Range) => (
    <input id={id} name={name} type="number" inputMode={name === "weekly" ? "numeric" : "decimal"} required min={range.min} max={range.max} step={name === "weekly" ? 1 : 0.01} value={spend[name]} onChange={(e) => setSpend((s) => ({ ...s, [name]: e.target.value }))} style={money} />
  );

  return (
    <form
      // Submitted by hand: React clears a form after every action, even one that comes back with
      // an error, and everything would have to be typed again.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const pressed = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "on" ? "on" : "draft";
        fd.set("intent", pressed);
        setIntent(pressed);
        React.startTransition(() => action(fd));
      }}
      style={stack}
    >
      {editing ? <input type="hidden" name="id" value={props.id} /> : <input type="hidden" name="from" value={props.from} />}

      <Card title="Name and role">
        <div style={stack}>
          <FormField label="Name" htmlFor="e-name" hint="Shown only inside the back office. Name it for its job, not after a person.">
            <input id="e-name" name="name" type="text" required minLength={limits.name.min} maxLength={limits.name.max} defaultValue={initial.name} style={field} />
          </FormField>
          <FormField label="Role" htmlFor="e-role" hint="One or two sentences on what this AI employee is for.">
            <textarea id="e-role" name="role" rows={3} required minLength={limits.role.min} maxLength={limits.role.max} defaultValue={initial.role} style={{ ...field, resize: "vertical" }} />
          </FormField>
        </div>
      </Card>

      <Card title="Duties">
        <p className="ait-facts" style={{ marginTop: 0 }}>
          What it is expected to do, one line each. Write them as you would for a new colleague. Do not include anything about a client.
        </p>
        <ol className="ait-duties">
          {duties.map((duty, i) => (
            <li key={i}>
              {/* Two lines tall, so a duty can be read whole on a phone. A line break typed here is saved as a space. */}
              <textarea name="duty" rows={2} aria-label={`Duty ${i + 1}`} maxLength={limits.duties.chars} value={duty} onChange={(e) => setDuty(i, e.target.value)} style={{ ...field, resize: "vertical" }} />
              {duties.length > 1 && (
                <button type="button" className="pill pill-ghost" onClick={() => setDuties((list) => list.filter((_, j) => j !== i))} aria-label={`Remove duty ${i + 1}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ol>
        {duties.length < limits.duties.most && (
          <button type="button" className="pill pill-ghost" onClick={() => setDuties((list) => [...list, ""])} style={{ minHeight: 44, marginTop: 10 }}>
            Add a duty
          </button>
        )}
      </Card>

      <Card title="What it may do">
        <ul className="ait-abilities">
          {does.map((a) => {
            const fixed = a.always ?? a.locked;
            return (
              <li key={a.key}>
                <label htmlFor={`e-tool-${a.key}`}>
                  <strong>{a.label}</strong>
                  <small>{a.explains}</small>
                  {fixed && <small>{fixed}</small>}
                </label>
                <select
                  id={`e-tool-${a.key}`}
                  name={fixed ? undefined : `tool:${a.key}`}
                  value={a.always || (!a.locked && tools[a.key]) ? "auto" : "off"}
                  disabled={!!fixed}
                  onChange={(e) => setTools((t) => ({ ...t, [a.key]: e.target.value === "auto" }))}
                  style={field}
                >
                  <option value="auto">Does this on its own</option>
                  <option value="ask" disabled>
                    Asks first (not yet)
                  </option>
                  <option value="off">Off</option>
                </select>
                {/* A fixed choice is still sent, so the server reads the same thing the person sees. */}
                {a.always && <input type="hidden" name={`tool:${a.key}`} value="auto" />}
              </li>
            );
          })}
        </ul>
        <p className="ait-facts">{props.askFirstLater}</p>
        <p className="ait-facts">Need something that is not here? An AI employee can only be given what the system can already do. The developer can add a new ability: ask for one on the AI employee&apos;s own page, once it is saved.</p>
      </Card>

      <Card title="What it knows">
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {knows.map((a) => (
            <label key={a.key} className="ait-check">
              <input type="checkbox" name={`tool:${a.key}`} value="auto" checked={!!tools[a.key]} onChange={(e) => setTools((t) => ({ ...t, [a.key]: e.target.checked }))} />
              <span>
                {a.knows}
                <small>{a.explains}</small>
              </span>
            </label>
          ))}
        </div>
        <p className="ait-facts">
          Facts, rules and methods you have taught the AI team are added by themselves. They are kept in <Link href="/admin/ai-team/training">Training</Link>.
        </p>
      </Card>

      <Card title="When it works">
        <p className="ait-facts" style={{ marginTop: 0 }}>
          Only when it is given a task. To have it do the same task every week or every month, add a regular duty on its own page once it is saved.
        </p>
      </Card>

      <Card title="Who looks after it">
        <FormField label="Looked after by" htmlFor="e-owner" hint="The person to ask about it. Its questions go to the AI team inbox, which everyone who uses the AI team can see.">
          {/* Whoever looked after it may have left: then nobody is chosen for them, and saving asks for a choice. */}
          <select id="e-owner" name="owner" required defaultValue={ownerListed ? initial.ownerId : ""} style={field}>
            {!ownerListed && <option value="">Choose who looks after it</option>}
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </FormField>
      </Card>

      <Card title="Spending, in US dollars">
        <div style={stack}>
          <FormField label="Monthly limit" htmlFor="e-monthly" hint={`Between $${limits.monthly.min} and $${limits.monthly.max}. When it is reached, this AI employee starts nothing new until next month.`}>
            {number("monthlyBudget", "e-monthly", limits.monthly)}
          </FormField>
          <FormField label="Usual limit for one task" htmlFor="e-task" hint={`Between $${limits.task.min} and $${limits.task.max}. Whoever gives a task can change it for that task. A task that reaches its limit stops and asks.`}>
            {number("taskBudget", "e-task", limits.task)}
          </FormField>
          <FormField label="Tasks it may be given each week" htmlFor="e-weekly" hint="This keeps down how much there is for a person to review.">
            {number("weekly", "e-weekly", limits.weekly)}
          </FormField>
        </div>
      </Card>

      {editing ? (
        <Card title="Why this change">
          <div style={stack}>
            <FormField label="Why are you making this change?" htmlFor="e-reason" hint="Kept with the change, in its history. Do not include anything about a client.">
              <input id="e-reason" name="reason" type="text" required minLength={limits.reason.min} maxLength={limits.reason.max} style={field} />
            </FormField>
            {props.tests && (
              <fieldset className="ait-choices">
                <legend className="ait-facts" style={{ margin: "0 0 4px" }}>
                  {props.name} has {props.tests.cases === 1 ? "a saved test" : `${props.tests.cases} saved tests`}.
                </legend>
                <label className="ait-choice">
                  <input type="radio" name="then" value="skip" defaultChecked />
                  <span>
                    <span className="ait-choice-text">Put the change into use now</span>
                    <span className="ait-choice-hint">Recorded as put into use without testing.</span>
                  </span>
                </label>
                <label className="ait-choice">
                  <input type="radio" name="then" value="test" />
                  <span>
                    <span className="ait-choice-text">Run {props.tests.cases === 1 ? "the saved test" : "the saved tests"} first</span>
                    <span className="ait-choice-hint">
                      Costs {testsCost}. The change comes into use when {props.tests.cases === 1 ? "it passes" : "they pass"}. Its name, who looks after it and its monthly and weekly limits change at once either way: a test does not check those.
                    </span>
                  </span>
                </label>
              </fieldset>
            )}
          </div>
        </Card>
      ) : (
        <Card title="Try it first">
          <p className="ait-facts" style={{ marginTop: 0 }}>
            Save it as a draft, then run a trial from its page. A trial is one task done for real that files nothing: you read what it would have filed. It costs about the same as one task. Nobody can give a draft a task.
          </p>
        </Card>
      )}

      {state.status === "error" && (
        <Notice tone="danger" live>
          <span>{state.message}</span>
        </Notice>
      )}
      {widens && (
        <Notice tone="warn">
          <span>This gives {editing ? props.name : "it"} more reach. Everyone who uses the AI team will get an email saying what changed.</span>
        </Notice>
      )}

      {editing ? (
        <div>
          <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48, minWidth: 200 }}>
            {pending ? "Saving…" : "Save the change"}
          </button>
          {!widens && <p className="ait-facts">Everyone who uses the AI team gets an email saying what changed. Any earlier version can be brought back from its history.</p>}
        </div>
      ) : (
        <div>
          <div className="ait-actions" style={{ marginTop: 0 }}>
            <button type="submit" value="draft" className="pill pill-teal" disabled={pending} style={{ minHeight: 48 }}>
              {pending && intent === "draft" ? "Saving…" : "Save as draft"}
            </button>
            <button type="submit" value="on" className="pill pill-ghost" disabled={pending} style={{ minHeight: 48 }}>
              {pending && intent === "on" ? "Switching on…" : "Save and switch on"}
            </button>
          </div>
          <p className="ait-facts">Once it is switched on it can be given tasks, and each task spends money, up to its limit. Everyone who uses the AI team gets an email saying it was hired.</p>
        </div>
      )}
    </form>
  );
}
