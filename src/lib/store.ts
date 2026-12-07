import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AppRef, Entry, Loc, OpenTarget } from './types';
import type { DevTool, DevTools } from './devTools';
import type { Progress } from './progress';
import { popUndo, pushUndo, type UndoEntry } from './undo';
import { DEFAULT_APPEARANCE, type Appearance } from './appearance';
import { dirname, isRealPath } from './path';
import { clampColumnWidth, DEFAULT_COLUMN_WIDTHS, type ColumnKey, type ColumnWidths } from './columns';
import {
  clampActivePane, cloneWithNewIds, LAYOUT_COUNT, makePanes, makeTab, newId, normalizeWorkspace, snapshot,
  type Layout, type Pane, type SortKey, type Tab, type TabView, type Workspace,
} from './workspaces';

export { LAYOUT_COUNT } from './workspaces';
export type { Layout, Pane, SortKey, SortSpec, Tab, TabView } from './workspaces';

export interface Selection {
  paths: string[];
  anchor: string | null;
  externalDir?: string;
}

export interface Job {
  id: string;
  kind: 'copy' | 'move';
  destination: string;
  startedAt: number;
  progress: Progress | null;
  cancelling: boolean;
}

interface JobState {
  jobs: Job[];
  addJob(job: Job): void;
  updateJob(id: string, patch: Partial<Pick<Job, 'progress' | 'cancelling'>>): void;
  removeJob(id: string): void;
}

export const useJobStore = create<JobState>()((set) => ({
  jobs: [],
  addJob: (job) => set((s) => ({ jobs: [...s.jobs, job] })),
  updateJob: (id, patch) => set((s) => {
    if (!s.jobs.some((job) => job.id === id)) return s;
    return { jobs: s.jobs.map((job) => job.id === id ? { ...job, ...patch } : job) };
  }),
  removeJob: (id) => set((s) => ({ jobs: s.jobs.filter((job) => job.id !== id) })),
}));

export type WorkspaceDialog =
  | { kind: 'new' | 'save-as'; initialName: string }
  | { kind: 'rename'; initialName: string; workspaceId: string };

interface State {
  homeDir: string;
  layout: Layout;
  panes: Pane[]; // 常に4つ保持し、レイアウトに応じて表示数を変える
  activePane: number;
  workspaces: Workspace[];
  currentWorkspaceId: string;
  showHidden: boolean;
  showPreview: boolean;
  previewWidth: number;
  columnWidths: ColumnWidths;
  favorites: Loc[] | null;
  collapsed: Record<string, boolean>;
  appearance: Appearance;
  devTools: DevTools;
  showGitStatus: boolean;
  settingsOpen: boolean;

  // 以下は保存しない
  workspaceDialog: WorkspaceDialog | null;
  selections: Record<string, Selection>;
  filters: Record<string, string>;
  preview: Entry | null;
  clipboard: string[] | null;
  toast: string | null;
  renameRequest: string | null;
  undoHistory: UndoEntry[];

  recordUndo(entry: UndoEntry): void;
  takeUndo(): UndoEntry | undefined;

  requestRename(path: string | null): void;
  setAppearance(patch: Partial<Appearance>): void;
  resetAppearance(): void;
  setDevTool(tool: DevTool, app: AppRef): void;
  setShowGitStatus(show: boolean): void;
  setSettingsOpen(open: boolean): void;
  setWorkspaceDialog(dialog: WorkspaceDialog | null): void;
  saveWorkspaceAs(name: string): void;
  newWorkspace(name: string): void;
  switchWorkspace(id: string): void;
  renameWorkspace(id: string, name: string): void;
  deleteWorkspace(id: string): void;
  setHome(home: string): void;
  setLayout(l: Layout): void;
  focusPane(i: number): void;
  newTab(pane: number, path?: string): void;
  openTargets(targets: OpenTarget[]): void;
  closeTab(pane: number, tabId: string): void;
  selectTab(pane: number, tabId: string): void;
  cycleTab(pane: number, dir: 1 | -1): void;
  moveTab(fromPane: number, tabId: string, toPane: number, toIndex?: number): void;
  navigate(pane: number, path: string): void;
  replacePath(pane: number, path: string): void;
  back(pane: number): void;
  forward(pane: number): void;
  up(pane: number): void;
  setSort(pane: number, key: SortKey): void;
  setView(pane: number, view: TabView): void;
  setSelection(tabId: string, paths: string[], anchor?: string | null): void;
  setFilter(tabId: string, q: string): void;
  setPreview(e: Entry | null): void;
  toggleHidden(): void;
  togglePreview(): void;
  setPreviewWidth(w: number): void;
  setColumnWidth(key: ColumnKey, px: number): void;
  initFavorites(list: Loc[]): void;
  addFavorite(loc: Loc): void;
  removeFavorite(path: string): void;
  toggleSection(key: string): void;
  setClipboard(paths: string[] | null): void;
  showToast(msg: string): void;
}

export function activeTab(p: Pane): Tab {
  return p.tabs.find((t) => t.id === p.activeTabId) ?? p.tabs[0];
}

const DEFAULT_WORKSPACE_NAME = 'ワークスペース 1';
const DEFAULT_DEV_TOOLS: DevTools = { terminal: null, editor: null };

/** 現在のエントリには表示中の状態を使い、残りは保存済みの状態を使う。 */
function snapshotCurrent(state: State): Workspace[] {
  return state.workspaces.map((ws) => ws.id === state.currentWorkspaceId ? snapshot(state, ws.id, ws.name) : ws);
}

function workspaceView(ws: Workspace) {
  return {
    currentWorkspaceId: ws.id,
    layout: ws.layout,
    panes: ws.panes,
    activePane: clampActivePane(ws.activePane, ws.layout),
    preview: null,
    renameRequest: null,
  };
}

function readWorkspaces(raw: unknown): Workspace[] {
  if (!Array.isArray(raw)) return [];
  const usedPaneAndTabIds = new Set<string>();
  const usedWorkspaceIds = new Set<string>();
  const workspaces: Workspace[] = [];
  for (const entry of raw as unknown[]) {
    const ws = normalizeWorkspace(entry, usedPaneAndTabIds);
    if (!ws || usedWorkspaceIds.has(ws.id)) continue;
    usedWorkspaceIds.add(ws.id);
    workspaces.push(ws);
  }
  return workspaces;
}

export const useStore = create<State>()(
  persist(
    (set, get) => {
      /** 指定ペインのアクティブタブを書き換える */
      const updateTab = (pane: number, fn: (t: Tab) => Tab) =>
        set((s) => ({
          panes: s.panes.map((p, i) =>
            i !== pane ? p : { ...p, tabs: p.tabs.map((t) => (t.id === p.activeTabId ? fn(t) : t)) },
          ),
        }));

      const updatePane = (pane: number, fn: (p: Pane) => Pane) =>
        set((s) => ({ panes: s.panes.map((p, i) => (i === pane ? fn(p) : p)) }));

      let toastTimer: ReturnType<typeof setTimeout> | undefined;
      const showToast = (message: string, patch: Partial<State> = {}) => {
        clearTimeout(toastTimer);
        set({ ...patch, toast: message });
        toastTimer = setTimeout(() => set({ toast: null }), 3500);
      };
      const addWorkspace = (state: State, ws: Workspace, message: string) => {
        showToast(message, { ...workspaceView(ws), workspaces: [...snapshotCurrent(state), ws] });
      };
      const initial = snapshot({
        layout: '4', panes: makePanes(''), activePane: 0,
      }, newId(), DEFAULT_WORKSPACE_NAME);

      return {
        homeDir: '',
        ...workspaceView(initial),
        workspaces: [initial],
        showHidden: false,
        showPreview: true,
        previewWidth: 300,
        columnWidths: DEFAULT_COLUMN_WIDTHS,
        favorites: null,
        collapsed: {},
        appearance: DEFAULT_APPEARANCE,
        devTools: DEFAULT_DEV_TOOLS,
        showGitStatus: true,
        settingsOpen: false,
        workspaceDialog: null,
        selections: {},
        filters: {},
        clipboard: null,
        toast: null,
        undoHistory: [],
        recordUndo: (entry) => set((s) => ({ undoHistory: pushUndo(s.undoHistory, entry) })),
        takeUndo() {
          const { history, entry } = popUndo(get().undoHistory);
          if (entry) set({ undoHistory: history });
          return entry;
        },

        requestRename: (renameRequest) => set({ renameRequest }),
        setAppearance: (patch) => set((s) => ({ appearance: { ...s.appearance, ...patch } })),
        resetAppearance: () => set({ appearance: DEFAULT_APPEARANCE }),
        setDevTool: (tool, { name, path }) => set((s) => ({ devTools: { ...s.devTools, [tool]: { name, path } } })),
        setShowGitStatus: (showGitStatus) => set({ showGitStatus }),
        setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
        setWorkspaceDialog: (workspaceDialog) => set({ workspaceDialog }),

        saveWorkspaceAs(name) {
          const trimmed = name.trim();
          if (!trimmed) return;
          const state = get();
          const copy = cloneWithNewIds(snapshot(state, state.currentWorkspaceId, trimmed));
          addWorkspace(state, copy, `“${trimmed}” として保存しました`);
        },

        newWorkspace(name) {
          const trimmed = name.trim();
          if (!trimmed) return;
          const state = get();
          const ws = snapshot({ layout: state.layout, panes: makePanes(state.homeDir), activePane: 0 }, newId(), trimmed);
          addWorkspace(state, ws, `“${trimmed}” を作成しました`);
        },

        switchWorkspace(id) {
          const state = get();
          if (id === state.currentWorkspaceId) return;
          const ws = state.workspaces.find((entry) => entry.id === id);
          if (!ws) return;
          showToast(`“${ws.name}” に切り替えました`, { ...workspaceView(ws), workspaces: snapshotCurrent(state) });
        },

        renameWorkspace(id, name) {
          const trimmed = name.trim();
          const state = get();
          const ws = state.workspaces.find((entry) => entry.id === id);
          if (!trimmed || !ws || trimmed === ws.name) return;
          const workspaces = snapshotCurrent(state).map((entry) => entry.id === id ? { ...entry, name: trimmed } : entry);
          showToast(`“${trimmed}” に名前を変更しました`, { workspaces });
        },

        deleteWorkspace(id) {
          const state = get();
          const index = state.workspaces.findIndex((entry) => entry.id === id);
          if (index < 0 || state.workspaces.length === 1) return;
          const removed = state.workspaces[index];
          const workspaces = snapshotCurrent(state).filter((entry) => entry.id !== id);
          if (id !== state.currentWorkspaceId) {
            showToast(`“${removed.name}” を削除しました`, { workspaces });
            return;
          }
          const next = workspaces[Math.min(index, workspaces.length - 1)];
          showToast(`“${removed.name}” を削除し、“${next.name}” に切り替えました`, {
            ...workspaceView(next), workspaces,
          });
        },

        setHome(home) {
          const fillHome = (panes: Pane[]) => panes.map((p) => ({
            ...p,
            tabs: p.tabs.map((t) => (t.path ? t : { ...t, path: home, history: [home], index: 0 })),
          }));
          set((s) => ({
            homeDir: home,
            panes: fillHome(s.panes),
            workspaces: snapshotCurrent(s).map((ws) => ({ ...ws, panes: fillHome(ws.panes) })),
          }));
        },

        setLayout(layout) {
          set((s) => ({ layout, activePane: s.activePane < LAYOUT_COUNT[layout] ? s.activePane : 0 }));
        },

        focusPane(i) {
          if (i < LAYOUT_COUNT[get().layout] && get().activePane !== i) set({ activePane: i });
        },

        newTab(pane, path) {
          const current = activeTab(get().panes[pane]);
          const t = makeTab(path ?? current.path);
          if (path === undefined) t.view = current.view;
          updatePane(pane, (p) => {
            const idx = p.tabs.findIndex((x) => x.id === p.activeTabId);
            const tabs = [...p.tabs];
            tabs.splice(idx + 1, 0, t);
            return { ...p, tabs, activeTabId: t.id };
          });
        },

        openTargets(targets) {
          const { activePane: pane, newTab } = get();
          for (const { dir, select } of targets) {
            if (activeTab(get().panes[pane]).path !== dir) newTab(pane, dir);
            if (select.length === 0) continue;

            const { id } = activeTab(get().panes[pane]);
            set((s) => ({
              selections: {
                ...s.selections,
                [id]: { paths: select, anchor: select[select.length - 1], externalDir: dir },
              },
              filters: s.filters[id] ? { ...s.filters, [id]: '' } : s.filters,
            }));
          }
        },

        closeTab(pane, tabId) {
          updatePane(pane, (p) => {
            if (p.tabs.length <= 1) return p;
            const idx = p.tabs.findIndex((t) => t.id === tabId);
            const tabs = p.tabs.filter((t) => t.id !== tabId);
            const activeTabId = p.activeTabId === tabId ? tabs[Math.max(0, idx - 1)].id : p.activeTabId;
            return { ...p, tabs, activeTabId };
          });
        },

        selectTab(pane, tabId) {
          updatePane(pane, (p) => ({ ...p, activeTabId: tabId }));
        },

        cycleTab(pane, dir) {
          updatePane(pane, (p) => {
            const idx = p.tabs.findIndex((t) => t.id === p.activeTabId);
            const next = (idx + dir + p.tabs.length) % p.tabs.length;
            return { ...p, activeTabId: p.tabs[next].id };
          });
        },

        moveTab(fromPane, tabId, toPane, toIndex) {
          const s = get();
          const src = s.panes[fromPane];
          const tab = src.tabs.find((t) => t.id === tabId);
          if (!tab) return;
          if (fromPane === toPane && src.tabs.length === 1) return;
          const panes = s.panes.map((p) => ({ ...p, tabs: [...p.tabs] }));
          // 元のペインから取り除く（空になるなら同じ場所の新しいタブを残す）
          const from = panes[fromPane];
          const oldIdx = from.tabs.findIndex((t) => t.id === tabId);
          from.tabs.splice(oldIdx, 1);
          if (from.tabs.length === 0) from.tabs.push(makeTab(tab.path));
          if (from.activeTabId === tabId) from.activeTabId = from.tabs[Math.max(0, oldIdx - 1)].id;
          // 移動先に挿入
          const to = panes[toPane];
          let idx = toIndex ?? to.tabs.length;
          if (fromPane === toPane && toIndex !== undefined && oldIdx < toIndex) idx -= 1;
          to.tabs.splice(Math.min(idx, to.tabs.length), 0, tab);
          to.activeTabId = tab.id;
          set({ panes, activePane: toPane });
        },

        navigate(pane, path) {
          updateTab(pane, (t) => {
            if (t.path === path) return t;
            const history = [...t.history.slice(0, t.index + 1), path];
            return { ...t, path, history, index: history.length - 1 };
          });
        },

        replacePath(pane, path) {
          updateTab(pane, (t) => ({ ...t, path, history: t.history.map((p, i) => i === t.index ? path : p) }));
        },

        back(pane) {
          updateTab(pane, (t) => (t.index > 0 ? { ...t, index: t.index - 1, path: t.history[t.index - 1] } : t));
        },

        forward(pane) {
          updateTab(pane, (t) =>
            t.index < t.history.length - 1 ? { ...t, index: t.index + 1, path: t.history[t.index + 1] } : t,
          );
        },

        up(pane) {
          const t = activeTab(get().panes[pane]);
          if (isRealPath(t.path) && t.path !== '/') {
            const parent = dirname(t.path);
            get().navigate(pane, parent);
            get().setSelection(activeTab(get().panes[pane]).id, [t.path], t.path);
          }
        },

        setSort(pane, key) {
          updateTab(pane, (t) => ({
            ...t,
            sort: t.sort.key === key ? { key, asc: !t.sort.asc } : { key, asc: key === 'name' || key === 'kind' },
          }));
        },

        setView(pane, view) {
          updateTab(pane, (t) => t.view === view ? t : { ...t, view });
        },

        setSelection(tabId, paths, anchor) {
          set((s) => ({
            selections: {
              ...s.selections,
              [tabId]: { paths, anchor: anchor === undefined ? (s.selections[tabId]?.anchor ?? null) : anchor },
            },
          }));
        },

        setFilter(tabId, q) {
          set((s) => ({ filters: { ...s.filters, [tabId]: q } }));
        },

        setPreview(preview) {
          set({ preview });
        },

        toggleHidden: () => set((s) => ({ showHidden: !s.showHidden })),
        togglePreview: () => set((s) => ({ showPreview: !s.showPreview })),
        setPreviewWidth: (w) => set({ previewWidth: Math.round(Math.min(640, Math.max(220, w))) }),
        setColumnWidth(key, px) {
          const width = clampColumnWidth(key, px);
          const widths = get().columnWidths;
          if (width !== widths[key]) set({ columnWidths: { ...widths, [key]: width } });
        },

        initFavorites(list) {
          if (!get().favorites) set({ favorites: list });
        },
        addFavorite(loc) {
          const favs = get().favorites ?? [];
          if (!favs.some((f) => f.path === loc.path)) set({ favorites: [...favs, loc] });
        },
        removeFavorite(path) {
          set((s) => ({ favorites: (s.favorites ?? []).filter((f) => f.path !== path) }));
        },
        toggleSection(key) {
          set((s) => ({ collapsed: { ...s.collapsed, [key]: !s.collapsed[key] } }));
        },

        setClipboard: (clipboard) => set({ clipboard }),

        showToast,
      };
    },
    {
      name: 'quadfinder-workspace',
      version: 1,
      partialize: (s) => ({
        layout: s.layout,
        panes: s.panes,
        activePane: s.activePane,
        workspaces: snapshotCurrent(s),
        currentWorkspaceId: s.currentWorkspaceId,
        showHidden: s.showHidden,
        showPreview: s.showPreview,
        previewWidth: s.previewWidth,
        columnWidths: s.columnWidths,
        favorites: s.favorites,
        collapsed: s.collapsed,
        appearance: s.appearance,
        devTools: s.devTools,
        showGitStatus: s.showGitStatus,
      }),
      // 古い保存データに新しい項目が無くても既定値で補う
      merge: (persisted, current) => {
        if (persisted == null) return current;
        const p = persisted as Partial<State>;
        const workspaces = readWorkspaces(p.workspaces);
        if (!workspaces.length) {
          // 旧形式では表示中のレイアウトとペインだけが保存されていた。
          const legacy = normalizeWorkspace({
            id: current.currentWorkspaceId,
            name: DEFAULT_WORKSPACE_NAME,
            layout: p.layout ?? current.layout,
            panes: Array.isArray(p.panes) ? p.panes : current.panes,
            activePane: p.activePane ?? current.activePane,
          });
          workspaces.push(legacy ?? snapshot(current, current.currentWorkspaceId, DEFAULT_WORKSPACE_NAME));
        }
        const ws = workspaces.find((entry) => entry.id === p.currentWorkspaceId) ?? workspaces[0];
        return {
          ...current,
          ...p,
          ...workspaceView(ws),
          workspaces,
          workspaceDialog: current.workspaceDialog,
          appearance: { ...DEFAULT_APPEARANCE, ...(p.appearance ?? {}) },
          devTools: { ...DEFAULT_DEV_TOOLS, ...p.devTools },
          showGitStatus: p.showGitStatus ?? true,
          columnWidths: { ...DEFAULT_COLUMN_WIDTHS, ...p.columnWidths },
        };
      },
    },
  ),
);

const PANE_LABELS: Record<Layout, string[]> = {
  '1': ['メイン'],
  '2h': ['左', '右'],
  '2v': ['上', '下'],
  '3': ['左', '右上', '右下'],
  '4': ['左上', '右上', '左下', '右下'],
};

export function paneLabel(layout: Layout, i: number): string {
  return PANE_LABELS[layout][i] ?? `ペイン${i + 1}`;
}

export function errorMessage(e: unknown): string {
  return typeof e === 'string' ? e : e instanceof Error ? e.message : JSON.stringify(e);
}
