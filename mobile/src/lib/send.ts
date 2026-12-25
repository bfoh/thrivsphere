import * as React from "react";
import { ApiError, useApi } from "./api";

/** How the website answers one of its own forms. */
export type Answer = { status: string; message?: string; fieldErrors?: Record<string, string>; /** It may or may not have gone through. */ lost?: boolean };

const LOST = "We lost the connection and can't tell whether that went through. Please check before trying again.";

/** Sends one form, holds its button while it goes, and keeps what came back. */
export function useSend<T extends Answer = Answer>() {
  const api = useApi();
  const [busy, setBusy] = React.useState(false);
  const [answer, setAnswer] = React.useState<T | null>(null);
  const going = React.useRef(false);

  const send = React.useCallback(
    async (path: string, body: object): Promise<T> => {
      // A second tap before the button greys out must not book or pay twice.
      if (going.current) return { status: "busy" } as T;
      going.current = true;
      setBusy(true);
      // So that the same trouble twice is seen, and heard, twice.
      setAnswer(null);
      let next: T;
      try {
        next = await api.post<T>(path, body, 30_000);
      } catch (err) {
        const e = err as ApiError;
        const lost = e.status === 0 && e.code !== "unsent";
        next = { status: "error", message: lost ? LOST : e.message, lost } as T;
      }
      going.current = false;
      setBusy(false);
      setAnswer(next);
      return next;
    },
    [api]
  );

  const failed = answer?.status === "error" ? answer : null;
  return { send, busy, answer, message: failed?.message ?? null, errors: failed?.fieldErrors ?? {}, clear: () => setAnswer(null) };
}
