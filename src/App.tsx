import { useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { listen } from '@tauri-apps/api/event';
import { api, isTauri } from './lib/api';
import { useStore, activeTab, LAYOUT_COUNT, type Layout } from './lib/store';
import type { OpenTarget, SidebarData } from './lib/types';
import { navKeyAction, mouseButtonAction, type NavAction } from './lib/navInput';
import { isTypingTarget } from './lib/dnd';
import { loadDevToolApps, nextPane, transfer, undoLastOperation } from './lib/actions';
import { devToolShortcut } from './lib/devTools';
import { Sidebar } from './components/Sidebar';
import { Toolbar } from './components/Toolbar';
import { PaneGrid } from './components/PaneGrid';
import { PreviewPanel } from './components/PreviewPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { WorkspaceNameDialog } from './components/WorkspaceNameDialog';
import { TransferProgress } from './components/TransferProgress';
import { useApplyAppearance, wallpaperBackground } from './lib/appearance';
import { fileSrc } from './lib/api';

const LAYOUT_KEYS: Layout[] = ['1', '2h', '2v', '3', '4'];

export default function App() {
  const [sidebar, setSidebar] = useState<SidebarData | null>(null);
  const showPreview = useStore((s) => s.showPreview);
  const toast = useStore((s) => s.toast);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const workspaceDialog = useStore((s) => s.workspaceDialog);
  const appearance = useStore((s) => s.appearance);
  useApplyAppearance(appearance);

  const pointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const targetPane = () => {
      const s = useStore.getState();
      const point = pointer.current;
      const pane = point && document.elementFromPoint(point.x, point.y)?.closest('[data-pane-index]');
      const index = pane ? Number(pane.getAttribute('data-pane-index')) : s.activePane;
      return Number.isInteger(index) && index >= 0 && index < LAYOUT_COUNT[s.layout] ? index : s.activePane;
    };
    const navigate = (action: NavAction) => {
      const s = useStore.getState();
      if (!s.settingsOpen && !s.workspaceDialog) s[action](targetPane());
    };
    const move = (e: MouseEvent) => { pointer.current = { x: e.clientX, y: e.clientY }; };
    const up = (e: MouseEvent) => {
      const action = mouseButtonAction(e.button);
      if (action) { e.preventDefault(); navigate(action); }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    const listener = isTauri ? listen<NavAction>('nav-mouse', e => navigate(e.payload)) : null;
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      void listener?.then(unlisten => unlisten());
    };
  }, []);

  // macOS のメニューバーからのショートカット
  useEffect(() => {
    if (!isTauri) return;
    const settings = listen('open-settings', () => {
      const s = useStore.getState();
      if (!s.workspaceDialog) s.setSettingsOpen(true);
    });
    const undo = listen('undo-shortcut', () => {
      const s = useStore.getState();
      if (isTypingTarget(document.activeElement)) document.execCommand('undo');
      else if (!s.settingsOpen && !s.workspaceDialog) void undoLastOperation();
    });
    return () => {
      void settings.then((unlisten) => unlisten());
      void undo.then((unlisten) => unlisten());
    };
  }, []);

  // ホームを設定し、イベントを購読してから起動時の要求を受け取る。
  useEffect(() => {
    void loadDevToolApps().catch((error) => console.error('開発用のアプリを取得できませんでした', error));
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let receivedDuringStartup: OpenTarget[] | null = [];
    const initialize = async () => {
      const d = await api.sidebar();
      if (disposed) return;
      setSidebar(d);
      const s = useStore.getState();
      s.setHome(d.home);
      s.initFavorites(d.favorites);

      if (isTauri) {
        const stop = await listen<OpenTarget[]>('open-targets', ({ payload }) => {
          if (disposed) return;
          if (receivedDuringStartup) receivedDuringStartup.push(...payload);
          else useStore.getState().openTargets(payload);
        });
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
      }

      const pending = await api.takePendingOpen().catch((error) => {
        console.error('起動時に開く項目を取得できませんでした', error);
        return [];
      });
      if (disposed) return;
      const targets = [...pending, ...(receivedDuringStartup ?? [])];
      receivedDuringStartup = null;
      useStore.getState().openTargets(targets);
    };
    void initialize().catch((error) => console.error('アプリの初期化に失敗しました', error));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // アプリ全体のショートカット
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (s.workspaceDialog) return;
      const p = s.activePane;
      const pane = s.panes[p];
      const meta = e.metaKey;

      if (meta && e.code === 'Comma') {
        e.preventDefault();
        s.setSettingsOpen(true);
        return;
      }
      if (s.settingsOpen) return;
      if (meta && e.code === 'KeyF') {
        e.preventDefault();
        document.getElementById('filter-input')?.focus();
        return;
      }
      if (isTypingTarget(e.target)) return;
      if (devToolShortcut(e)) return;

      const navigation = navKeyAction(e);
      // ⌘Z はメニュー「取り消す」（undo-shortcut イベント）だけで処理する（二重に取り消さないため）
      if (navigation) {
        e.preventDefault();
        s[navigation](p);
      } else if (meta && !e.shiftKey && e.code === 'KeyT') {
        e.preventDefault();
        s.newTab(p);
      } else if (meta && !e.shiftKey && e.code === 'KeyW') {
        e.preventDefault();
        s.closeTab(p, pane.activeTabId);
      } else if ((e.ctrlKey && e.key === 'Tab') || (meta && e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight'))) {
        e.preventDefault();
        const back = e.ctrlKey ? e.shiftKey : e.code === 'BracketLeft';
        s.cycleTab(p, back ? -1 : 1);
      } else if (e.key === 'Tab' && !meta && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        nextPane(e.shiftKey ? -1 : 1);
      } else if (e.ctrlKey && !meta && !e.altKey && !e.shiftKey && /^Digit[1-3]$/.test(e.code)) {
        e.preventDefault();
        s.setView(p, e.code === 'Digit1' ? 'icon' : e.code === 'Digit2' ? 'list' : 'column');
      } else if (meta && e.ctrlKey && !e.altKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
        e.preventDefault();
        const ws = s.workspaces[Number(e.code.slice(5)) - 1];
        if (ws) s.switchWorkspace(ws.id);
      } else if (meta && e.altKey && !e.ctrlKey && /^Digit[1-5]$/.test(e.code)) {
        e.preventDefault();
        s.setLayout(LAYOUT_KEYS[Number(e.code.slice(5)) - 1]);
      } else if (meta && !e.altKey && !e.ctrlKey && /^Digit[1-4]$/.test(e.code)) {
        e.preventDefault();
        const i = Number(e.code.slice(5)) - 1;
        if (i < LAYOUT_COUNT[s.layout]) s.focusPane(i);
      } else if (meta && e.shiftKey && e.code === 'Period') {
        e.preventDefault();
        s.toggleHidden();
      } else if (meta && e.shiftKey && e.code === 'KeyP') {
        e.preventDefault();
        s.togglePreview();
      } else if (meta && e.shiftKey && e.code === 'KeyH') {
        e.preventDefault();
        s.navigate(p, s.homeDir);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Finderなど外部からのドロップ → ドロップ位置のフォルダへコピー
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((ev) => {
        if (ev.payload.type !== 'drop' || ev.payload.paths.length === 0) return;
        const { x, y } = ev.payload.position;
        const dpr = window.devicePixelRatio || 1;
        const el = document.elementFromPoint(x / dpr, y / dpr)?.closest('[data-drop-dir]');
        const dest = el?.getAttribute('data-drop-dir');
        if (dest) void transfer(ev.payload.paths, dest, true);
      })
      .then((f) => (unlisten = f));
    return () => unlisten?.();
  }, []);

  // ウインドウタイトルを現在のフォルダに
  const title = useStore((s) => activeTab(s.panes[s.activePane]).path);
  useEffect(() => {
    document.title = title || 'QuadFinder';
  }, [title]);

  return (
    <div className="app">
      <Wallpaper />
      <Sidebar data={sidebar} />
      <div className="main">
        <Toolbar />
        <div className="content">
          <div className="panes">
            <PaneGrid />
            <TransferProgress />
          </div>
          {showPreview && <PreviewPanel />}
        </div>
      </div>
      {settingsOpen && <SettingsPanel />}
      {workspaceDialog && <WorkspaceNameDialog dialog={workspaceDialog} />}
      {toast && <div className="toast" ref={measureToast}>{toast}</div>}
    </div>
  );
}

function measureToast(toast: HTMLDivElement | null) {
  const app = toast?.parentElement;
  if (!toast || !app) return;
  const update = () => app.style.setProperty('--toast-height', `${toast.offsetHeight}px`);
  const observer = new ResizeObserver(update);
  update();
  observer.observe(toast);
  return () => {
    observer.disconnect();
    app.style.removeProperty('--toast-height');
  };
}

/** 背景（単色・グラデーション・画像） */
function Wallpaper() {
  const a = useStore((s) => s.appearance);
  if (a.wallpaper === 'none') return null;
  const src = a.wallpaperImage
    ? a.wallpaperImage.startsWith('data:') ? a.wallpaperImage : fileSrc(a.wallpaperImage)
    : null;
  const pad = a.wallpaperBlur * 2; // ぼかしで端が透けないよう少し大きく描く
  return (
    <div
      className="wallpaper"
      style={{
        background: wallpaperBackground(a, src),
        opacity: a.wallpaperOpacity,
        filter: a.wallpaperBlur ? `blur(${a.wallpaperBlur}px)` : undefined,
        inset: -pad,
      }}
    />
  );
}
