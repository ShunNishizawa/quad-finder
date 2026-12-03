import { expect, it } from 'vitest';
import { columnArrowTarget, columnPaths } from './columnView';

it.each([
  ['/Users/a/Desktop/Work', '/Users/a', ['/Users/a', '/Users/a/Desktop', '/Users/a/Desktop/Work']],
  ['/Users/another/work', '/Users/a', ['/', '/Users', '/Users/another', '/Users/another/work']],
  ['/', '/Users/a', ['/']],
  ['/Users/a', '/Users/a', ['/Users/a']],
  ['/Users/a/Desktop/', '/Users/a/', ['/Users/a', '/Users/a/Desktop']],
  ['/tmp', '', ['/', '/tmp']],
])('builds columns for %s with home %s', (path, home, expected) => {
  expect(columnPaths(path, home)).toEqual(expected);
});

it('moves left to the previous column and selects the folder it left', () => {
  expect(columnArrowTarget(['/Users/a', '/Users/a/Desktop'], 'left')).toEqual({
    path: '/Users/a', selection: { path: '/Users/a/Desktop' },
  });
  expect(columnArrowTarget(['/Users/a'], 'left')).toBeNull();
  expect(columnArrowTarget(['/'], 'left')).toBeNull();
});

it('moves right into a selected folder with first-item selection', () => {
  const paths = ['/Users/a'];
  const selected = { path: '/Users/a/Desktop', isDir: true };
  expect(columnArrowTarget(paths, 'right', selected)).toEqual({ path: selected.path, selection: 'first' });
  expect(columnArrowTarget(paths, 'right', { ...selected, isDir: false })).toBeNull();
  expect(columnArrowTarget(paths, 'right')).toBeNull();
});
