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
