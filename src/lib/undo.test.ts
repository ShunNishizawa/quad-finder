import { expect, it } from 'vitest';
import { inverseOf, popUndo, pushUndo, type UndoEntry } from './undo';

const pair = { from: '/source/file', to: '/dest/file' };

it('keeps up to 50 operations and pops the most recent one', () => {
  const entries: UndoEntry[] = Array.from({ length: 51 }, (_, i) => ({ kind: 'copy', paths: [`/file/${i}`] }));
  const history = entries.reduce(pushUndo, []);
  expect(history).toEqual(entries.slice(1));
  expect(popUndo(history)).toEqual({ history: entries.slice(1, 50), entry: entries[50] });
  expect(popUndo([])).toEqual({ history: [], entry: undefined });
});

it('ignores operations with no completed items', () => {
  const history: UndoEntry[] = [{ kind: 'copy', paths: ['/file'] }];
  expect(pushUndo(history, { kind: 'move', pairs: [] })).toBe(history);
});

it.each([
  [{ kind: 'copy', paths: [pair.to] }, { kind: 'trash', paths: [pair.to] }],
  [{ kind: 'newFolder', paths: [pair.to] }, { kind: 'trash', paths: [pair.to] }],
  [{ kind: 'move', pairs: [pair] }, { kind: 'restore', pairs: [pair] }],
  [{ kind: 'trash', pairs: [pair] }, { kind: 'restore', pairs: [pair] }],
  [{ kind: 'rename', pairs: [pair] }, { kind: 'rename', pairs: [pair] }],
] satisfies [UndoEntry, unknown][])('builds the inverse for %j', (entry, expected) => {
  expect(inverseOf(entry)).toEqual(expected);
});
