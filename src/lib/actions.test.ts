import { expect, it, vi } from 'vitest';
import { choosePasteSource, openDevTool, pathsToText, quickLookSelection } from './actions';
import { useStore } from './store';

it.each([['terminal', 'ターミナル'], ['editor', 'エディタ']] as const)('opens settings when %s has no app selected', async (tool, label) => {
  const showToast = vi.fn();
  useStore.setState({ devTools: { terminal: null, editor: null }, settingsOpen: false, showToast });
  try {
    await openDevTool(tool, [], '/work');
    expect(showToast).toHaveBeenCalledWith(`設定で${label}を選んでください`);
    expect(useStore.getState().settingsOpen).toBe(true);
  } finally {
    useStore.setState(useStore.getInitialState(), true);
  }
});

it('starts Quick Look at the last focused selection and keeps all selected paths', () => {
  expect(quickLookSelection(['/b', '/a', '/c'])).toEqual({ paths: ['/b', '/a', '/c'], index: 2 });
  expect(quickLookSelection(['/a'])).toEqual({ paths: ['/a'], index: 0 });
});

it('starts Quick Look at the clicked row when it belongs to the selection', () => {
  expect(quickLookSelection(['/b', '/a'], '/b')).toEqual({ paths: ['/b', '/a'], index: 0 });
  expect(quickLookSelection(['/b', '/a'], '/c')).toEqual({ paths: ['/b', '/a'], index: 1 });
  expect(quickLookSelection([])).toBeNull();
});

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
