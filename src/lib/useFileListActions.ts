import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { useStore, activeTab, LAYOUT_COUNT, paneLabel, type Tab, type Selection } from './store';
import type { Entry } from './types';
import { dirname, isRealPath } from './path';
import { DND_DIRS, DND_FILES, has, read, isCopy, isTypingTarget } from './dnd';
import {
  transfer, trash, openEntry, rename, quickLook, quickLookSelection, reveal, toggleTag, copyToClipboard, copyPaths, copyRelativePaths, paste, readPasteSource, newFolder, FINDER_TAGS,
  chooseAppAndOpen, openDevTool, openWith,
} from './actions';
import { api } from './api';
import { popupMenu, type MenuSpec } from './contextMenu';
import { devToolMenu, devToolShortcut, openWithMenu } from './devTools';
import { createSwipeTracker } from './navInput';
import { marqueeSelect, type MarqueeMode, type Point } from './marquee';
import { gridArrowIndex, type GridArrow } from './iconGrid';

const EMPTY_SEL: Selection = { paths: [], anchor: null };

export interface ColumnActions {
  path: string;
  childPath?: string;
  activate: (row: Entry, parent: string) => void;
  onArrow: (direction: 'left' | 'right', selected?: Entry) => void;
}

interface Options {
  paneIndex: number;
  tab: Tab;
  active: boolean;
  rows: Entry[];
  scrollRef: React.RefObject<HTMLDivElement | null>;
  scrollTo: (index: number) => void;
  marqueeHits: (start: Point, end: Point) => string[];
  iconColumns?: number;
  column?: ColumnActions;
}

export function useFileListActions({ paneIndex, tab, active, rows, scrollRef, scrollTo, marqueeHits, iconColumns, column }: Options) {
  const ancestor = column?.childPath !== undefined;
  const path = column?.path ?? tab.path;
  const storedSelection = useStore((s) => ancestor ? EMPTY_SEL : s.selections[tab.id] ?? EMPTY_SEL);
  const selection = useMemo(() => {
    if (!column || !storedSelection.paths.length) return storedSelection;
    const paths = new Set(rows.map((row) => row.path));
    return {
      paths: storedSelection.paths.filter((p) => paths.has(p)),
      anchor: storedSelection.anchor && paths.has(storedSelection.anchor) ? storedSelection.anchor : null,
    };
  }, [column, rows, storedSelection]);
  const renameRequest = useStore((s) => ancestor ? null : s.renameRequest);
  const isTagView = !isRealPath(path);
  const selected = useMemo(() => new Set(selection.paths), [selection.paths]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const suppressClick = useRef(false);
  const stopMarquee = useRef<(() => void) | null>(null);
  useEffect(() => () => stopMarquee.current?.(), [path, ancestor, iconColumns]);
  useEffect(() => { if (ancestor) setRenaming(null); }, [ancestor]);

  const store = useStore.getState;
  const select = (paths: string[], anchor?: string | null) => store().setSelection(tab.id, paths, anchor);
  const indexOf = (path: string | null | undefined) => (path ? rows.findIndex((r) => r.path === path) : -1);
  const entryOf = (path: string) => rows.find((r) => r.path === path);

  // アクティブペインの選択をプレビューに反映
  useEffect(() => {
    if (!active || ancestor) return;
    const last = selection.paths[selection.paths.length - 1];
    store().setPreview(last ? (rows.find((r) => r.path === last) ?? null) : null);
  }, [active, ancestor, selection.paths, rows, store]);

  // 新規フォルダ作成後などの名前変更リクエスト
  useEffect(() => {
    if (!renameRequest) return;
    const i = rows.findIndex((r) => r.path === renameRequest);
    if (i >= 0) {
      store().requestRename(null);
      select([renameRequest], renameRequest);
      setRenaming(renameRequest);
      scrollTo(i);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renameRequest, rows]);

  // ---------- マウス ----------

  const startMarquee = (e: React.MouseEvent<HTMLDivElement>) => {
    suppressClick.current = false;
    if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest('[draggable="true"], input')) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    if (e.clientX >= rect.left + el.clientWidth || e.clientY >= rect.top + el.clientHeight) return;
    stopMarquee.current?.();
    const start = { x: e.clientX - rect.left + el.scrollLeft, y: e.clientY - rect.top + el.scrollTop };
    const origin = { x: e.clientX, y: e.clientY };
    const base = [...selection.paths], anchor = selection.anchor;
    const mode: MarqueeMode = e.metaKey ? 'toggle' : e.shiftKey ? 'add' : 'replace';
    let point = origin, moved = false, frame = 0;
    const update = () => {
      const bounds = el.getBoundingClientRect();
      const x = point.x - bounds.left + el.scrollLeft, y = point.y - bounds.top + el.scrollTop;
      const hits = marqueeHits(start, { x, y });
      store().setSelection(tab.id, marqueeSelect(base, hits, mode), hits[0] ?? anchor);
      setMarquee({ left: Math.min(start.x, x), top: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) });
    };
    const autoscroll = () => {
      frame = 0;
      if (!moved) return;
      const bounds = el.getBoundingClientRect();
      const bottom = bounds.top + el.clientHeight;
      const outside = point.y < bounds.top ? point.y - bounds.top : point.y > bottom ? point.y - bottom : 0;
      if (outside) {
        const before = el.scrollTop;
        el.scrollTop += Math.sign(outside) * Math.min(24, Math.abs(outside) * 0.2);
        if (el.scrollTop !== before) update();
        frame = requestAnimationFrame(autoscroll);
      }
    };
    const move = (event: MouseEvent) => {
      point = { x: event.clientX, y: event.clientY };
      if (!moved && Math.hypot(point.x - origin.x, point.y - origin.y) < 3) return;
      moved = true;
      event.preventDefault();
      update();
      if (!frame) frame = requestAnimationFrame(autoscroll);
    };
    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      cancelAnimationFrame(frame);
      setMarquee(null);
      stopMarquee.current = null;
    };
    const up = () => { suppressClick.current = moved; stop(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    stopMarquee.current = stop;
  };

  const onRowClick = (e: React.MouseEvent, row: Entry, index: number) => {
    e.stopPropagation();
    if (column && (ancestor || (row.isDir && !e.metaKey && !e.shiftKey && !e.ctrlKey && !e.altKey))) {
      if (e.detail < 2) column.activate(row, path);
      return;
    }
    if (e.metaKey) {
      const next = selected.has(row.path)
        ? selection.paths.filter((p) => p !== row.path)
        : [...selection.paths, row.path];
      select(next, row.path);
    } else if (e.shiftKey && selection.anchor) {
      const a = indexOf(selection.anchor);
      const [from, to] = a < index ? [a, index] : [index, a];
      select(rows.slice(Math.max(0, from), to + 1).map((r) => r.path), selection.anchor);
    } else {
      select([row.path], row.path);
    }
  };

  const onDragStart = (e: React.DragEvent, row: Entry) => {
    if (stopMarquee.current) { e.preventDefault(); return; }
    const paths = selected.has(row.path) ? selection.paths : [row.path];
    if (!selected.has(row.path)) select([row.path], row.path);
    e.dataTransfer.setData(DND_FILES, JSON.stringify(paths));
    const dirs = paths.filter((p) => entryOf(p)?.isDir);
    if (dirs.length) e.dataTransfer.setData(DND_DIRS, JSON.stringify(dirs));
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const dropOn = (e: React.DragEvent, dest: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    const paths = read<string[]>(e, DND_FILES, []).filter((p) => p !== dest);
    void transfer(paths, dest, isCopy(e));
  };

  const rowDragOver = (e: React.DragEvent, row: Entry) => {
    if (!row.isDir || !has(e, DND_FILES)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = isCopy(e) ? 'copy' : 'move';
    setDropTarget(row.path);
  };

  const bgDragOver = (e: React.DragEvent) => {
    if (isTagView || !has(e, DND_FILES)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = isCopy(e) ? 'copy' : 'move';
    setDropTarget('__bg__');
  };

  const bgDragLeave = (e: React.DragEvent) => {
    if (!scrollRef.current?.contains(e.relatedTarget as Node)) setDropTarget(null);
  };

  // ---------- 右クリックメニュー ----------

  const otherPanes = (path: string): MenuSpec[] => {
    const s = store();
    return Array.from({ length: LAYOUT_COUNT[s.layout] }, (_, i) => i)
      .filter((i) => i !== paneIndex)
      .map((i) => ({ label: `${paneLabel(s.layout, i)}ペイン`, action: () => s.newTab(i, path) }));
  };

  const onRowContext = async (e: React.MouseEvent, row: Entry) => {
    e.preventDefault();
    e.stopPropagation();
    let paths = selection.paths;
    if (!selected.has(row.path)) {
      paths = [row.path];
      select(paths, row.path);
    }
    const n = paths.length;
    const others = otherPanes(row.path);
    const apps = await api.appsForPath(paths[0]).catch(() => []);
    void popupMenu([
      { label: '開く', action: () => openEntry(paneIndex, row) },
      {
        label: 'このアプリケーションで開く',
        submenu: openWithMenu(apps, (app) => void openWith(paths, app.path), () => void chooseAppAndOpen(paths)),
      },
      ...devToolMenu(store().devTools.editor, true, (tool) => void openDevTool(tool, paths, path, rows)),
      ...(isTagView ? [{ label: 'このファイルのあるフォルダを開く', action: () => {
        store().navigate(paneIndex, dirname(row.path));
        store().setSelection(activeTab(store().panes[paneIndex]).id, [row.path], row.path);
      } }] : []),
      ...(row.isDir
        ? ([
            { label: '新規タブで開く', action: () => store().newTab(paneIndex, row.path) },
            ...(others.length ? [{ label: '他のペインのタブで開く', submenu: others }] : []),
          ] as MenuSpec[])
        : []),
      '-',
      { label: 'ゴミ箱に入れる', action: () => void trash(paths) },
      '-',
      { label: '名前を変更', enabled: n === 1, action: () => setRenaming(row.path) },
      { label: '複製', action: () => void transfer(paths, dirname(row.path), true) },
      { label: n > 1 ? `${n} 項目をコピー` : `“${row.name}”をコピー`, action: () => void copyToClipboard(paths) },
      { label: n > 1 ? `${n} 項目の絶対パスをコピー` : '絶対パスをコピー', action: () => void copyPaths(paths) },
      { label: n > 1 ? `${n} 項目の相対パスをコピー` : '相対パスをコピー', action: () => void copyRelativePaths(paths) },
      { label: 'Quick Look', action: () => {
        const preview = quickLookSelection(paths, row.path);
        if (preview) void quickLook(preview.paths, preview.index, tab);
      } },
      { label: 'Finderで表示', action: () => void reveal(row.path) },
      '-',
      {
        label: 'タグ',
        submenu: FINDER_TAGS.map((t) => ({
          label: t.name,
          checked: row.tags.some((x) => x.name === t.name),
          action: () => paths.forEach((p) => { const en = entryOf(p); if (en) void toggleTag(en, t); }),
        })),
      },
      ...(row.isDir
        ? (['-', { label: 'サイドバーに追加', action: () => store().addFavorite({ name: row.name, path: row.path, icon: 'folder' }) }] as MenuSpec[])
        : []),
    ]);
  };

  const onBgContext = async (e: React.MouseEvent) => {
    e.preventDefault();
    select([], null);
    const pasteCount = (await readPasteSource())?.length ?? 0;
    const s = store();
    void popupMenu([
      { label: '新規フォルダ', enabled: !isTagView, action: () => void newFolder(tab.path) },
      { label: '絶対パスをコピー', enabled: !isTagView, action: () => void copyPaths([tab.path]) },
      { label: '相対パスをコピー', enabled: !isTagView, action: () => void copyRelativePaths([tab.path]) },
      {
        label: pasteCount ? `${pasteCount} 項目をペースト` : 'ペースト',
        enabled: pasteCount > 0 && !isTagView,
        action: () => void paste(paneIndex, false),
      },
      '-',
      { label: '新規タブ', action: () => s.newTab(paneIndex, tab.path) },
      { label: 'Finderで表示', enabled: !isTagView, action: () => void reveal(tab.path) },
      ...devToolMenu(s.devTools.editor, !isTagView, (tool) => void openDevTool(tool, [], path)),
      { label: '隠しファイルを表示', checked: s.showHidden, action: () => s.toggleHidden() },
    ]);
  };

  // ---------- キーボード ----------

  const typeAhead = useRef({ text: '', at: 0 });

  useEffect(() => {
    if (!active || ancestor) return;
    const focused = document.activeElement;
    if (focused === document.body || focused?.classList.contains('list-scroll')) {
      scrollRef.current?.focus({ preventScroll: true });
    }
  }, [active, ancestor, path, scrollRef]);

  useEffect(() => {
    if (!active || ancestor) return;

    const onKey = (e: KeyboardEvent) => {
      const s = store();
      if (isTypingTarget(e.target) || renaming || s.settingsOpen || s.workspaceDialog) return;
      const tool = devToolShortcut(e);
      if (tool) {
        if (scrollRef.current?.contains(document.activeElement) && (selection.paths.length || !isTagView)) {
          e.preventDefault();
          if (!e.repeat) void openDevTool(tool, selection.paths, path, rows);
        }
        return;
      }
      const last = selection.paths[selection.paths.length - 1];
      const lastIdx = indexOf(last);
      const meta = e.metaKey;

      const vertical = e.key === 'ArrowDown' || e.key === 'ArrowUp';
      const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      if (column && horizontal && !meta && !e.altKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        column.onArrow(e.key === 'ArrowLeft' ? 'left' : 'right', rows[lastIdx]);
      } else if (!meta && (vertical || (iconColumns && horizontal))) {
        e.preventDefault();
        if (!rows.length) return;
        const next = iconColumns
          ? gridArrowIndex(lastIdx, rows.length, iconColumns, e.key as GridArrow)
          : e.key === 'ArrowDown'
            ? Math.min(rows.length - 1, lastIdx + 1)
            : Math.max(0, lastIdx < 0 ? rows.length - 1 : lastIdx - 1);
        if (e.shiftKey && selection.anchor) {
          const a = indexOf(selection.anchor);
          const [from, to] = a < next ? [a, next] : [next, a];
          // 最後に動かした項目をプレビュー対象にするため末尾に置く
          const range = rows.slice(from, to + 1).map((r) => r.path).filter((p) => p !== rows[next].path);
          select([...range, rows[next].path], selection.anchor);
        } else {
          select([rows[next].path], rows[next].path);
        }
        scrollTo(next);
      } else if (meta && e.key === 'ArrowUp') {
        e.preventDefault();
        s.up(paneIndex);
      } else if ((meta && e.key === 'ArrowDown') || (meta && e.code === 'KeyO') || (e.key === 'Enter' && !meta && !e.isComposing)) {
        e.preventDefault();
        const targets = selection.paths.map(entryOf).filter((x): x is Entry => !!x);
        const dir = targets.find((t) => t.isDir);
        if (dir) openEntry(paneIndex, dir);
        targets.filter((t) => !t.isDir).forEach((t) => openEntry(paneIndex, t));
      } else if (e.key === 'F2' && !meta) {
        e.preventDefault();
        if (selection.paths.length === 1) {
          if ((column || iconColumns) && lastIdx >= 0) scrollTo(lastIdx);
          setRenaming(selection.paths[0]);
        }
      } else if (e.key === ' ' && !meta) {
        e.preventDefault();
        const preview = quickLookSelection(selection.paths);
        if (preview) void quickLook(preview.paths, preview.index, tab);
      } else if (meta && e.key === 'Backspace') {
        e.preventDefault();
        void trash(selection.paths);
      } else if (meta && e.code === 'KeyA' && !e.shiftKey) {
        e.preventDefault();
        select(rows.map((r) => r.path), rows[0]?.path ?? null);
      } else if (meta && e.altKey && e.code === 'KeyC' && !e.shiftKey) {
        e.preventDefault();
        if (selection.paths.length) void copyPaths(selection.paths);
        else if (!isTagView) void copyPaths([tab.path]);
      } else if (meta && e.code === 'KeyC' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        void copyToClipboard(selection.paths);
      } else if (meta && e.code === 'KeyV' && !isTagView) {
        e.preventDefault();
        void paste(paneIndex, e.altKey); // ⌥⌘V で移動
      } else if (meta && e.code === 'KeyD') {
        e.preventDefault();
        if (last) void transfer(selection.paths, dirname(last), true);
      } else if (meta && e.shiftKey && e.code === 'KeyN') {
        e.preventDefault();
        void newFolder(tab.path);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        if (!rows.length) return;
        const i = e.key === 'Home' ? 0 : rows.length - 1;
        select([rows[i].path], rows[i].path);
        scrollTo(i);
      } else if (e.key.length === 1 && !meta && !e.ctrlKey && !e.altKey) {
        // タイプして選択（Finderと同じ）
        const now = Date.now();
        const ta = typeAhead.current;
        ta.text = now - ta.at > 900 ? e.key.toLowerCase() : ta.text + e.key.toLowerCase();
        ta.at = now;
        const i = rows.findIndex((r) => r.name.toLowerCase().startsWith(ta.text));
        if (i >= 0) {
          select([rows[i].path], rows[i].path);
          scrollTo(i);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, ancestor, rows, selection, renaming, tab.id, tab.path, paneIndex, column, iconColumns, path, scrollRef]);

  const backgroundProps = {
    tabIndex: ancestor ? undefined : -1,
    'data-drop-dir': isTagView ? undefined : path,
    onMouseDown: ancestor ? undefined : (e: React.MouseEvent<HTMLDivElement>) => {
      if (!isTypingTarget(e.target)) e.currentTarget.focus({ preventScroll: true });
      startMarquee(e);
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        e.stopPropagation();
      }
    },
    onClick: ancestor ? undefined : () => select([], null),
    onContextMenu: ancestor ? undefined : onBgContext,
    onDragOver: bgDragOver,
    onDragLeave: bgDragLeave,
    onDrop: (e: React.DragEvent) => !isTagView && dropOn(e, path),
  };

  const entryProps = (row: Entry, index: number) => ({
    title: isTagView ? row.path : undefined,
    'data-drop-dir': row.isDir ? row.path : undefined,
    draggable: !ancestor && renaming !== row.path && selected.has(row.path),
    onDragStart: ancestor ? undefined : (e: React.DragEvent) => onDragStart(e, row),
    onDragOver: (e: React.DragEvent) => rowDragOver(e, row),
    onDragLeave: () => setDropTarget((d) => (d === row.path ? null : d)),
    onDrop: (e: React.DragEvent) => row.isDir && dropOn(e, row.path),
    onClick: (e: React.MouseEvent) => onRowClick(e, row, index),
    onDoubleClick: (e: React.MouseEvent) => {
      if (!ancestor || !row.isDir) openEntry(paneIndex, row, e.metaKey);
    },
    onContextMenu: ancestor ? undefined : (e: React.MouseEvent) => onRowContext(e, row),
  });

  const finishRename = async (row: Entry, name: string | null) => {
    setRenaming(null);
    if (name && name !== row.name) {
      const p = await rename(row.path, name);
      if (p) select([p], p);
    }
  };

  return { selection, selected, renaming, finishRename, dropTarget, marquee, backgroundProps, entryProps };
}

export function useSwipeNavigation(paneIndex: number) {
  const swipe = useRef(createSwipeTracker());
  return (e: React.WheelEvent<HTMLDivElement>) => {
    // 横スクロールできる一覧では、スワイプ方向の端に着いているときだけ戻る/進むにする（ブラウザと同じ）
    const el = e.currentTarget;
    const canScroll = e.deltaX < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    const store = useStore.getState();
    if (canScroll || store.settingsOpen) return;
    const action = swipe.current.feed(e.deltaX, e.deltaY, e.timeStamp);
    if (action) store[action](paneIndex);
  };
}
