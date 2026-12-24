"use client";

import * as React from "react";
import { useActionState } from "react";
import { giveTaskAction } from "@/app/actions/ai-team";
import { FormField, Notice, field } from "@/components/admin/ui";
import { initialAiTeamState } from "@/lib/ai-team/form-state";
import { AUDIENCES, LENGTHS } from "@/lib/blog-rules";

/** An AI employee a task can be given to. Amounts are whole US dollars. */
export type Assignable = { id: string; name: string; kind: "blog" | "request"; usual: number; least: number };

const stack: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 18 };

/** Give an AI employee a task. The fields are the blog's own brief for one that drafts posts, and a plain request otherwise. */
export function GiveTaskForm({ employees, most, chosen, trial = false }: { employees: Assignable[]; most: number; chosen?: string; /** A trial: the task files nothing. */ trial?: boolean }) {
  const [state, action, pending] = useActionState(giveTaskAction, initialAiTeamState);
  const [id, setId] = React.useState(employees.find((e) => e.id === chosen)?.id ?? employees[0].id);
  const employee = employees.find((e) => e.id === id) ?? employees[0];
  const usual = employee.kind === "blog" ? "A blog draft usually costs $1 to $3. " : "";

  return (
    <form
      // Submitted by hand: React clears a form after every action, even one that comes back with
      // an error, and the brief would have to be typed again.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        React.startTransition(() => action(fd));
      }}
      style={stack}
    >
      {trial && <input type="hidden" name="trial" value="1" />}
      <FormField label="Who" htmlFor="t-who">
        <select id="t-who" name="employeeId" value={id} onChange={(e) => setId(e.target.value)} style={field}>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </FormField>

      {employee.kind === "blog" ? (
        <>
          <FormField label="Topic" htmlFor="t-topic" hint="What the post is about. Do not include anything about a client.">
            <input id="t-topic" name="topic" type="text" required maxLength={200} style={field} />
          </FormField>
          <FormField label="Who it is for" htmlFor="t-audience">
            <select id="t-audience" name="audience" defaultValue="general" style={field}>
              {AUDIENCES.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="The one thing a reader should take away" htmlFor="t-takeaway">
            <input id="t-takeaway" name="takeaway" type="text" maxLength={300} style={field} />
          </FormField>
          <FormField label="Length" htmlFor="t-length">
            <select id="t-length" name="length" defaultValue="standard" style={field}>
              {LENGTHS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Notes" htmlFor="t-notes">
            <textarea id="t-notes" name="notes" rows={4} maxLength={1500} style={{ ...field, resize: "vertical" }} />
          </FormField>
        </>
      ) : (
        <FormField label="What do you want done?" htmlFor="t-request" hint="Write it as you would to a colleague. Do not include anything about a client.">
          <textarea id="t-request" name="request" rows={6} required maxLength={2000} style={{ ...field, resize: "vertical" }} />
        </FormField>
      )}

      <FormField
        label="Spending limit for this task, in US dollars"
        htmlFor="t-budget"
        hint={`${usual}Between $${employee.least} and $${most}. ${trial ? "A trial that reaches its limit ends there, and asks nobody." : "If the task reaches its limit, it stops and asks you."}`}
      >
        {/* Keyed by the AI employee, so choosing another shows that one's usual limit. */}
        <input
          key={employee.id}
          id="t-budget"
          name="budget"
          type="number"
          inputMode="numeric"
          required
          min={employee.least}
          max={most}
          step={1}
          defaultValue={employee.usual}
          style={{ ...field, maxWidth: 160 }}
        />
      </FormField>

      {state.status === "error" && (
        <Notice tone="danger" live>
          <span>{state.message}</span>
        </Notice>
      )}

      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48, minWidth: 200 }}>
          {pending ? "Starting…" : trial ? "Run the trial" : "Give the task"}
        </button>
      </div>
    </form>
  );
}
