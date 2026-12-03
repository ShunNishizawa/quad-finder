export const DEFAULT_COLUMN_WIDTHS = { name: 280, modified: 150, size: 72, kind: 120 };
export type ColumnKey = keyof typeof DEFAULT_COLUMN_WIDTHS;
export type ColumnWidths = Record<ColumnKey, number>;

const MIN_COLUMN_WIDTHS: ColumnWidths = { name: 80, modified: 60, size: 40, kind: 50 };

export function clampColumnWidth(key: ColumnKey, px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_COLUMN_WIDTHS[key];
  return Math.max(MIN_COLUMN_WIDTHS[key], Math.round(px));
}

export function gridTemplate({ name, modified, size, kind }: ColumnWidths): string {
  return `${name}px ${modified}px ${size}px minmax(${kind}px, 1fr)`;
}

export function fitNameWidth(rows: readonly { textWidth: number; extraWidth: number }[]): number {
  const widest = rows.reduce((width, row) => Math.max(width, row.textWidth + row.extraWidth), 0);
  return clampColumnWidth('name', Math.ceil(widest));
}
