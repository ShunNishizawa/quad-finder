/**
 * Rust（Tauriコマンド）へのラッパー。
 * ブラウザで `npm run dev` したときはモックのファイルシステムで動くので、UIだけの確認もできる。
 */
import { Channel, invoke, convertFileSrc } from '@tauri-apps/api/core';
import { listen, TauriEvent } from '@tauri-apps/api/event';
import type { AppInfo, Entry, OpenTarget, SidebarData, Tag, TextPreview } from './types';
import { mock, mockFileSrc } from './mock';
import { dirname } from './path';
import type { Progress } from './progress';
import type { PathPair } from './undo';
import type { GitDirStatus } from './git';

export interface TransferResult {
  completed: PathPair[];
  cancelled: boolean;
  error: string | null;
}

export interface ItemResult {
  from: string;
  to: string | null;
  error: string | null;
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return isTauri ? invoke<T>(cmd, args) : (mock(cmd, args) as Promise<T>);
}

// ---------- フォルダ変更通知（FSEvents + アプリ内操作） ----------

type FsListener = (dirs: string[]) => void;
const fsListeners = new Set<FsListener>();
let tauriListenStarted = false;

export function subscribeFsChanged(cb: FsListener): () => void {
  fsListeners.add(cb);
  if (isTauri && !tauriListenStarted) {
    tauriListenStarted = true;
    void listen<string[]>('fs-changed', (e) => emitFsChanged(e.payload));
  }
  return () => {
    fsListeners.delete(cb);
  };
}

/** 自分で行った操作は FSEvents を待たずにすぐ反映する */
export function emitFsChanged(dirs: string[]) {
  fsListeners.forEach((l) => l(dirs));
}

const focusListeners = new Set<() => void>();
let tauriFocusListenStarted = false;

export function subscribeWindowFocus(cb: () => void): () => void {
  window.addEventListener('focus', cb);
  focusListeners.add(cb);
  if (isTauri && !tauriFocusListenStarted) {
    tauriFocusListenStarted = true;
    void listen(TauriEvent.WINDOW_FOCUS, () => focusListeners.forEach((listener) => listener())).catch(() => {
      tauriFocusListenStarted = false;
    });
  }
  return () => {
    focusListeners.delete(cb);
    window.removeEventListener('focus', cb);
  };
}

function touched(...paths: string[]) {
  const set = new Set<string>();
  for (const p of paths) {
    set.add(p);
    set.add(dirname(p));
  }
  emitFsChanged([...set]);
}

// ---------- API ----------

export const api = {
  listDir: (path: string, showHidden: boolean) => call<Entry[]>('list_dir', { path, showHidden }),
  gitStatus: (dir: string) => call<GitDirStatus | null>('git_status', { dir }),
  fileInfo: (path: string) => call<Entry>('file_info', { path }),
  countChildren: (path: string) => call<number>('count_children', { path }),
  sidebar: () => call<SidebarData>('sidebar_locations'),
  takePendingOpen: () => call<OpenTarget[]>('take_pending_open'),

  openPath: (path: string) => call<void>('open_path', { path }),
  appsForPath: (path: string) => call<AppInfo[]>('apps_for_path', { path }),
  installedApps: (bundleIds: string[]) => call<AppInfo[]>('installed_apps', { bundleIds }),
  openWith: (paths: string[], app: string) => call<boolean>('open_with', { paths, app }),
  reveal: (path: string) => call<void>('reveal_in_finder', { path }),
  repoRelativePaths: (paths: string[]) => call<string[]>('repo_relative_paths', { paths }),
  copyText: (text: string) => call<void>('copy_text', { text }),
  writeFileUrls: (paths: string[]) => call<void>('write_file_urls', { paths }),
  readFileUrls: () => call<string[]>('read_file_urls'),

  async trash(paths: string[]) {
    const results = await call<ItemResult[]>('move_to_trash', { paths });
    touched(...results.filter((item) => !item.error).flatMap(({ from, to }) => to ? [from, to] : [from]));
    return results;
  },
  async transfer(sources: string[], destDir: string, copy: boolean, jobId: string, onProgress: (progress: Progress) => void) {
    const progress = isTauri ? new Channel<Progress>(onProgress) : onProgress;
    const result = await call<TransferResult>(copy ? 'copy_items' : 'move_items', { sources, destDir, jobId, onProgress: progress });
    emitFsChanged([destDir]);
    if (!copy) touched(...result.completed.map(({ from }) => from));
    return result;
  },
  cancelJob: (jobId: string) => call<void>('cancel_job', { jobId }),
  async restore(pairs: PathPair[]) {
    const results = await call<ItemResult[]>('restore_items', { pairs });
    touched(...results.flatMap(({ from, to }) => to ? [from, to] : [from]));
    return results;
  },
  async createFolder(dir: string) {
    const p = await call<string>('create_folder', { dir });
    touched(p);
    return p;
  },
  async rename(path: string, newName: string, preserveWhitespace = false) {
    const p = await call<string>('rename_item', { path, newName, preserveWhitespace });
    touched(path);
    return p;
  },

  searchFiles: (query: string, scope: string | null) => call<Entry[]>('search_files', { query, scope }),
  taggedFiles: (tag: string) => call<Entry[]>('tagged_files', { tag }),
  async setTags(path: string, tags: Tag[]) {
    await call<void>('set_tags', { path, tags });
    touched(path);
  },

  watch: (path: string) => call<void>('watch_dir', { path }).catch(() => {}),
  unwatch: (path: string) => call<void>('unwatch_dir', { path }).catch(() => {}),

  readText: (path: string, maxBytes = 256 * 1024) => call<TextPreview>('read_text', { path, maxBytes }),
  thumbnail: (path: string, size = 512) => call<string | null>('thumbnail', { path, size }),
  quickLook: (paths: string[], index: number) => call<boolean>('quick_look', { paths, index }),
  allowAsset: (path: string) => call<void>('allow_asset', { path }),
};

/** ローカルファイルを <img> / <video> / <iframe> で読むためのURL */
export function fileSrc(path: string): string {
  return isTauri ? convertFileSrc(path) : mockFileSrc(path);
}

export function fileIconUrl(path: string, size: number): string | null {
  if (!isTauri) return null;
  const pixels = Math.min(512, Math.max(16, Math.round(size * (window.devicePixelRatio || 1))));
  return `fileicon://localhost/${encodeURIComponent(path)}?size=${pixels}`;
}
