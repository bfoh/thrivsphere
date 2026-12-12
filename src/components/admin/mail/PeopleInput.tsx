"use client";

import * as React from "react";
import { isAddress, type Person } from "@/lib/mail/recipients";
import { alreadyIn, choose, pieceAt, suggest } from "@/lib/mail/suggest";
import { NavIcon } from "../NavIcon";
import { mailApi, peoplePath } from "./api";

export type People = { list: Person[]; load: (again?: boolean) => void; forget: (p: Person) => void };

/** People written to before. Fetched the first time it's needed, then kept for as long as the page is open. */
export function usePeople(): People {
  const [list, setList] = React.useState<Person[]>([]);
  const asked = React.useRef(false);
  const load = React.useCallback((again = false) => {
    if (asked.current && !again) return;
    asked.current = true;
    // Suggestions are a help, not a need: without them, typing works as before.
    mailApi<{ people: Person[] }>(peoplePath).then(
      (r) => setList(r.people),
      () => {
        asked.current = false;
      }
    );
  }, []);
  const forget = React.useCallback((p: Person) => {
    setList((l) => l.filter((x) => x.address !== p.address));
    void mailApi(peoplePath, { method: "DELETE", body: { address: p.address } }).catch(() => {});
  }, []);
  return React.useMemo(() => ({ list, load, forget }), [list, load, forget]);
}

/**
 * A text box that suggests people. With `several` it holds a list of
 * recipients and completes the one being typed; without, it is a search box
 * and a choice replaces what's there.
 */
export function PeopleInput({
  people,
  value,
  onChange,
  onChoose,
  several = false,
  others = [],
  ...input
}: {
  people: People;
  value: string;
  onChange: (value: string) => void;
  onChoose?: (p: Person) => void;
  several?: boolean;
  /** The other recipient fields, so nobody is offered twice. */
  others?: string[];
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const id = React.useId();
  const ref = React.useRef<HTMLInputElement>(null);
  const [cursor, setCursor] = React.useState<number | null>(null);
  const [active, setActive] = React.useState<number | null>(null);

  // Before the next key can arrive, or someone typing quickly would have it land elsewhere.
  const moveTo = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    if (moveTo.current === null) return;
    ref.current?.focus();
    ref.current?.setSelectionRange(moveTo.current, moveTo.current);
    moveTo.current = null;
  }, [value]);

  const typed = cursor === null ? "" : several ? pieceAt(value, cursor).typed : value;
  const shown = cursor === null ? [] : suggest(people.list, typed, several ? alreadyIn(value, ...others) : undefined);
  // Enter takes the first suggestion, but never in place of a whole address someone typed, nor of a search.
  const at = active !== null && active < shown.length ? active : several && shown.length > 0 && !isAddress(typed) ? 0 : -1;
  const close = () => {
    setCursor(null);
    setActive(null);
  };
  const pick = (p: Person) => {
    if (several) {
      const next = choose(value, cursor ?? value.length, p);
      onChange(next.text);
      moveTo.current = next.cursor;
    } else if (onChoose) onChoose(p);
    else onChange(p.address);
    close();
  };

  return (
    <span className="mail-people">
      <input
        {...input}
        ref={ref}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
        value={value}
        onFocus={() => people.load()}
        onBlur={close}
        onChange={(e) => {
          onChange(e.target.value);
          setCursor(e.target.selectionStart ?? e.target.value.length);
          setActive(null);
        }}
        onKeyDown={(e) => {
          if (shown.length === 0 || e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive(e.key === "ArrowDown" ? (at + 1) % shown.length : at <= 0 ? shown.length - 1 : at - 1);
          } else if (e.key === "Delete" && e.shiftKey && at >= 0) {
            e.preventDefault();
            people.forget(shown[at]);
          } else if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && several)) && at >= 0) {
            e.preventDefault();
            pick(shown[at]);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      />
      <ul id={`${id}-list`} role="listbox" aria-label="People you've written to" hidden={shown.length === 0}>
        {shown.map((p, i) => (
          <li key={p.address} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onPointerMove={() => i !== active && setActive(i)} onClick={() => pick(p)}>
            <span>
              {p.name && <strong>{p.name}</strong>}
              <span>{p.address}</span>
            </span>
            <button
              type="button"
              tabIndex={-1}
              className="mail-icon-btn"
              aria-label={`Stop suggesting ${p.address}`}
              title="Stop suggesting (Shift+Delete)"
              onClick={(e) => {
                e.stopPropagation();
                people.forget(p);
              }}
            >
              <NavIcon name="close" size={13} />
            </button>
          </li>
        ))}
      </ul>
    </span>
  );
}
