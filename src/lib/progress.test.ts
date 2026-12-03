import { expect, it } from 'vitest';
import { progressText, shouldShowProgress } from './progress';

it('formats item counts and decimal byte sizes', () => {
  const progress = { doneBytes: 1_200_000_000, totalBytes: 4_000_000_000, doneItems: 3, totalItems: 10, current: 'A' };
  expect(progressText(progress)).toEqual({ items: '3 / 10 項目', bytes: '1.2 GB / 4.0 GB' });
  expect(progressText({ ...progress, doneBytes: 0 }).bytes).toBe('0 バイト / 4.0 GB');
  expect(progressText({ ...progress, doneBytes: 0, totalBytes: 0 }).bytes).toBeNull();
});

it('only shows jobs that are still running after half a second', () => {
  expect(shouldShowProgress(499)).toBe(false);
  expect(shouldShowProgress(500)).toBe(false);
  expect(shouldShowProgress(501)).toBe(true);
});
