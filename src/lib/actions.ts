/** UIの複数箇所から使うファイル操作（エラーはトーストで表示） */
import { api, isTauri, type ItemResult } from './api';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { errorMessage, useStore, useJobStore, activeTab, LAYOUT_COUNT, type Tab } from './store';
import type { Entry, Tag } from './types';
import { FINDER_TAGS } from './types';
import { basename, isRealPath } from './path';
import { inverseOf, undoMessage, type UndoEntry } from './undo';
import { DEV_TOOL_LABELS, EDITOR_BUNDLE_IDS, OTHER_TERMINAL_BUNDLE_IDS, TERMINAL_BUNDLE_ID, terminalDirectories, type DevTool } from './devTools';

const toast = (m: string) => useStore.getState().showToast(m);

async function guard<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast(errorMessage(e));
    return undefined;
  }
}

const recordUndo = (entry: UndoEntry) => useStore.getState().recordUndo(entry);

export async function openWith(paths: string[], app: string) {
  await guard(async () => {
    if (!await api.openWith(paths, app)) toast('アプリケーションが見つかりません');
  });
}

export async function chooseAppAndOpen(paths: string[]) {
  await guard(async () => {
    const app = await openDialog({
      multiple: false,
      directory: false,
      defaultPath: '/Applications',
      filters: [{ name: 'アプリケーション', extensions: ['app'] }],
    });
    if (typeof app === 'string') await openWith(paths, app);
  });
}

export async function loadDevToolApps() {
  const [systemTerminal, otherTerminals, editors] = await Promise.all([
    api.installedApps([TERMINAL_BUNDLE_ID]),
    api.installedApps(OTHER_TERMINAL_BUNDLE_IDS),
    api.installedApps(EDITOR_BUNDLE_IDS),
  ]);
  const s = useStore.getState();
  if (!s.devTools.terminal && systemTerminal[0]) s.setDevTool('terminal', systemTerminal[0]);
  if (!s.devTools.editor && editors[0]) s.setDevTool('editor', editors[0]);
  return { terminal: [...systemTerminal, ...otherTerminals], editor: editors };
}

export async function openDevTool(tool: DevTool, paths: string[], currentDir: string, entries: Entry[] = []) {
  if (!paths.length && !isRealPath(currentDir)) return;
  const s = useStore.getState();
  const app = s.devTools[tool];
  const chooseInSettings = () => {
    s.showToast(`設定で${DEV_TOOL_LABELS[tool]}を選んでください`);
    s.setSettingsOpen(true);
  };
  if (!app) {
    chooseInSettings();
    return;
  }
  await guard(async () => {
    let targets = paths.length ? paths : [currentDir];
    if (tool === 'terminal' && paths.length) {
      const byPath = new Map(entries.map((entry) => [entry.path, entry]));
      const selectedEntries = await Promise.all(paths.map((path) => byPath.get(path) ?? api.fileInfo(path)));
      targets = terminalDirectories(selectedEntries);
    }
    if (!await api.openWith(targets, app.path)) chooseInSettings();
  });
}

export async function transfer(paths: string[], destDir: string, copy: boolean) {
  if (!isRealPath(destDir) || paths.length === 0) return;
  const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const jobs = useJobStore.getState();
  const kind = copy ? 'copy' : 'move';
  jobs.addJob({ id, kind, destination: basename(destDir), startedAt: performance.now(), progress: null, cancelling: false });
  try {
    return await guard(async () => {
      const result = await api.transfer(paths, destDir, copy, id, (progress) => jobs.updateJob(id, { progress }));
      recordUndo(copy
        ? { kind: 'copy', paths: result.completed.map(({ to }) => to) }
        : { kind: 'move', pairs: result.completed });
      if (result.error) toast(result.error);
      else if (result.cancelled) toast(`${copy ? 'コピー' : '移動'}を中止しました`);
      return result;
    });
  } finally {
    jobs.removeJob(id);
  }
}

export async function cancelTransfer(id: string) {
  const jobs = useJobStore.getState();
  if (!jobs.jobs.some((job) => job.id === id && !job.cancelling)) return;
  jobs.updateJob(id, { cancelling: true });
  const cancelled = await guard(async () => {
    await api.cancelJob(id);
    return true;
  });
  if (!cancelled) jobs.updateJob(id, { cancelling: false });
}

function itemErrors(results: ItemResult[]): string[] {
  return results.flatMap(({ error }) => error ? [error] : []);
}

export function trash(paths: string[]) {
  if (!paths.length) return;
  return guard(async () => {
    const results = await api.trash(paths);
    recordUndo({ kind: 'trash', pairs: results.flatMap(({ from, to, error }) => to && !error ? [{ from, to }] : []) });
    const errors = itemErrors(results);
    if (errors.length) toast(errors.join(' / '));
  });
}

let undoing = false;

export async function undoLastOperation() {
  if (undoing) return;
  const entry = useStore.getState().takeUndo();
  if (!entry) return;
  undoing = true;
  try {
    await guard(async () => {
      const inverse = inverseOf(entry);
      let results: ItemResult[];
      if (inverse.kind === 'trash') {
        results = await api.trash(inverse.paths);
      } else if (inverse.kind === 'restore') {
        results = await api.restore(inverse.pairs);
      } else {
        const [{ from, to }] = inverse.pairs;
        await api.rename(to, basename(from), true);
        results = [{ from, to, error: null }];
      }
      const names = results.filter(({ error }) => !error).map(({ from }) => basename(from));
      const messages = itemErrors(results);
      if (names.length) messages.unshift(undoMessage(entry, names));
      if (messages.length) toast(messages.join(' / '));
    });
  } finally {
    undoing = false;
  }
}

export function openEntry(pane: number, e: Entry, newTab = false) {
  const s = useStore.getState();
  if (e.isDir) {
    if (newTab) s.newTab(pane, e.path);
    else s.navigate(pane, e.path);
  } else {
    void guard(() => api.openPath(e.path));
  }
}

/** 新規フォルダを作り、すぐ名前変更モードにする */
export async function newFolder(dir: string) {
  if (!isRealPath(dir)) return;
  const p = await guard(() => api.createFolder(dir));
  if (p) {
    recordUndo({ kind: 'newFolder', paths: [p] });
    useStore.getState().requestRename(p);
  }
}

export function rename(path: string, name: string) {
  return guard(async () => {
    const to = await api.rename(path, name);
    if (to !== path) recordUndo({ kind: 'rename', pairs: [{ from: path, to }] });
    return to;
  });
}

let quickLookOrigin: { tabId: string; tabPath: string; paths: Set<string> } | null = null;
let quickLookListener: Promise<UnlistenFn> | undefined;

export function quickLook(paths: string[], index: number, tab: Tab) {
  return guard(async () => {
    if (isTauri) {
      quickLookListener ??= listen<string>('quicklook-index', ({ payload: path }) => {
        const origin = quickLookOrigin;
        if (!origin?.paths.has(path)) return;
        const state = useStore.getState();
        const tabStillOpen = state.panes.some((pane) =>
          pane.tabs.some((item) => item.id === origin.tabId && item.path === origin.tabPath),
        );
        if (tabStillOpen) state.setSelection(origin.tabId, [path], path);
      });
      await quickLookListener;
    }
    const opened = await api.quickLook(paths, index);
    quickLookOrigin = opened ? { tabId: tab.id, tabPath: tab.path, paths: new Set(paths) } : null;
    return opened;
  });
}

export function quickLookSelection(paths: string[], focused = paths.at(-1)): { paths: string[]; index: number } | null {
  if (!paths.length) return null;
  const index = focused === undefined ? -1 : paths.indexOf(focused);
  return { paths, index: index < 0 ? paths.length - 1 : index };
}

export function reveal(path: string) {
  return guard(() => api.reveal(path));
}

export function toggleTag(entry: Entry, tag: Tag) {
  const has = entry.tags.some((t) => t.name === tag.name);
  const next = has ? entry.tags.filter((t) => t.name !== tag.name) : [...entry.tags, tag];
  return guard(() => api.setTags(entry.path, next));
}

export function pathsToText(paths: string[]): string {
  return paths.join('\n');
}

export function copyPaths(paths: string[]) {
  if (!paths.length) return;
  return guard(async () => {
    await api.copyText(pathsToText(paths));
    toast(paths.length === 1 ? '絶対パスをコピーしました' : `${paths.length} 項目の絶対パスをコピーしました`);
  });
}

export function copyRelativePaths(paths: string[]) {
  if (!paths.length) return;
  return guard(async () => {
    const relativePaths = await api.repoRelativePaths(paths);
    await api.copyText(pathsToText(relativePaths));
    toast(paths.length === 1 ? '相対パスをコピーしました' : `${paths.length} 項目の相対パスをコピーしました`);
  });
}

export function copyToClipboard(paths: string[]) {
  if (!paths.length) return;
  useStore.getState().setClipboard(paths);
  return guard(async () => {
    await api.writeFileUrls(paths);
    toast(paths.length === 1 ? `「${basename(paths[0])}」をコピーしました` : `${paths.length} 項目をコピーしました`);
  });
}

export function choosePasteSource(pasteboard: string[], app: string[] | null): string[] {
  return pasteboard.length ? pasteboard : app ?? [];
}

export async function readPasteSource() {
  const pasteboard = await guard(() => api.readFileUrls());
  // Tauri では ⌘C が NSPasteboard に書くので、OS 側だけを正とする（他アプリで別の物をコピーした後に古いファイルを貼らない）
  return pasteboard && choosePasteSource(pasteboard, isTauri ? null : useStore.getState().clipboard);
}

export async function paste(pane: number, move: boolean) {
  const s = useStore.getState();
  const dir = activeTab(s.panes[pane]).path;
  const paths = await readPasteSource();
  if (!paths?.length) return;
  const result = transfer(paths, dir, !move);
  if (move) s.setClipboard(null);
  return result;
}

/** 次に表示されているペイン（Tabキー用） */
export function nextPane(dir: 1 | -1 = 1) {
  const s = useStore.getState();
  const n = LAYOUT_COUNT[s.layout];
  s.focusPane((s.activePane + dir + n) % n);
}

export { FINDER_TAGS };
