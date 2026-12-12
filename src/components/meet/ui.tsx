"use client";

import * as React from "react";

/** Line icons on one 24px grid, one stroke weight, like the back office's. */
const PATHS = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  micOff: <><path d="M9 9v2a3 3 0 0 0 5 2.2M15 10.5V6a3 3 0 0 0-5.7-1.3M5.5 11.5A6.5 6.5 0 0 0 16 16.6M18.5 11.5a6.5 6.5 0 0 1-.6 2.7M12 18v3M4 3.5l16 17" /></>,
  camera: <><rect x="3" y="6.5" width="12.5" height="11" rx="2.5" /><path d="m15.5 10.5 5-3v9l-5-3" /></>,
  cameraOff: <><path d="M8 6.5h5A2.5 2.5 0 0 1 15.5 9v1.5l5-3v9l-3-1.8M15.5 15.2A2.5 2.5 0 0 1 13 17.5H5.5A2.5 2.5 0 0 1 3 15V9c0-1 .6-1.9 1.5-2.3M4 3.5l16 17" /></>,
  screen: <><rect x="3" y="4.5" width="18" height="12.5" rx="2" /><path d="M9 20.5h6M12 13.5v-6m0 0L9.5 10M12 7.5l2.5 2.5" /></>,
  chat: <path d="M4 18.5V7a2.5 2.5 0 0 1 2.5-2.5h11A2.5 2.5 0 0 1 20 7v6.5a2.5 2.5 0 0 1-2.5 2.5H8z" />,
  people: <><circle cx="9" cy="8.5" r="3.3" /><path d="M3 19c.5-3.3 2.9-5 6-5s5.5 1.7 6 5M15.5 5.5a3.2 3.2 0 0 1 0 6M17 14.3c2.3.5 3.7 2.1 4 4.7" /></>,
  hand: <path d="M7.5 12.5V6.3a1.4 1.4 0 0 1 2.8 0V11m0-6a1.4 1.4 0 0 1 2.8 0v6m0-4.7a1.4 1.4 0 0 1 2.8 0v5.2m0-3a1.4 1.4 0 0 1 2.8 0v5.8a6.7 6.7 0 0 1-6.7 6.7c-2.5 0-4.2-1-5.4-3L4 13.7a1.4 1.4 0 0 1 2.4-1.5l1.1 1.6" />,
  smile: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14c.8 1.3 2 2 3.5 2s2.7-.7 3.5-2M9 9.7v.1M15 9.7v.1" /></>,
  more: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth="3" />,
  leave: <path d="M4 14.5c-.8-3.8 3-6.5 8-6.5s8.8 2.7 8 6.5c-.1.7-.7 1.1-1.4 1l-2.9-.5c-.6-.1-1-.6-1-1.2v-1.6a10 10 0 0 0-5.4 0v1.6c0 .6-.4 1.1-1 1.2l-2.9.5c-.7.1-1.3-.3-1.4-1z" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2.2" /><circle cx="9" cy="17" r="2.2" /></>,
  grid: <><rect x="4" y="4.5" width="7" height="6.5" rx="1.4" /><rect x="13" y="4.5" width="7" height="6.5" rx="1.4" /><rect x="4" y="13" width="7" height="6.5" rx="1.4" /><rect x="13" y="13" width="7" height="6.5" rx="1.4" /></>,
  speaker: <><rect x="4" y="4.5" width="16" height="10" rx="1.6" /><path d="M5 19h3M10.5 19h3M16 19h3" /></>,
  pin: <path d="M9 4.5h6l-.7 5.5 2.7 3.5H7L9.7 10zM12 13.5V20" />,
  full: <path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" />,
  pip: <><rect x="3" y="5" width="18" height="14" rx="2" /><rect x="12" y="11.5" width="7" height="5.5" rx="1" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  unlock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2.2" /><path d="M8 10.5V8a4 4 0 0 1 7.7-1.5" /></>,
  shield: <><path d="M12 3.5 5 6v5.5c0 4.2 2.8 7.4 7 9 4.2-1.6 7-4.8 7-9V6z" /><path d="m9 12 2.2 2.2L15.2 10" /></>,
  pen: <path d="M4.5 19.5 6 14.5 16 4.5a2 2 0 0 1 3 0l.5.5a2 2 0 0 1 0 3l-10 10zM14 6.5l3.5 3.5" />,
  highlighter: <path d="m9 14 6.5-8.5 4 3L13 17H9zM9 17l-3 3H4l3-4.5M4 21h16" />,
  rubber: <path d="m4.5 14 8-8.5a2 2 0 0 1 2.9 0l3.6 3.6a2 2 0 0 1 0 2.9L12 19H8.5l-4-3.2a1.4 1.4 0 0 1 0-1.8zM9 9.5l6 6M12 19h8" />,
  board: <><rect x="3.5" y="4" width="17" height="12" rx="1.8" /><path d="M8 20.5l2-4.5M16 20.5 14 16M7.5 12c1.5-3 2.5-3 3.5-1s2 1.5 5-2" /></>,
  note: <><path d="M6.5 3.5h8L19 8v10.5a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" /><path d="M14 3.5V8.5h5M8 12.5h8M8 16h5.5" /></>,
  link: <path d="M10 13.5a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7l-1 1M14 10.5a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7l1-1" />,
  clip: <path d="m19 11.5-7.3 7.3a4.5 4.5 0 0 1-6.4-6.4l7.8-7.8a3 3 0 0 1 4.3 4.3l-7.7 7.7a1.5 1.5 0 0 1-2.2-2.1l7-7" />,
  send: <path d="M4.5 12 20 4.5 14.5 20l-3-6.5zM11.5 13.5 20 4.5" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  volume: <path d="M4.5 9.5v5h3.5l4.5 4v-13l-4.5 4zM16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />,
  flip: <path d="M4 11a8 8 0 0 1 14-4.5L20 8.5M20 4v4.5h-4.5M20 13a8 8 0 0 1-14 4.5L4 15.5M4 20v-4.5h4.5" />,
  signal: <path d="M5 18.5v-3M10 18.5v-6.5M15 18.5V8.5M20 18.5v-13" />,
  focus: <><circle cx="12" cy="12" r="3.2" /><path d="M12 3.5V6M12 18v2.5M3.5 12H6M18 12h2.5" /></>,
  keyboard: <><rect x="3" y="6.5" width="18" height="11" rx="2" /><path d="M7 10.5h.01M10.5 10.5h.01M14 10.5h.01M17 10.5h.01M8 14h8" /></>,
  bin: <path d="M5 7h14M10 4.5h4M7 7l.8 11.5a1.5 1.5 0 0 0 1.5 1.5h5.4a1.5 1.5 0 0 0 1.5-1.5L17 7" />,
  download: <path d="M12 4.5v10m0 0 4-4m-4 4-4-4M5 19.5h14" />,
  star: <path d="m12 4 2.4 5.1 5.6.7-4.1 3.8 1.1 5.5-5-2.7-5 2.7 1.1-5.5L4 9.8l5.6-.7z" />,
  breath: <><circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="6" opacity="0.6" /><circle cx="12" cy="12" r="9" opacity="0.3" /></>,
  swap: <path d="M5 8.5h12.5M14 5l3.5 3.5L14 12M19 15.5H6.5M10 12l-3.5 3.5L10 19" />,
  minimise: <path d="M6 12h12" />,
} satisfies Record<string, React.ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
      {PATHS[name]}
    </svg>
  );
}

/** A round button with a name that everyone gets: on hover, on focus, and read aloud. */
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { icon: IconName; label: string; tone?: "off" | "on" | "danger" | "plain"; badge?: number; size?: number; caption?: string }
>(function IconButton({ icon, label, tone, badge, size, caption, className, ...rest }, ref) {
  return (
    <button ref={ref} type="button" {...rest} aria-label={badge ? `${label}, ${badge} new` : label} data-tip={label} data-tone={tone} className={`tm-round ${className ?? ""}`}>
      <Icon name={icon} size={size} />
      {caption && <span className="tm-caption">{caption}</span>}
      {!!badge && <span className="tm-badge" aria-hidden>{badge > 9 ? "9+" : badge}</span>}
    </button>
  );
});

/** A window on top of everything. The browser keeps the keyboard inside it and closes it on Escape. */
export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const id = React.useId();
  React.useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="tm-dialog" data-wide={wide || undefined} aria-labelledby={id} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      {open && (
        <div className="tm-dialog-in">
          <header>
            <h2 id={id}>{title}</h2>
            <IconButton icon="close" label="Close" onClick={onClose} size={18} />
          </header>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** A small menu that opens from a button. Arrow keys move, Escape closes, focus goes back. */
export function Menu({ button, children, align = "center" }: { button: (p: { ref: React.Ref<HTMLButtonElement>; onClick: () => void; "aria-expanded": boolean; "aria-haspopup": "menu" }) => React.ReactNode; children: (close: () => void) => React.ReactNode; align?: "center" | "end" | "start" }) {
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  React.useEffect(() => {
    if (!open) return;
    const button = trigger.current;
    const items = () => [...(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled),a,input") ?? [])];
    items()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
      const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
      if (step && panel.current?.contains(document.activeElement)) {
        e.preventDefault();
        const all = items();
        all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
      }
    };
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", outside);
      // Back to where the keyboard was, unless something else has taken it.
      if (!document.activeElement || document.activeElement === document.body) button?.focus();
    };
  }, [open]);
  return (
    <span className="tm-menu-wrap">
      {button({ ref: trigger, onClick: () => setOpen((o) => !o), "aria-expanded": open, "aria-haspopup": "menu" })}
      {open && (
        <div ref={panel} className="tm-menu" data-align={align} role="menu">
          {children(close)}
        </div>
      )}
    </span>
  );
}

export function MenuItem({ icon, label, hint, danger, checked, ...rest }: { icon: IconName; label: string; hint?: string; danger?: boolean; checked?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" role={checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={checked} data-danger={danger || undefined} {...rest}>
      <Icon name={icon} size={19} />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      {checked && <Icon name="check" size={17} />}
    </button>
  );
}

export function Switch({ label, hint, on, onChange, disabled }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => Promise<unknown>; disabled?: boolean }) {
  // Moves as soon as it's pressed, so a second press means the opposite of the
  // first even before the server has answered. Presses are sent one at a time.
  const [want, setWant] = React.useState<boolean | null>(null);
  const presses = React.useRef(0);
  const line = React.useRef<Promise<unknown>>(Promise.resolve());
  const shown = want ?? on;
  const press = () => {
    const mine = ++presses.current;
    setWant(!shown);
    line.current = line.current
      .then(() => onChange(!shown))
      .catch(() => {})
      .then(() => void (mine === presses.current && setWant(null)));
  };
  return (
    <button type="button" role="switch" aria-checked={shown} className="tm-switch" disabled={disabled} onClick={press}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <i aria-hidden />
    </button>
  );
}

/** The time now, by the server's clock, so a wrong clock on a phone doesn't matter. */
export function useNow(offset: number, every = 1000): number {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    const tick = () => setNow(Date.now() + offset);
    tick();
    const t = setInterval(tick, every);
    return () => clearInterval(t);
  }, [offset, every]);
  return now ?? 0;
}

export const initials = (name: string) => name.split(/\s+/).map((w) => /[\p{L}\p{N}]/u.exec(w)?.[0] ?? "").join("").slice(0, 2).toUpperCase();

const LONDON = "Europe/London";
export const timeOf = (iso: string | number) => new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const dayOf = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, weekday: "long", day: "numeric", month: "long" }).format(new Date(iso));
export function lengthOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${p(Math.floor(s / 60))}:${p(s % 60)}`;
}
/** "in 2 hours 5 minutes", for a meeting that isn't open yet. */
export function untilText(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(mins / 1440);
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (days >= 1) return unit(days, "day");
  const h = Math.floor(mins / 60);
  return [h ? unit(h, "hour") : "", mins % 60 ? unit(mins % 60, "minute") : ""].filter(Boolean).join(" ");
}
