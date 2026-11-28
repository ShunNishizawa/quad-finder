import { expect, it } from 'vitest';
import { choosePasteSource, pathsToText } from './actions';

it('converts a single path to text', () => {
  expect(pathsToText(['/Users/shun/書類/企画書.pdf'])).toBe('/Users/shun/書類/企画書.pdf');
});

it('joins multiple paths with newlines in the supplied order', () => {
  expect(pathsToText(['/Users/shun/z.txt', '/Users/shun/a folder', '/Users/shun/メモ.md']))
    .toBe('/Users/shun/z.txt\n/Users/shun/a folder\n/Users/shun/メモ.md');
});

it('converts an empty path list to empty text', () => {
  expect(pathsToText([])).toBe('');
});

it('prefers pasteboard files over the app clipboard', () => {
  expect(choosePasteSource(['/finder/b', '/finder/a'], ['/app/file'])).toEqual(['/finder/b', '/finder/a']);
});

it('falls back to the app clipboard when the pasteboard has no files', () => {
  expect(choosePasteSource([], ['/app/file'])).toEqual(['/app/file']);
});

it('returns an empty list when neither clipboard has files', () => {
  expect(choosePasteSource([], [])).toEqual([]);
  expect(choosePasteSource([], null)).toEqual([]);
});
