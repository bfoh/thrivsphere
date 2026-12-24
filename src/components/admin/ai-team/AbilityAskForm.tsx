"use client";

import * as React from "react";
import { useActionState } from "react";
import { askForAbilityAction } from "@/app/actions/ai-employees";
import { FormField, Notice, field } from "@/components/admin/ui";
import { initialAiTeamState } from "@/lib/ai-team/form-state";

/** Ask the developer for an ability the system does not have yet. What was typed stays put if the server says no. */
export function AbilityAskForm({ employeeId, max }: { employeeId: string; max: number }) {
  const [state, action, pending] = useActionState(askForAbilityAction, initialAiTeamState);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        React.startTransition(() => action(fd));
      }}
      style={{ display: "flex", flexDirection: "column", gap: 12, padding: "0 14px 14px" }}
    >
      <input type="hidden" name="id" value={employeeId} />
      <FormField label="What do you want it to be able to do?" htmlFor="ability-words" hint="Say what it would do and what it would need to see. The developer reads this, builds it if it can be done safely, and it then appears in the list above. Do not include anything about a client.">
        <textarea id="ability-words" name="words" rows={3} required maxLength={max} style={{ ...field, resize: "vertical" }} />
      </FormField>
      {state.status === "error" && (
        <Notice tone="danger" live>
          <span>{state.message}</span>
        </Notice>
      )}
      <div>
        <button type="submit" className="pill pill-ghost" disabled={pending} style={{ minHeight: 44 }}>
          {pending ? "Sending…" : "Send to the developer"}
        </button>
      </div>
    </form>
  );
}
