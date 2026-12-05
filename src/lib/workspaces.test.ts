import { expect, it } from 'vitest';
import { cloneWithNewIds, normalizeWorkspace, snapshot, uniqueName } from './workspaces';
import type { Pane } from './store';

function makePanes(): Pane[] {
  return Array.from({ length: 4 }, (_, i) => ({
    id: `pane-${i}`,
    activeTabId: `tab-${i}-1`,
    tabs: [0, 1].map((j) => ({
      id: `tab-${i}-${j}`,
      path: `/current/${i}/${j}`,
      history: [`/previous/${i}/${j}`, `/current/${i}/${j}`, `/next/${i}/${j}`],
      index: 1,
      sort: { key: 'modified', asc: false },
      view: j === 0 ? 'icon' : 'column',
    })),
  }));
}

it('uses the base name or the first available numbered name', () => {
  expect(uniqueName('仕事', [])).toBe('仕事');
  expect(uniqueName('仕事', ['仕事', '仕事 2', '仕事 4'])).toBe('仕事 3');
  expect(uniqueName('ワークスペース', ['ワークスペース 1'])).toBe('ワークスペース 2');
});

it('clones all IDs while preserving pane and tab contents and the active tab', () => {
  const original = snapshot({ layout: '3', panes: makePanes(), activePane: 2 }, 'original', '仕事');
  const copy = cloneWithNewIds(original);
  const ids = (panes: Pane[]) => panes.flatMap((pane) => [pane.id, ...pane.tabs.map((tab) => tab.id)]);
  expect(copy.id).not.toBe(original.id);
  expect(new Set(ids(copy.panes)).size).toBe(12);
  expect(ids(copy.panes).some((id) => ids(original.panes).includes(id))).toBe(false);
  expect(copy).toMatchObject({ name: original.name, layout: original.layout, activePane: original.activePane });
  copy.panes.forEach((pane, i) => {
    const originalPane = original.panes[i];
    expect(pane.activeTabId).toBe(pane.tabs[1].id);
    expect(pane.tabs.map(({ id, ...tab }) => tab)).toEqual(originalPane.tabs.map(({ id, ...tab }) => tab));
    expect(pane.tabs[0].history).not.toBe(originalPane.tabs[0].history);
  });
});

it('repairs the layout, missing panes and invalid active tab', () => {
  const [pane] = makePanes();
  const normalized = normalizeWorkspace({
    id: 'saved', name: '  仕事  ', layout: 'invalid', activePane: 9,
    panes: [{ ...pane, activeTabId: 'missing' }],
  });
  expect(normalized).toMatchObject({ id: 'saved', name: '仕事', layout: '4', activePane: 3 });
  expect(normalized?.panes).toHaveLength(4);
  expect(normalized?.panes[0]).toEqual({ ...pane, activeTabId: pane.tabs[0].id });
  for (const fallback of normalized?.panes.slice(1) ?? []) {
    expect(fallback.tabs).toHaveLength(1);
    expect(fallback.activeTabId).toBe(fallback.tabs[0].id);
  }
});

it('keeps four panes and clamps the active pane to the visible layout', () => {
  const panes = makePanes();
  const raw = { id: 'saved', name: '仕事', layout: '2v', panes: [...panes, panes[0]] };
  expect(normalizeWorkspace({ ...raw, activePane: 3 })).toMatchObject({ panes, activePane: 1 });
  expect(normalizeWorkspace({ ...raw, activePane: -2 })?.activePane).toBe(0);
  expect(normalizeWorkspace({ ...raw, activePane: '1' })?.activePane).toBe(0);
});

it('rebuilds broken tabs and navigation data', () => {
  const normalized = normalizeWorkspace({
    id: 'saved', name: '仕事', layout: '1', activePane: 0,
    panes: [
      { id: 'pane', activeTabId: 'tab', tabs: [null, { id: 'tab', path: '/keep', history: [7], index: 50, sort: {} }] },
      { id: 'empty', tabs: [] },
    ],
  });
  expect(normalized?.panes[0]).toEqual({
    id: 'pane', activeTabId: 'tab',
    tabs: [{ id: 'tab', path: '/keep', history: ['/keep'], index: 0, sort: { key: 'name', asc: true }, view: 'list' }],
  });
  expect(normalized?.panes[1].tabs).toHaveLength(1);
});

it.each([
  [undefined, 'list'], ['invalid', 'list'], [7, 'list'],
  ['list', 'list'], ['icon', 'icon'], ['column', 'column'],
])('normalizes a saved tab view of %s to %s', (view, expected) => {
  const [pane] = makePanes();
  const tab = { ...pane.tabs[0], view };
  const ws = normalizeWorkspace({ id: 'saved', name: '仕事', layout: '1', panes: [{ ...pane, tabs: [tab] }] });
  expect(ws?.panes[0].tabs[0].view).toBe(expected);
});

it('drops entries without a usable ID, name, or pane array', () => {
  const raw = { id: 'saved', name: '仕事', panes: [] };
  expect(normalizeWorkspace(null)).toBeNull();
  expect(normalizeWorkspace({ ...raw, id: '' })).toBeNull();
  expect(normalizeWorkspace({ ...raw, name: '  ' })).toBeNull();
  expect(normalizeWorkspace({ ...raw, panes: null })).toBeNull();
});
