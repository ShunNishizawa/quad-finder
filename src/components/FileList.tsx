import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useStore, activeTab, LAYOUT_COUNT, paneLabel, type Tab, type SortKey, type SortSpec, type Selection } from '../lib/store';
import { useDirectory } from '../lib/useDirectory';
import type { Entry } from '../lib/types';
import { TAG_COLORS } from '../lib/types';
import { formatDate, formatSize, kindOf } from '../lib/format';
import { dirname, displayName, isRealPath, parseSearchPath, searchPath } from '../lib/path';
import { DND_DIRS, DND_FILES, has, read, isCopy, isTypingTarget } from '../lib/dnd';
import {
  transfer, trash, openEntry, rename, quickLook, quickLookSelection, reveal, toggleTag, copyToClipboard, copyPaths, copyRelativePaths, paste, readPasteSource, newFolder, FINDER_TAGS,
} from '../lib/actions';
import { popupMenu, type MenuSpec } from '../lib/contextMenu';
import { FileIcon } from './Icons';
import { PathBar } from './PathBar';

import { createSwipeTracker } from '../lib/navInput';
import { rowsInBand, marqueeSelect, type MarqueeMode } from '../lib/marquee';
import { fitNameWidth, gridTemplate } from '../lib/columns';
import { shouldCommitOnBlur } from '../lib/renameInput';

const ROW_H = 24;
const NAME_ICON_SIZE = 16;
const EMPTY_SEL: Selection = { paths: [], anchor: null };
const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: '名前' },
  { key: 'modified', label: '変更日' },
  { key: 'size', label: 'サイズ' },
  { key: 'kind', label: '種類' },
];

function entryDisplayName(row: Entry): string {
  return row.isDir ? displayName(row.path) : row.name;
}

function sortEntries(list: Entry[], sort: SortSpec): Entry[] {
  const dir = sort.asc ? 1 : -1;
  return [...list].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // フォルダを先頭に
    let c = 0;
    if (sort.key === 'name') c = collator.compare(a.name, b.name);
    else if (sort.key === 'modified') c = (a.modified ?? 0) - (b.modified ?? 0);
    else if (sort.key === 'size') c = a.size - b.size;
    else c = collator.compare(kindOf(a), kindOf(b));
    if (c === 0) c = collator.compare(a.name, b.name);
    return c * dir;
  });
}

interface Props {
  paneIndex: number;
  tab: Tab;
  active: boolean;
}

export function FileList({ paneIndex, tab, active }: Props) {
  const showHidden = useStore((s) => s.showHidden);
  const filter = useStore((s) => s.filters[tab.id] ?? '');
  const selection = useStore((s) => s.selections[tab.id]) ?? EMPTY_SEL;
  const renameRequest = useStore((s) => s.renameRequest);
  const columnWidths = useStore((s) => s.columnWidths);
  const { entries, loading, error } = useDirectory(tab.path, showHidden);
  const isTagView = !isRealPath(tab.path);
  const search = parseSearchPath(tab.path);
  const searchFolder = tab.history.slice(0, tab.index).reverse().find(isRealPath);

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filtered = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
    return sortEntries(filtered, tab.sort);
  }, [entries, filter, tab.sort]);

  const selected = useMemo(() => new Set(selection.paths), [selection.paths]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const headerViewportRef = useRef<HTMLDivElement>(null);
  const columnDrag = useRef<{ key: SortKey; pointerId: number; startX: number; startWidth: number; lastX: number } | null>(null);
  const swipe = useRef(createSwipeTracker());
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const suppressClick = useRef(false);
  const stopMarquee = useRef<(() => void) | null>(null);
  useEffect(() => () => stopMarquee.current?.(), [tab.path]);

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 16,
  });

  const store = useStore.getState;
  const select = (paths: string[], anchor?: string | null) => store().setSelection(tab.id, paths, anchor);
  const indexOf = (path: string | null | undefined) => (path ? rows.findIndex((r) => r.path === path) : -1);
  const entryOf = (path: string) => rows.find((r) => r.path === path);

  // 見出しを縦スクロール領域の外に置き、行の座標の原点をそのままにする。
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const header = headerRef.current;
    const viewport = headerViewportRef.current;
    if (!scroll || !header || !viewport) return;

    const syncScroll = () => {
      header.style.transform = `translateX(${-scroll.scrollLeft}px)`;
    };
    const syncSize = () => {
      viewport.style.width = `${scroll.clientWidth}px`;
      syncScroll();
    };
    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(scroll);
    scroll.addEventListener('scroll', syncScroll, { passive: true });
    return () => {
      observer.disconnect();
      scroll.removeEventListener('scroll', syncScroll);
    };
  }, []);

  // アクティブペインの選択をプレビューに反映
  useEffect(() => {
    if (!active) return;
    const last = selection.paths[selection.paths.length - 1];
    store().setPreview(last ? (rows.find((r) => r.path === last) ?? null) : null);
  }, [active, selection.paths, rows, store]);

  // 新規フォルダ作成後などの名前変更リクエスト
  useEffect(() => {
    if (!renameRequest) return;
    const i = rows.findIndex((r) => r.path === renameRequest);
    if (i >= 0) {
      store().requestRename(null);
      select([renameRequest], renameRequest);
      setRenaming(renameRequest);
      virt.scrollToIndex(i, { align: 'auto' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renameRequest, rows]);

  // ---------- マウス ----------

  const startColumnResize = (e: React.PointerEvent<HTMLSpanElement>, key: SortKey) => {
    if (e.button !== 0 || columnDrag.current) return;
    const cell = e.currentTarget.parentElement;
    if (!cell) return;
    columnDrag.current = {
      key,
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: cell.getBoundingClientRect().width,
      lastX: e.clientX,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const resizeColumn = (e: React.PointerEvent<HTMLSpanElement>) => {
    const drag = columnDrag.current;
    if (!drag || e.pointerId !== drag.pointerId || e.clientX === drag.lastX) return;
    drag.lastX = e.clientX;
    store().setColumnWidth(drag.key, drag.startWidth + e.clientX - drag.startX);
  };

  const autofitNameColumn = () => {
    const cell = scrollRef.current?.querySelector('.row .col-name');
    if (!cell) return;
    const context = document.createElement('canvas').getContext('2d');
    if (!context) return;
    const style = getComputedStyle(cell);
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const iconAndGap = NAME_ICON_SIZE + 6;
    const tagGap = parseFloat(style.columnGap) + 2;
    const widths = rows.map((row) => {
      const tagCount = row.tags.filter((tag) => tag.color).length;
      // タグのドットは 8px 幅で、左に 3px ずつ重なる。
      const tagsWidth = row.tags.length ? tagGap + tagCount * (8 - 3) : 0;
      return { textWidth: context.measureText(entryDisplayName(row)).width, extraWidth: padding + iconAndGap + tagsWidth };
    });
    store().setColumnWidth('name', fitNameWidth(widths));
  };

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
      const band = rowsInBand(start.y, y, ROW_H, rows.length);
      const hits = band ? rows.slice(band[0], band[1] + 1).map(row => row.path) : [];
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

  const onRowContext = (e: React.MouseEvent, row: Entry) => {
    e.preventDefault();
    e.stopPropagation();
    let paths = selection.paths;
    if (!selected.has(row.path)) {
      paths = [row.path];
      select(paths, row.path);
    }
    const n = paths.length;
    const others = otherPanes(row.path);
    void popupMenu([
      { label: '開く', action: () => openEntry(paneIndex, row) },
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
      { label: '隠しファイルを表示', checked: s.showHidden, action: () => s.toggleHidden() },
    ]);
  };

  // ---------- キーボード ----------

  const typeAhead = useRef({ text: '', at: 0 });

  useEffect(() => {
    if (!active) return;
    const scrollTo = (i: number) => virt.scrollToIndex(i, { align: 'auto' });

    const onKey = (e: KeyboardEvent) => {
      const s = store();
      if (isTypingTarget(e.target) || renaming || s.settingsOpen || s.workspaceDialog) return;
      const last = selection.paths[selection.paths.length - 1];
      const lastIdx = indexOf(last);
      const meta = e.metaKey;

      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !meta) {
        e.preventDefault();
        if (!rows.length) return;
        const next = e.key === 'ArrowDown'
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
        if (selection.paths.length === 1) setRenaming(selection.paths[0]);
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
  }, [active, rows, selection, renaming, tab.id, tab.path, paneIndex]);

  // ---------- 描画 ----------

  const listStyle = {
    '--cols': gridTemplate(columnWidths),
    '--columns-width': `${COLUMNS.reduce((sum, { key }) => sum + columnWidths[key], 0)}px`,
  } as React.CSSProperties;

  return (
    <div className="filelist" style={listStyle}>
      {search && <div className="search-scope">
        <span>検索:</span><div className="segmented" role="group" aria-label="検索範囲">
          <button className={search.scope === null ? 'on' : ''} onClick={() => store().replacePath(paneIndex, searchPath(search.query, null))}>このMac</button>
          {searchFolder && <button className={search.scope === searchFolder ? 'on' : ''} onClick={() => store().replacePath(paneIndex, searchPath(search.query, searchFolder))}>“{displayName(searchFolder)}”</button>}
        </div>
      </div>}
      <div ref={headerViewportRef} className="list-header-viewport">
        <div ref={headerRef} className="list-header">
          {COLUMNS.map((c) => (
            <div
              key={c.key}
              className={`cell col-${c.key} ${tab.sort.key === c.key ? 'sorted' : ''}`}
              onClick={() => store().setSort(paneIndex, c.key)}
            >
              {c.label}
              {tab.sort.key === c.key && <span className="sort-arrow">{tab.sort.asc ? '▲' : '▼'}</span>}
              <span
                className="column-resizer"
                onPointerDown={(e) => startColumnResize(e, c.key)}
                onPointerMove={resizeColumn}
                onLostPointerCapture={(e) => {
                  if (columnDrag.current?.pointerId === e.pointerId) columnDrag.current = null;
                }}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (c.key === 'name') autofitNameColumn();
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <div
        ref={scrollRef}
        className={`list-scroll ${dropTarget === '__bg__' ? 'drop-bg' : ''}`}
        data-drop-dir={isTagView ? undefined : tab.path}
        onMouseDown={startMarquee}
        onClickCapture={(e) => { if (suppressClick.current) { suppressClick.current = false; e.stopPropagation(); } }}
        onWheel={(e) => {
          // 横スクロールできる一覧では、スワイプ方向の端に着いているときだけ戻る/進むにする（ブラウザと同じ）
          const el = e.currentTarget;
          const canScroll = e.deltaX < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
          if (canScroll || store().settingsOpen) return;
          const action = swipe.current.feed(e.deltaX, e.deltaY, e.timeStamp);
          if (action) store()[action](paneIndex);
        }}
        onClick={() => select([], null)}
        onContextMenu={onBgContext}
        onDragOver={bgDragOver}
        onDragLeave={bgDragLeave}
        onDrop={(e) => !isTagView && dropOn(e, tab.path)}
      >
        {error && (
          <div className="list-message">
            このフォルダを開けません
            <small>{error}</small>
            <small>保護されたフォルダは「システム設定 → プライバシーとセキュリティ → フルディスクアクセス」で許可が必要です</small>
          </div>
        )}
        {!error && loading && search && rows.length === 0 && <div className="list-message">検索中…</div>}
        {!error && !loading && rows.length === 0 && (
          <div className="list-message">{search || filter ? '一致する項目はありません' : 'このフォルダは空です'}</div>
        )}
        <div className="list-rows" style={{ height: virt.getTotalSize() }}>
          {marquee && <div className="marquee" style={marquee} />}
          {virt.getVirtualItems().map((v) => {
            const row = rows[v.index];
            const isSel = selected.has(row.path);
            return (
              <div
                key={row.path}
                className={[
                  'row',
                  v.index % 2 ? 'odd' : '',
                  isSel ? 'selected' : '',
                  row.isHidden ? 'hidden-item' : '',
                  dropTarget === row.path ? 'drop' : '',
                ].join(' ')}
                style={{ transform: `translateY(${v.start}px)`, height: ROW_H }}
                title={isTagView ? row.path : undefined}
                data-drop-dir={row.isDir ? row.path : undefined}
                draggable={renaming !== row.path && isSel}
                onDragStart={(e) => onDragStart(e, row)}
                onDragOver={(e) => rowDragOver(e, row)}
                onDragLeave={() => setDropTarget((d) => (d === row.path ? null : d))}
                onDrop={(e) => row.isDir && dropOn(e, row.path)}
                onClick={(e) => onRowClick(e, row, v.index)}
                onDoubleClick={(e) => openEntry(paneIndex, row, e.metaKey)}
                onContextMenu={(e) => onRowContext(e, row)}
              >
                <div className="cell col-name" title={row.name}>
                  <span className="name-hit" draggable={renaming !== row.path}>
                    <FileIcon entry={row} size={NAME_ICON_SIZE} />
                    {renaming === row.path ? (
                      <RenameInput
                        entry={row}
                        onDone={async (name) => {
                          setRenaming(null);
                          if (name && name !== row.name) {
                            const p = await rename(row.path, name);
                            if (p) select([p], p);
                          }
                        }}
                      />
                    ) : (
                      <span className="name">{entryDisplayName(row)}</span>
                    )}
                  </span>
                  {row.tags.length > 0 && (
                    <span className="tag-dots">
                      {row.tags.filter((t) => t.color).map((t) => (
                        <i key={t.name} style={{ background: TAG_COLORS[t.color] }} />
                      ))}
                    </span>
                  )}
                </div>
                <div className="cell col-modified">{formatDate(row.modified)}</div>
                <div className="cell col-size">{formatSize(row)}</div>
                <div className="cell col-kind">{kindOf(row)}</div>
              </div>
            );
          })}
        </div>
      </div>

      <PathBar paneIndex={paneIndex} path={tab.path} count={rows.length} selectedCount={selection.paths.length} />
    </div>
  );
}

function RenameInput({ entry, onDone }: { entry: Entry; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const mountedAt = useRef(0);
  const requestFocus = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    mountedAt.current = performance.now();
    let frame = 0;
    let focusedOnce = false;
    const queueFocus = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (done.current || !document.hasFocus()) return;
        el.focus({ preventScroll: focusedOnce });
        if (focusedOnce || document.activeElement !== el) return;
        // 初回は拡張子を除いた部分を選択し、再フォーカス時は入力位置を保つ。
        const dot = entry.isDir ? -1 : entry.name.lastIndexOf('.');
        el.setSelectionRange(0, dot > 0 ? dot : entry.name.length);
        focusedOnce = true;
      });
    };
    requestFocus.current = queueFocus;
    window.addEventListener('focus', queueFocus);
    queueFocus();
    // メニュー終了が初回の描画より遅れ、まだ入力にフォーカスできていない場合に備える。
    const retry = window.setTimeout(() => {
      if (!focusedOnce) queueFocus();
    }, 100);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(retry);
      window.removeEventListener('focus', queueFocus);
      requestFocus.current = null;
    };
  }, [entry.isDir, entry.name]);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      className="rename-input"
      defaultValue={entry.name}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) finish(e.currentTarget.value.trim());
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={(e) => {
        const windowFocused = document.hasFocus();
        if (shouldCommitOnBlur({ windowFocused, msSinceMount: performance.now() - mountedAt.current })) {
          finish(e.currentTarget.value.trim());
        } else {
          requestFocus.current?.();
        }
      }}
    />
  );
}

