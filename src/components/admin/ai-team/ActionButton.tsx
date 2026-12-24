"use client";

import * as React from "react";
import { useActionState } from "react";
import { initialAiTeamState, type AiTeamFormState } from "@/lib/ai-team/form-state";

/**
 * A button that does one thing on the server and says so if it could not. Used where there is
 * nothing to fill in: hire, switch on, run again, mark as read.
 */
export function ActionButton({
  action,
  fields,
  children,
  busy,
  className = "pill pill-teal",
}: {
  action: (prev: AiTeamFormState, fd: FormData) => Promise<AiTeamFormState>;
  /** Sent with the button, as hidden fields. */
  fields?: Record<string, string>;
  children: React.ReactNode;
  /** The button's words while it is working. */
  busy?: string;
  className?: string;
}) {
  const [state, run, pending] = useActionState(action, initialAiTeamState);
  return (
    <form action={run}>
      {Object.entries(fields ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button type="submit" className={className} disabled={pending} style={{ minHeight: 44 }}>
        {pending ? (busy ?? children) : children}
      </button>
      {state.status === "error" && (
        <p className="adm-error" role="alert">
          {state.message}
        </p>
      )}
    </form>
  );
}
