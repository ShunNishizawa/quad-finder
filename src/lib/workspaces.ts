import { DEFAULT_COLUMN_WIDTHS, type ColumnKey } from './columns';

export type Layout = '1' | '2h' | '2v' | '3' | '4';
export type SortKey = ColumnKey;
export type TabView = 'list' | 'icon' | 'column';

export interface SortSpec {
  key: SortKey;
  asc: boolean;
}

export interface Tab {
  id: string;
  path: string;
  history: string[];
  index: number;
  sort: SortSpec;
  view: TabView;
}

export interface Pane {
  id: string;
  tabs: Tab[];
  activeTabId: string;
}

export interface Workspace {
  id: string;
  name: string;
  layout: Layout;
  panes: Pane[];
  activePane: number;
}

type WorkspaceState = Omit<Workspace, 'id' | 'name'>;

export const LAYOUT_COUNT: Record<Layout, number> = { '1': 1, '2h': 2, '2v': 2, '3': 3, '4': 4 };

export function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, '0')).join('');
}

export function makeTab(path: string): Tab {
  return { id: newId(), path, history: [path], index: 0, sort: { key: 'name', asc: true }, view: 'list' };
}

function makePane(path: string): Pane {
  const tab = makeTab(path);
  return { id: newId(), tabs: [tab], activeTabId: tab.id };
}

export function makePanes(path: string): Pane[] {
  return Array.from({ length: 4 }, () => makePane(path));
}

export function clampActivePane(activePane: unknown, layout: Layout): number {
  if (typeof activePane !== 'number' || !Number.isInteger(activePane)) return 0;
  return Math.max(0, Math.min(activePane, LAYOUT_COUNT[layout] - 1));
}

export function snapshot({ layout, panes, activePane }: WorkspaceState, id: string, name: string): Workspace {
  return { id, name, layout, panes, activePane };
}

export function cloneWithNewIds(ws: Workspace): Workspace {
  const panes = ws.panes.map((pane) => {
    const active = pane.tabs.findIndex((tab) => tab.id === pane.activeTabId);
    const tabs = pane.tabs.map((tab) => ({
      ...tab, id: newId(), history: [...tab.history], sort: { ...tab.sort },
    }));
    return { id: newId(), tabs, activeTabId: tabs[Math.max(0, active)].id };
  });
  return { ...ws, id: newId(), panes };
}

export function uniqueName(base: string, names: readonly string[]): string {
  const existing = new Set(names);
  if (!existing.has(base) && !existing.has(`${base} 1`)) return base;
  let number = 2;
  while (existing.has(`${base} ${number}`)) number++;
  return `${base} ${number}`;
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

function isKeyOf<T extends object>(key: unknown, record: T): key is keyof T {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(record, key);
}

function normalizeTab(raw: Record<string, unknown>, id: string, path: string): Tab {
  const { sort, view } = raw;
  let history: string[] = Array.isArray(raw.history) ? raw.history.filter((p): p is string => typeof p === 'string') : [];
  let index = typeof raw.index === 'number' && history[raw.index] === path ? raw.index : history.indexOf(path);
  if (index === -1) {
    history = [path];
    index = 0;
  }
  return {
    id, path, history, index,
    view: view === 'icon' || view === 'column' ? view : 'list',
    sort: isRecord(sort) && isKeyOf(sort.key, DEFAULT_COLUMN_WIDTHS) && typeof sort.asc === 'boolean'
      ? { key: sort.key, asc: sort.asc }
      : { key: 'name', asc: true },
  };
}

export function normalizeWorkspace(raw: unknown, usedPaneAndTabIds = new Set<string>()): Workspace | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id.trim() || typeof raw.name !== 'string' || !Array.isArray(raw.panes)) {
    return null;
  }
  const name = raw.name.trim();
  if (!name) return null;

  const takeId = (id: unknown) => {
    let next = typeof id === 'string' && id.trim() ? id : newId();
    while (usedPaneAndTabIds.has(next)) next = newId();
    usedPaneAndTabIds.add(next);
    return next;
  };
  const rawPanes = raw.panes;
  const panes = Array.from({ length: 4 }, (_, i): Pane => {
    const pane: unknown = rawPanes[i];
    const id = takeId(isRecord(pane) ? pane.id : undefined);
    const tabs: Tab[] = [];
    let activeTabId: string | undefined;
    if (isRecord(pane) && Array.isArray(pane.tabs)) {
      for (const rawTab of pane.tabs as unknown[]) {
        if (!isRecord(rawTab) || typeof rawTab.path !== 'string') continue;
        const tab = normalizeTab(rawTab, takeId(rawTab.id), rawTab.path);
        if (typeof rawTab.id === 'string' && pane.activeTabId === rawTab.id) activeTabId ??= tab.id;
        tabs.push(tab);
      }
    }
    if (!tabs.length) {
      const fallback = makeTab('');
      tabs.push({ ...fallback, id: takeId(fallback.id) });
    }
    return { id, tabs, activeTabId: activeTabId ?? tabs[0].id };
  });
  const layout = isKeyOf(raw.layout, LAYOUT_COUNT) ? raw.layout : '4';
  return { id: raw.id, name, layout, panes, activePane: clampActivePane(raw.activePane, layout) };
}
