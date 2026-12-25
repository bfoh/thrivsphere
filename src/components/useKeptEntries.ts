"use client";

import * as React from "react";

/**
 * A form that keeps what was typed when the server says no.
 *
 * React empties a form after its action runs, even when the answer is an
 * error, so a refused session note was gone and had to be written again. This
 * runs the same action without that, and clears the form only once it is saved.
 *
 * Spread `form` on the <form>. The action stays on it for anyone who sends the
 * form before the page has finished loading. If a menu, radio or tick box is
 * held in state, put that state back in the form's onReset.
 */
export function useKeptEntries<S extends { status: string }>(
  action: (prev: Awaited<S>, data: FormData) => S | Promise<S>,
  initial: Awaited<S>
) {
  const [state, run, pending] = React.useActionState(action, initial);
  const sent = React.useRef<HTMLFormElement | null>(null);

  React.useEffect(() => {
    if (state.status !== "ok") return;
    sent.current?.reset();
    sent.current = null;
  }, [state]);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    sent.current = e.currentTarget;
    React.startTransition(() => run(data));
  };

  return { state, pending, form: { action: run, onSubmit } };
}
