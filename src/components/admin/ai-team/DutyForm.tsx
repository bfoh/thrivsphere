"use client";

import * as React from "react";
import { useActionState } from "react";
import { addDutyAction } from "@/app/actions/ai-duties";
import { FormField, Notice, field } from "@/components/admin/ui";
import { initialAiTeamState } from "@/lib/ai-team/form-state";

const stack: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 18 };
const short: React.CSSProperties = { ...field, maxWidth: 220 };

/**
 * Set a regular duty for one AI employee: what to do each time, when, and the most each run may
 * spend. Amounts are whole US dollars. `weekdays` and `days` are the names to choose from, in
 * order: Monday first, and the 1st to the 28th.
 */
export function DutyForm({ employeeId, least, most, usual, weekdays, days }: { employeeId: string; least: number; most: number; usual: number; weekdays: readonly string[]; days: readonly string[] }) {
  const [state, action, pending] = useActionState(addDutyAction, initialAiTeamState);
  const [every, setEvery] = React.useState<"week" | "month">("week");

  return (
    <form
      // Submitted by hand: React clears a form after every action, even one that comes back with
      // an error, and the request would have to be typed again.
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        React.startTransition(() => action(fd));
      }}
      style={stack}
    >
      <input type="hidden" name="employeeId" value={employeeId} />

      <FormField label="What should it do each time?" htmlFor="d-request" hint="Write it as you would to a colleague. It is given in these same words every time. Do not include anything about a client.">
        <textarea id="d-request" name="request" rows={4} required minLength={10} maxLength={2000} style={{ ...field, resize: "vertical" }} />
      </FormField>

      <FormField label="How often" htmlFor="d-every">
        <select id="d-every" name="every" value={every} onChange={(e) => setEvery(e.target.value === "month" ? "month" : "week")} style={short}>
          <option value="week">Every week</option>
          <option value="month">Every month</option>
        </select>
      </FormField>

      {every === "week" ? (
        <FormField label="Day of the week" htmlFor="d-weekday">
          <select id="d-weekday" name="weekday" defaultValue="1" style={short}>
            {weekdays.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </select>
        </FormField>
      ) : (
        <FormField label="Day of the month" htmlFor="d-day" hint="Up to the 28th, so that it comes in every month.">
          <select id="d-day" name="day" defaultValue="1" style={short}>
            {days.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </select>
        </FormField>
      )}

      <FormField label="Time" htmlFor="d-time" hint="UK time. It starts within five minutes of this.">
        <input id="d-time" name="time" type="time" required defaultValue="07:00" step={300} style={{ ...field, maxWidth: 160 }} />
      </FormField>

      <FormField
        label="Spending limit for each run, in US dollars"
        htmlFor="d-budget"
        hint={`Between $${least} and $${most}. Every run may spend up to this. A run that reaches it stops and asks a person.`}
      >
        <input id="d-budget" name="budget" type="number" inputMode="numeric" required min={least} max={most} step={1} defaultValue={usual} style={{ ...field, maxWidth: 160 }} />
      </FormField>

      {state.status === "error" && (
        <Notice tone="danger" live>
          <span>{state.message}</span>
        </Notice>
      )}

      <div>
        <button type="submit" className="pill pill-teal" disabled={pending} style={{ minHeight: 48, minWidth: 200 }}>
          {pending ? "Saving…" : "Add this regular duty"}
        </button>
      </div>
    </form>
  );
}
