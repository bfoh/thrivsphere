"use client";

import * as React from "react";
import type { Checkin } from "@/lib/meet/service";
import { ApiError, getPanel, post } from "./api";

export type NotesStatus = "opening" | "saved" | "typing" | "saving" | "offline" | "conflict" | "filed";
export type NotesState = { loaded: boolean; notes: string; checkin: Checkin | null; status: NotesStatus };

/**
 * Notes that only the practitioner can open.
 *
 * Saved by our own server, encrypted, under their sign-in. They never touch
 * the meeting itself, so nothing a client's browser receives could hold them.
 * One save at a time, each building on the version before, so nothing typed
 * while a save is on its way is lost and no other window is overwritten.
 */
export class NotesDraft {
  private state: NotesState = { loaded: false, notes: "", checkin: null, status: "opening" };
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private saved = "";
  private saving: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly id: string) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  get = () => this.state;
  private set(change: Partial<NotesState>) {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((fn) => fn());
  }

  async load(): Promise<void> {
    try {
      const p = await getPanel(this.id);
      this.version = p.version;
      this.saved = p.notes;
      this.set({ loaded: true, notes: p.notes, checkin: p.checkin, status: p.filed && !p.notes ? "filed" : "saved" });
    } catch {
      this.set({ status: "offline" });
      this.later(5000, () => void this.load());
    }
  }
  /** The check-in alone, leaving the notes being typed as they are. */
  async loadCheckin(): Promise<void> {
    const p = await getPanel(this.id).catch(() => null);
    if (p) this.set({ checkin: p.checkin });
  }
  private later(ms: number, fn: () => void) {
    clearTimeout(this.timer);
    this.timer = setTimeout(fn, ms);
  }

  type(notes: string) {
    const conflict = this.state.status === "conflict";
    this.set({ notes, status: conflict ? "conflict" : "typing" });
    if (!conflict) this.later(900, () => void this.save());
  }

  save(): Promise<boolean> {
    clearTimeout(this.timer);
    this.saving ??= this.run().finally(() => (this.saving = null));
    return this.saving;
  }
  private async run(): Promise<boolean> {
    while (this.state.notes !== this.saved) {
      const text = this.state.notes;
      this.set({ status: "saving" });
      try {
        this.version = (await post(this.id, "notes", { text, version: this.version })).version;
        this.saved = text;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) this.set({ status: "conflict" });
        else {
          this.set({ status: "offline" });
          this.later(5000, () => void this.save());
        }
        return false;
      }
    }
    if (this.state.status !== "filed") this.set({ status: "saved" });
    return true;
  }

  /** The page is closing: send what's left, without waiting for an answer. */
  last() {
    if (this.state.notes !== this.saved && !this.saving && this.state.status !== "conflict") {
      void post(this.id, "notes", { text: this.state.notes, version: this.version }, { keepalive: true }).then((r) => {
        this.version = r.version;
      }, () => {});
      this.saved = this.state.notes;
    }
  }

  async file(agreedActions: string): Promise<void> {
    if (!(await this.save())) throw new Error("Your notes haven't saved yet. Check your connection and try again.");
    const r = await post(this.id, "file", { version: this.version, agreedActions });
    this.version = r.version;
    this.saved = "";
    this.set({ notes: "", status: "filed" });
  }
}

export function useNotes(id: string, on: boolean): { draft: NotesDraft; state: NotesState } {
  const [draft] = React.useState(() => new NotesDraft(id));
  const state = React.useSyncExternalStore(draft.subscribe, draft.get, draft.get);
  React.useEffect(() => {
    if (!on) return;
    void draft.load();
    const last = () => draft.last();
    window.addEventListener("pagehide", last);
    return () => {
      window.removeEventListener("pagehide", last);
      last();
    };
  }, [draft, on]);
  return { draft, state };
}
export type PrivateNotes = ReturnType<typeof useNotes>;
