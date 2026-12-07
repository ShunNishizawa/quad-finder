import type { MenuSpec } from './contextMenu';
import { dirname } from './path';
import type { AppInfo, AppRef, Entry } from './types';

export type DevTool = 'terminal' | 'editor';
export type DevTools = Record<DevTool, AppRef | null>;

export const DEV_TOOL_LABELS: Record<DevTool, string> = { terminal: 'ターミナル', editor: 'エディタ' };
export const TERMINAL_BUNDLE_ID = 'com.apple.Terminal';
export const OTHER_TERMINAL_BUNDLE_IDS = [
  'com.googlecode.iterm2', 'dev.warp.Warp-Stable', 'com.mitchellh.ghostty',
  'com.github.wez.wezterm', 'org.alacritty', 'net.kovidgoyal.kitty',
];
export const EDITOR_BUNDLE_IDS = [
  'com.microsoft.VSCode', 'com.todesktop.230313mt0jdewmk', 'dev.zed.Zed',
  'com.sublimetext.4', 'com.apple.dt.Xcode', 'com.jetbrains.goland', 'com.jetbrains.intellij',
  'com.jetbrains.intellij.ce', 'com.jetbrains.WebStorm', 'com.jetbrains.pycharm',
  'com.jetbrains.pycharm.ce', 'com.apple.TextEdit',
];

export function openWithMenu(apps: AppInfo[], openApp: (app: AppInfo) => void, chooseOther: () => void): MenuSpec[] {
  const defaults: MenuSpec[] = [];
  const alternatives: MenuSpec[] = [];
  for (const app of apps) {
    const item = {
      label: app.is_default ? `${app.name}（デフォルト）` : app.name,
      action: () => openApp(app),
    };
    (app.is_default ? defaults : alternatives).push(item);
  }
  return [
    ...defaults,
    ...(defaults.length ? ['-' as const] : []),
    ...alternatives,
    ...(alternatives.length ? ['-' as const] : []),
    { label: 'その他…', action: chooseOther },
  ];
}

export function devToolMenu(editor: AppRef | null, enabled: boolean, open: (tool: DevTool) => void): MenuSpec[] {
  return [
    { label: 'ターミナルで開く', enabled, action: () => open('terminal') },
    { label: editor ? `“${editor.name}” で開く` : 'エディタで開く', enabled, action: () => open('editor') },
  ];
}

export function terminalDirectories(entries: Pick<Entry, 'path' | 'isDir'>[]): string[] {
  return [...new Set(entries.map((entry) => entry.isDir ? entry.path : dirname(entry.path)))];
}

export function devToolShortcut(e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'altKey' | 'ctrlKey' | 'shiftKey'>): DevTool | null {
  if (!e.metaKey || !e.altKey || e.ctrlKey || e.shiftKey) return null;
  if (e.code === 'KeyT') return 'terminal';
  if (e.code === 'KeyE') return 'editor';
  return null;
}
