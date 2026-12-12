/** The biggest 16:9 tiles that fit `n` people into a space: how many across, and how wide. */
export function bestGrid(n: number, width: number, height: number, gap = 12): { columns: number; width: number; height: number } {
  let best = { columns: 1, width: 0, height: 0 };
  for (let columns = 1; columns <= n; columns++) {
    const rows = Math.ceil(n / columns);
    const w = Math.min((width - gap * (columns - 1)) / columns, ((height - gap * (rows - 1)) / rows) * (16 / 9));
    if (w > best.width) best = { columns, width: Math.floor(w), height: Math.floor((w * 9) / 16) };
  }
  return best;
}

/** The size of something `w` by `h` when it is made to fit a space without cropping. */
export function contain(w: number, h: number, width: number, height: number): { width: number; height: number } {
  if (!w || !h || !width || !height) return { width: 0, height: 0 };
  const k = Math.min(width / w, height / h);
  return { width: Math.round(w * k), height: Math.round(h * k) };
}

/** How far something has been magnified, and how far moved, from its middle. */
export type View = { k: number; x: number; y: number };

/**
 * Magnify by `by`, keeping whatever was under `from` under `to`, as a pinch
 * feels it should. Points are measured from the middle. It can't be made
 * smaller than it was, or dragged off its own edges.
 */
export function pinch(v: View, from: [number, number], to: [number, number], by: number, width: number, height: number): View {
  const k = Math.max(1, Math.min(5, v.k * by));
  const hold = (n: number, was: number, now: number, size: number) => {
    const most = ((k - 1) * size) / 2;
    return Math.max(-most, Math.min(most, now - ((was - n) * k) / v.k)) + 0;
  };
  return { k, x: hold(v.x, from[0], to[0], width), y: hold(v.y, from[1], to[1], height) };
}
