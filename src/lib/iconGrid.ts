export type GridArrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export const ICON_CELL_SIZE = 96;

export function gridArrowIndex(index: number, count: number, columns: number, key: GridArrow): number {
  if (!count) return -1;
  const backwards = key === 'ArrowLeft' || key === 'ArrowUp';
  if (index < 0) return backwards ? count - 1 : 0;
  if (key === 'ArrowLeft') return Math.max(0, index - 1);
  if (key === 'ArrowRight') return Math.min(count - 1, index + 1);
  const row = Math.floor(index / columns);
  if (key === 'ArrowUp') return row === 0 ? index : index - columns;
  return row === Math.floor((count - 1) / columns) ? index : Math.min(count - 1, index + columns);
}
