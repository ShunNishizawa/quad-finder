import { expect, it } from 'vitest';
import { gridArrowIndex, type GridArrow } from './iconGrid';

const cases: [number, number, number, GridArrow, number][] = [
  [2, 8, 3, 'ArrowRight', 3], [3, 8, 3, 'ArrowLeft', 2],
  [4, 8, 3, 'ArrowUp', 1], [1, 8, 3, 'ArrowDown', 4],
  [5, 8, 3, 'ArrowDown', 7], [7, 8, 3, 'ArrowDown', 7],
  [2, 8, 3, 'ArrowUp', 2], [0, 8, 3, 'ArrowLeft', 0], [7, 8, 3, 'ArrowRight', 7],
  [1, 8, 1, 'ArrowDown', 2], [1, 8, 4, 'ArrowDown', 5],
  [-1, 8, 3, 'ArrowDown', 0], [-1, 8, 3, 'ArrowUp', 7],
  [-1, 0, 3, 'ArrowDown', -1],
];

it.each(cases)('moves from %s of %s items in %s columns with %s to %s', (index, count, columns, key, expected) => {
  expect(gridArrowIndex(index, count, columns, key)).toBe(expected);
});
