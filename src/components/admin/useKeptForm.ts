"use client";

import * as React from "react";

type Result = { status: string };

/**
 * A form whose entries stay put when the server says no.
 *
 * React empties a form after its action runs, even on an error, and leaves a
 * controlled menu showing one thing while the form holds another. This submits
 * the same action without that. `saves` goes up on each success: use it in a
 * key to clear the fields then.
 */
export function useKeptForm<S extends Result>(action: (prev: S, data: FormData) => Promise<S>, initial: S) {
  const [{ state, saves }, run, pending] = React.useActionState(
    async (prev: { state: S; saves: number }, data: FormData) => {
      const next = await action(prev.state, data);
      return { state: next, saves: prev.saves + (next.status === "ok" ? 1 : 0) };
    },
    { state: initial, saves: 0 }
  );
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    React.startTransition(() => run(data));
  };
  return { state, saves, pending, onSubmit };
}
