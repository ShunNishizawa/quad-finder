import { beforeEach, expect, it, vi } from 'vitest';
import { activeTab, useStore } from './store';
import { DEFAULT_COLUMN_WIDTHS } from './columns';
import { cloneWithNewIds, snapshot } from './workspaces';

const localStorage = vi.hoisted(() => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  vi.stubGlobal('window', { localStorage: storage });
  return storage;
});

beforeEach(()=>useStore.setState(useStore.getInitialState(),true));

it('persists and restores the Git status switch', async () => {
  useStore.getState().setShowGitStatus(false);
  const key = useStore.persist.getOptions().name!;
  const saved = localStorage.getItem(key)!;
  expect(JSON.parse(saved).state.showGitStatus).toBe(false);

  useStore.setState(useStore.getInitialState(), true);
  localStorage.setItem(key, saved);
  await useStore.persist.rehydrate();
  expect(useStore.getState().showGitStatus).toBe(false);
});

it('defaults to showing Git status when old settings lack the switch', async () => {
  useStore.getState().setShowGitStatus(false);
  const key = useStore.persist.getOptions().name!;
  localStorage.setItem(key, JSON.stringify({ version: 1, state: { showHidden: true } }));
  await useStore.persist.rehydrate();
  expect(useStore.getState().showGitStatus).toBe(true);
});

it('persists and rehydrates the selected development apps', async () => {
  const devTools = {
    terminal: { name: 'Terminal', path: '/System/Applications/Utilities/Terminal.app' },
    editor: { name: 'Zed', path: '/Applications/Zed.app' },
  };
  useStore.setState({ devTools });
  const key = useStore.persist.getOptions().name!;
  const saved = localStorage.getItem(key)!;
  expect(JSON.parse(saved).state.devTools).toEqual(devTools);

  useStore.setState(useStore.getInitialState(), true);
  localStorage.setItem(key, saved);
  await useStore.persist.rehydrate();
  expect(useStore.getState().devTools).toEqual(devTools);
});

it('fills missing development app preferences in older and partial settings', async () => {
  const key = useStore.persist.getOptions().name!;
  localStorage.setItem(key, JSON.stringify({ version: 1, state: { showHidden: true } }));
  await useStore.persist.rehydrate();
  expect(useStore.getState().devTools).toEqual({ terminal: null, editor: null });

  const editor = { name: 'Zed', path: '/Applications/Zed.app' };
  localStorage.setItem(key, JSON.stringify({ version: 1, state: { devTools: { editor } } }));
  await useStore.persist.rehydrate();
  expect(useStore.getState().devTools).toEqual({ terminal: null, editor });
});

it('navigate back forward',()=>{const s=useStore.getState(); s.navigate(0,'/a'); s.navigate(0,'/b'); s.back(0); expect(activeTab(useStore.getState().panes[0]).path).toBe('/a'); s.forward(0); expect(activeTab(useStore.getState().panes[0]).path).toBe('/b');});
it('replaces only the current history entry',()=>{const s=useStore.getState();s.navigate(0,'/a');s.navigate(0,'/b');s.back(0);const before=activeTab(useStore.getState().panes[0]);s.replacePath(0,'search::q');const after=activeTab(useStore.getState().panes[0]);expect(after.path).toBe('search::q');expect(after.index).toBe(before.index);expect(after.history).toEqual(before.history.map((p,i)=>i===before.index?'search::q':p));});

it('sets and persists the view only on the specified pane’s active tab', async () => {
  const s = useStore.getState();
  const original = activeTab(s.panes[1]);
  s.newTab(1, '/other');
  s.setView(1, 'column');
  const assertViews = () => {
    const { panes } = useStore.getState();
    expect(activeTab(panes[1]).view).toBe('column');
    expect(panes[1].tabs.find((tab) => tab.id === original.id)?.view).toBe('list');
    expect(activeTab(panes[0]).view).toBe('list');
  };
  assertViews();
  const key = useStore.persist.getOptions().name!;
  const saved = localStorage.getItem(key)!;
  useStore.setState(useStore.getInitialState(), true);
  localStorage.setItem(key, saved);
  await useStore.persist.rehydrate();
  assertViews();
});

it('inherits the current view when opening a tab with the new-tab shortcut', () => {
  const s = useStore.getState();
  // 保存済みのタブを起点にして、setView と独立に newTab を検証する。
  const panes = s.panes.map((pane) => ({ ...pane, tabs: pane.tabs.map((tab) => ({ ...tab, view: 'icon' as const })) }));
  useStore.setState({ panes });
  s.navigate(0, '/original');
  s.newTab(0);
  expect(activeTab(useStore.getState().panes[0])).toMatchObject({ path: '/original', view: 'icon' });
  s.newTab(0, '/other');
  expect(activeTab(useStore.getState().panes[0])).toMatchObject({ path: '/other', view: 'list' });
});

it('reuses the active tab when opening its folder and selects the requested files', () => {
  const s = useStore.getState();
  s.navigate(2, '/folder');
  s.focusPane(2);
  const pane = useStore.getState().panes[2];
  const files = ['/folder/z.txt', '/folder/a.txt'];
  s.setFilter(pane.activeTabId, 'unrelated');

  s.openTargets([{ dir: '/folder', select: files }]);

  const after = useStore.getState();
  expect(after.selections[pane.activeTabId]).toMatchObject({ paths: files, anchor: files[1] });
  expect(after.panes[2]).toEqual(pane);
  expect(after.filters[pane.activeTabId]).toBe('');
});

it('opens a different folder in a new tab in the active pane', () => {
  const s = useStore.getState();
  s.setHome('/home');
  s.focusPane(2);
  const before = useStore.getState();

  s.openTargets([{ dir: '/folder', select: [] }]);

  const after = useStore.getState();
  expect(after.activePane).toBe(2);
  expect(after.panes[0]).toBe(before.panes[0]);
  expect(after.panes[2].tabs.map((tab) => tab.path)).toEqual(['/home', '/folder']);
  expect(activeTab(after.panes[2]).path).toBe('/folder');
});

it('opens targets in order and leaves the last tab active', () => {
  const s = useStore.getState();
  s.setHome('/home');
  s.openTargets([
    { dir: '/folder', select: ['/folder/file.txt'] },
    { dir: '/other', select: [] },
  ]);

  const after = useStore.getState();
  const pane = after.panes[0];
  expect(pane.tabs.map((tab) => tab.path)).toEqual(['/home', '/folder', '/other']);
  expect(activeTab(pane).path).toBe('/other');
  expect(after.selections[pane.tabs[1].id]).toMatchObject({
    paths: ['/folder/file.txt'], anchor: '/folder/file.txt',
  });
});

it('clamps and persists the shared column widths', async () => {
  const { setColumnWidth } = useStore.getState();
  setColumnWidth('name', 40);
  setColumnWidth('modified', 210);
  const widths = { name: 80, modified: 210, size: 72, kind: 120 };
  expect(useStore.getState().columnWidths).toEqual(widths);

  const name = useStore.persist.getOptions().name!;
  const saved = localStorage.getItem(name)!;
  expect(JSON.parse(saved).state.columnWidths).toEqual(widths);
  useStore.setState(useStore.getInitialState(), true);
  localStorage.setItem(name, saved);
  await useStore.persist.rehydrate();
  expect(useStore.getState().columnWidths).toEqual(widths);
});

it('fills in default widths for older and partial persisted workspaces', async () => {
  const name = useStore.persist.getOptions().name!;
  localStorage.setItem(name, JSON.stringify({ version: 1, state: { showHidden: true } }));
  await useStore.persist.rehydrate();
  expect(useStore.getState().showHidden).toBe(true);
  expect(useStore.getState().columnWidths).toEqual(DEFAULT_COLUMN_WIDTHS);

  localStorage.setItem(name, JSON.stringify({ version: 1, state: { columnWidths: { kind: 185 } } }));
  await useStore.persist.rehydrate();
  expect(useStore.getState().columnWidths).toEqual({ ...DEFAULT_COLUMN_WIDTHS, kind: 185 });
});

function seedWorkspaces() {
  const state = useStore.getState();
  const first = state.workspaces[0];
  const second = { ...cloneWithNewIds(first), id: 'work', name: '仕事', layout: '1' as const };
  const third = { ...cloneWithNewIds(first), id: 'reference', name: '資料' };
  useStore.setState({ workspaces: [first, second, third] });
  return [first, second, third] as const;
}

it('writes back the outgoing workspace and restores its layout, tabs and focus', () => {
  const [first, second] = seedWorkspaces();
  const s = useStore.getState();
  s.setLayout('3');
  s.navigate(2, '/original');
  s.newTab(2, '/extra');
  s.focusPane(2);
  s.requestRename('/extra');
  s.setPreview({
    name: 'extra', path: '/extra', isDir: true, isPackage: false, isSymlink: false,
    isHidden: false, size: 0, modified: null, created: null, ext: '', tags: [],
  });
  const before = useStore.getState();
  const tabId = activeTab(before.panes[2]).id;
  s.setSelection(tabId, ['/extra/item']);
  s.setFilter(tabId, 'item');

  s.switchWorkspace(second.id);
  expect(useStore.getState()).toMatchObject({
    currentWorkspaceId: second.id, layout: '1', activePane: 0, renameRequest: null, preview: null,
  });
  expect(useStore.getState().workspaces[0]).toEqual(snapshot(before, first.id, first.name));
  s.switchWorkspace(first.id);
  expect(useStore.getState()).toMatchObject({
    currentWorkspaceId: first.id, layout: '3', panes: before.panes, activePane: 2,
    filters: { [tabId]: 'item' }, selections: { [tabId]: { paths: ['/extra/item'] } },
  });
});

it('does nothing when switching to the current or an unknown workspace', () => {
  const s = useStore.getState();
  s.switchWorkspace(s.currentWorkspaceId);
  s.switchWorkspace('missing');
  expect(useStore.getState()).toBe(s);
});

it('saves an independent copy of the live workspace and switches to it', () => {
  const s = useStore.getState();
  s.navigate(0, '/first');
  s.newTab(0, '/second');
  const before = useStore.getState();

  s.saveWorkspaceAs('  仕事  ');
  const after = useStore.getState();
  expect(after.workspaces).toHaveLength(2);
  const [original, copy] = after.workspaces;
  expect(original).toEqual(snapshot(before, before.currentWorkspaceId, before.workspaces[0].name));
  expect(after.currentWorkspaceId).toBe(copy.id);
  expect(copy.id).not.toBe(original.id);
  expect(copy.name).toBe('仕事');
  expect(after.panes).toEqual(copy.panes);
  expect(activeTab(after.panes[0]).path).toBe('/second');
  expect(activeTab(after.panes[0]).id).not.toBe(activeTab(original.panes[0]).id);
});

it('starts a new workspace at home with the current layout and four single-tab panes', () => {
  const s = useStore.getState();
  s.setHome('/home');
  s.setLayout('2v');
  s.navigate(0, '/elsewhere');
  s.newTab(0, '/extra');

  s.newWorkspace('仕事');
  const after = useStore.getState();
  expect(after.workspaces).toHaveLength(2);
  expect(after.currentWorkspaceId).toBe(after.workspaces[1].id);
  expect(after.layout).toBe('2v');
  expect(after.panes).toHaveLength(4);
  expect(after.panes.map((pane) => pane.tabs.map((tab) => tab.path))).toEqual(
    [['/home'], ['/home'], ['/home'], ['/home']],
  );
});

it('trims names, permits duplicates and ignores blank names', () => {
  const [first, second] = seedWorkspaces();
  const s = useStore.getState();
  s.renameWorkspace(first.id, '  仕事  ');
  s.renameWorkspace(second.id, '  ');
  s.newWorkspace('  ');
  s.saveWorkspaceAs('  ');
  expect(useStore.getState().workspaces.map((ws) => ws.name)).toEqual(['仕事', '仕事', '資料']);
});

it('does not delete the last workspace', () => {
  const s = useStore.getState();
  s.deleteWorkspace(s.currentWorkspaceId);
  expect(useStore.getState()).toBe(s);
  expect(s.workspaces).toHaveLength(1);
});

it('opens the following workspace on deletion, or the preceding one at the end', () => {
  const [first, second, third] = seedWorkspaces();
  const s = useStore.getState();
  s.switchWorkspace(second.id);
  s.deleteWorkspace(second.id);
  expect(useStore.getState()).toMatchObject({
    currentWorkspaceId: third.id, layout: third.layout, panes: third.panes,
    workspaces: [first, third],
  });
  s.deleteWorkspace(third.id);
  expect(useStore.getState()).toMatchObject({ currentWorkspaceId: first.id, workspaces: [first] });
});

it('leaves the current view open when deleting another workspace', () => {
  const [, second, third] = seedWorkspaces();
  const s = useStore.getState();
  s.setLayout('2h');
  s.focusPane(1);
  s.navigate(1, '/current');
  const before = useStore.getState();
  s.deleteWorkspace(second.id);
  expect(useStore.getState()).toMatchObject({
    currentWorkspaceId: before.currentWorkspaceId, layout: '2h', panes: before.panes, activePane: 1,
    workspaces: [snapshot(before, before.currentWorkspaceId, before.workspaces[0].name), third],
  });
});

it('rehydrates a legacy layout and tabs as ワークスペース 1', async () => {
  const s = useStore.getState();
  s.navigate(1, '/legacy');
  s.newTab(1, '/legacy/extra');
  const panes = useStore.getState().panes;
  const legacy = { layout: '2h', panes, activePane: 1 };
  localStorage.setItem('quadfinder-workspace', JSON.stringify({ version: 1, state: legacy }));
  await useStore.persist.rehydrate();
  const after = useStore.getState();
  expect(after).toMatchObject(legacy);
  expect(after.workspaces).toEqual([{ ...legacy, name: 'ワークスペース 1', id: after.currentWorkspaceId }]);
});

it('persists the list, current ID and live edits and rehydrates them', async () => {
  const s = useStore.getState();
  s.newWorkspace('仕事');
  const currentWorkspaceId = useStore.getState().currentWorkspaceId;
  s.navigate(0, '/live');
  s.setLayout('2h');
  s.focusPane(1);
  s.setWorkspaceDialog({ kind: 'new', initialName: '下書き' });
  const live = useStore.getState();
  const saved = localStorage.getItem('quadfinder-workspace')!;
  const expected = snapshot(live, currentWorkspaceId, '仕事');
  const persisted = JSON.parse(saved).state;
  expect(persisted).toMatchObject({
    currentWorkspaceId, workspaces: [live.workspaces[0], expected],
  });
  expect(persisted).not.toHaveProperty('workspaceDialog');

  useStore.setState(useStore.getInitialState(), true);
  localStorage.setItem('quadfinder-workspace', saved);
  await useStore.persist.rehydrate();
  expect(useStore.getState()).toMatchObject({
    currentWorkspaceId, layout: expected.layout, panes: expected.panes, activePane: expected.activePane,
    workspaces: [live.workspaces[0], expected], workspaceDialog: null,
  });
});

it('recovers a missing current ID and repairs colliding pane and tab IDs on rehydration', async () => {
  const [first, second] = seedWorkspaces();
  const state = {
    workspaces: [null, first, { ...second, panes: first.panes, activePane: 3 }],
    currentWorkspaceId: 'missing',
  };
  localStorage.setItem('quadfinder-workspace', JSON.stringify({ version: 1, state }));
  await useStore.persist.rehydrate();
  const s = useStore.getState();
  expect(s.currentWorkspaceId).toBe(first.id);
  expect(s.workspaces).toHaveLength(2);
  const ids = s.workspaces.flatMap((ws) => ws.panes.flatMap((pane) => [pane.id, ...pane.tabs.map((tab) => tab.id)]));
  expect(new Set(ids).size).toBe(ids.length);
  s.switchWorkspace(second.id);
  expect(useStore.getState().activePane).toBe(0);
  expect(useStore.getState().panes[0].activeTabId).toBe(useStore.getState().panes[0].tabs[0].id);
});
