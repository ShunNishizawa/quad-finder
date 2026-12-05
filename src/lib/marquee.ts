export type MarqueeMode = 'replace' | 'add' | 'toggle';
/** 行の占有範囲は [i * rowH, (i + 1) * rowH)。 */
export function rowsInBand(y1: number, y2: number, rowH: number, count: number): [number, number] | null {
  if (count <= 0 || rowH <= 0) return null;
  const lo = Math.min(y1, y2), hi = Math.max(y1, y2);
  if (hi < 0 || lo >= count * rowH) return null;
  const from = Math.max(0, Math.floor(lo / rowH));
  const to = Math.min(count - 1, hi === lo ? Math.floor(hi / rowH) : Math.ceil(hi / rowH) - 1);
  return to < from ? null : [from, to];
}
export function marqueeSelect(base: string[], hits: string[], mode: MarqueeMode): string[] {
  const b = new Set(base), h = new Set(hits);
  if (mode === 'replace') return [...h];
  if (mode === 'add') return [...new Set([...b, ...h])];
  return [...b].filter(p => !h.has(p)).concat([...h].filter(p => !b.has(p)));
}

export interface Point { x: number; y: number }

export function cellsInRect(start: Point, end: Point, cellWidth: number, cellHeight: number, columns: number, count: number): number[] {
  if (columns <= 0) return [];
  const xs = rowsInBand(start.x, end.x, cellWidth, columns);
  const ys = rowsInBand(start.y, end.y, cellHeight, Math.ceil(count / columns));
  if (!xs || !ys) return [];
  const hits: number[] = [];
  for (let y = ys[0]; y <= ys[1]; y++) {
    const from = y * columns + xs[0];
    const to = Math.min(count - 1, y * columns + xs[1]);
    for (let i = from; i <= to; i++) hits.push(i);
  }
  return hits;
}
