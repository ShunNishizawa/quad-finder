/** UIの複数箇所から使うファイル操作（エラーはトーストで表示） */
import { api, isTauri } from './api';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { errorMessage, useStore, activeTab, LAYOUT_COUNT, type Tab } from './store';
import type { Entry, Tag } from './types';
import { FINDER_TAGS } from './types';
import { basename, isRealPath } from './path';

const toast = (m: string) => useStore.getState().showToast(m);

async function guard<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast(errorMessage(e));
    return undefined;
  }
}

export function transfer(paths: string[], destDir: string, copy: boolean) {
  if (!isRealPath(destDir) || paths.length === 0) return;
  return guard(() => (copy ? api.copy(paths, destDir) : api.move(paths, destDir)));
}

export function trash(paths: string[]) {
  if (paths.length) return guard(() => api.trash(paths));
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
  if (p) useStore.getState().requestRename(p);
}

export function rename(path: string, name: string) {
  return guard(() => api.rename(path, name));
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
