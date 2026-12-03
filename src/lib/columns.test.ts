import { expect, it } from 'vitest';
import { clampColumnWidth, DEFAULT_COLUMN_WIDTHS, fitNameWidth, gridTemplate } from './columns';

it('clamps each column to its minimum width', () => {
  expect(clampColumnWidth('name', 79)).toBe(80);
  expect(clampColumnWidth('modified', 0)).toBe(60);
  expect(clampColumnWidth('size', -10)).toBe(40);
  expect(clampColumnWidth('kind', 49)).toBe(50);
  expect(clampColumnWidth('name', 360)).toBe(360);
});

it('keeps fixed tracks in column order and lets kind fill remaining space', () => {
  expect(gridTemplate(DEFAULT_COLUMN_WIDTHS)).toBe('280px 150px 72px minmax(120px, 1fr)');
  expect(gridTemplate({ name: 360, modified: 82, size: 40, kind: 78 }))
    .toBe('360px 82px 40px minmax(78px, 1fr)');
});

it('fits the widest name including its own icon, tags and spacing', () => {
  expect(fitNameWidth([
    { textWidth: 170, extraWidth: 38 },
    { textWidth: 161.5, extraWidth: 52 },
  ])).toBe(214);
  expect(fitNameWidth([{ textWidth: 20, extraWidth: 38 }])).toBe(80);
  expect(fitNameWidth([])).toBe(80);
});
