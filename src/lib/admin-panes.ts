/**
 * How each person has arranged the back office: the width of the menu, the
 * mail folders and the email list, and whether the menu is folded away. Kept
 * in a cookie so the server can draw the page the right way first time.
 */
export const PANES_COOKIE = "ts_panes";

export const PANES = {
  menu: { min: 208, max: 340, start: 252 },
  folders: { min: 172, max: 360, start: 216 },
  list: { min: 300, max: 640, start: 372 },
} as const;
export type PaneName = keyof typeof PANES;
export type Panes = Record<PaneName, number> & { menuClosed: boolean };

export const clampPane = (name: PaneName, width: number) =>
  Number.isFinite(width) ? Math.round(Math.min(PANES[name].max, Math.max(PANES[name].min, width))) : PANES[name].start;

/** Anything missing or odd falls back to the usual size. */
export function readPanes(value: string | undefined): Panes {
  const q = new URLSearchParams(value ?? "");
  const width = (name: PaneName) => (q.get(name) ? clampPane(name, Number(q.get(name))) : PANES[name].start);
  return { menu: width("menu"), folders: width("folders"), list: width("list"), menuClosed: q.get("closed") === "1" };
}

export const writePanes = (p: Panes) => `menu=${p.menu}&folders=${p.folders}&list=${p.list}${p.menuClosed ? "&closed=1" : ""}`;
