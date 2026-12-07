import { expect, it, vi } from 'vitest';
import { openWithMenu, terminalDirectories } from './devTools';

const editor = { name: 'TextEdit', path: '/Apps/TextEdit.app', is_default: true };
const other = { name: 'Zed', path: '/Apps/Zed.app', is_default: false };

it('lists the default app, alternatives and the app picker in separate groups', () => {
  const openApp = vi.fn();
  const chooseOther = vi.fn();
  const menu = openWithMenu([editor, other], openApp, chooseOther);
  expect(menu.map((item) => item === '-' ? item : item.label)).toEqual([
    'TextEdit（デフォルト）', '-', 'Zed', '-', 'その他…',
  ]);
  for (const item of menu) if (item !== '-') item.action?.();
  expect(openApp.mock.calls).toEqual([[editor], [other]]);
  expect(chooseOther).toHaveBeenCalledOnce();
});

it('leaves out separators around groups with no apps', () => {
  const chooseOther = vi.fn();
  const alternatives = openWithMenu([other], vi.fn(), chooseOther);
  const defaultOnly = openWithMenu([editor], vi.fn(), chooseOther);
  expect(alternatives.map((item) => item === '-' ? item : item.label)).toEqual(['Zed', '-', 'その他…']);
  expect(defaultOnly.map((item) => item === '-' ? item : item.label)).toEqual(['TextEdit（デフォルト）', '-', 'その他…']);
  expect(openWithMenu([], vi.fn(), chooseOther)).toEqual([{ label: 'その他…', action: chooseOther }]);
});

it('opens the parent of a file and the folder itself for a directory', () => {
  expect(terminalDirectories([{ path: '/work/file.txt', isDir: false }])).toEqual(['/work']);
  expect(terminalDirectories([{ path: '/work/project', isDir: true }])).toEqual(['/work/project']);
});

it('uses every selected directory once in selection order', () => {
  expect(terminalDirectories([
    { path: '/work/project/file.ts', isDir: false },
    { path: '/work/project', isDir: true },
    { path: '/notes/todo.txt', isDir: false },
    { path: '/work/project/readme.md', isDir: false },
  ])).toEqual(['/work/project', '/notes']);
});
