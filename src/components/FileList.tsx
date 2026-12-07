import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useStore, type Tab, type SortKey, type SortSpec } from '../lib/store';
import { useDirectory } from '../lib/useDirectory';
import { useGitStatus } from '../lib/useGitStatus';
import { gitDecoration, type GitBranch } from '../lib/git';
import type { Entry } from '../lib/types';
import { TAG_COLORS } from '../lib/types';
import { formatDate, formatSize, kindOf } from '../lib/format';
import { displayName, isRealPath, parseSearchPath, searchPath } from '../lib/path';
import { FileIcon } from './Icons';
import { PathBar } from './PathBar';

import { useFileListActions, useSwipeNavigation, type ColumnActions } from '../lib/useFileListActions';
import { cellsInRect, rowsInBand } from '../lib/marquee';
import { ICON_CELL_SIZE } from '../lib/iconGrid';
import type { ColumnNavigation } from '../lib/columnView';
import { fitNameWidth, gridTemplate } from '../lib/columns';
import { shouldCommitOnBlur } from '../lib/renameInput';
import { IconGrid, useIconColumns } from './IconGrid';

const ROW_H = 24;
const NAME_ICON_SIZE = 16;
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

export interface FileListStatus {
  path: string;
  count: number;
  selectedCount: number;
  git: GitBranch | null;
}

interface Props {
  paneIndex: number;
  tab: Tab;
  active: boolean;
  column?: ColumnActions;
  focusSelection?: ColumnNavigation['selection'];
  onFocusHandled?: () => void;
  onStatusChange?: (status: FileListStatus) => void;
}

export function FileList({ paneIndex, tab, active, column, focusSelection, onFocusHandled, onStatusChange }: Props) {
  const iconView = !column && tab.view === 'icon';
  const listView = !column && !iconView;
  const inColumn = !!column;
  const childPath = column?.childPath;
  const path = column?.path ?? tab.path;
  const showHidden = useStore((s) => s.showHidden);
  const externalSelection = useStore((s) => {
    const selection = s.selections[tab.id];
    return !childPath && selection?.externalDir === path ? selection : undefined;
  });
  const filter = useStore((s) => childPath ? '' : s.filters[tab.id] ?? '');
  const columnWidths = useStore((s) => s.columnWidths);
  const { path: loadedPath, entries, loading, error } = useDirectory(path, inColumn || showHidden || !!externalSelection);
  const gitStatus = useGitStatus(path);
  const search = parseSearchPath(path);
  const searchFolder = tab.history.slice(0, tab.index).reverse().find(isRealPath);

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    // 隠し項目は、カラムの経路や外部から明示的に開いた選択に含まれる場合だけ表示する。
    const visible = !showHidden && (inColumn || externalSelection)
      ? entries.filter((e) => !e.isHidden || e.path === childPath || externalSelection?.paths.includes(e.path))
      : entries;
    const filtered = q ? visible.filter((e) => e.name.toLowerCase().includes(q)) : visible;
    return sortEntries(filtered, tab.sort);
  }, [entries, filter, tab.sort, inColumn, showHidden, childPath, externalSelection]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const columns = useIconColumns(scrollRef, iconView);
  const headerRef = useRef<HTMLDivElement>(null);
  const headerViewportRef = useRef<HTMLDivElement>(null);
  const columnDrag = useRef<{ key: SortKey; pointerId: number; startX: number; startWidth: number; lastX: number } | null>(null);

  const virt = useVirtualizer({
    count: iconView ? Math.ceil(rows.length / columns) : rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => iconView ? ICON_CELL_SIZE : ROW_H,
    overscan: iconView ? 4 : 16,
  });
  const scrollTo = useCallback((i: number) => {
    virt.scrollToIndex(iconView ? Math.floor(i / columns) : i, { align: 'auto' });
  }, [virt, iconView, columns]);

  const store = useStore.getState;
  const onWheel = useSwipeNavigation(paneIndex);
  const { selection, selected, renaming, finishRename, dropTarget, marquee, backgroundProps, entryProps } = useFileListActions({
    paneIndex, tab, active, rows, scrollRef, column, iconColumns: iconView ? columns : undefined,
    scrollTo,
    marqueeHits: (start, end) => {
      if (iconView) return cellsInRect(start, end, ICON_CELL_SIZE, ICON_CELL_SIZE, columns, rows.length).map((i) => rows[i].path);
      const band = rowsInBand(start.y, end.y, ROW_H, rows.length);
      return band ? rows.slice(band[0], band[1] + 1).map((row) => row.path) : [];
    },
  });

  useLayoutEffect(() => {
    if (childPath || !focusSelection || loading) return;
    const i = focusSelection === 'first' ? 0 : rows.findIndex((row) => row.path === focusSelection.path);
    if (rows[i]) {
      if (focusSelection === 'first' && !store().selections[tab.id]?.paths.length) {
        store().setSelection(tab.id, [rows[i].path], rows[i].path);
      }
      scrollTo(i);
    }
    onFocusHandled?.();
  }, [childPath, focusSelection, loading, rows, store, tab.id, scrollTo, onFocusHandled]);

  const scrolledSelection = useRef<typeof externalSelection>(undefined);
  useLayoutEffect(() => {
    if (loading || loadedPath !== path || !externalSelection || scrolledSelection.current === externalSelection) return;
    const index = rows.findIndex((row) => row.path === externalSelection.anchor);
    if (index >= 0) {
      scrolledSelection.current = externalSelection;
      scrollTo(index);
    }
  }, [loading, loadedPath, path, externalSelection, rows, scrollTo]);

  const childIndex = childPath ? rows.findIndex((row) => row.path === childPath) : -1;
  useLayoutEffect(() => {
    if (childIndex >= 0) virt.scrollToIndex(childIndex, { align: 'auto' });
  }, [childIndex, childPath, virt]);

  const selectedCount = selection.paths.length;
  useLayoutEffect(() => {
    if (!childPath) onStatusChange?.({ path, count: rows.length, selectedCount, git: gitStatus });
  }, [onStatusChange, childPath, path, rows.length, selectedCount, gitStatus]);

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
  }, [listView]);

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

  const decorationFor = (row: Entry): Decoration => {
    const entries = gitStatus?.entries;
    return entries && Object.hasOwn(entries, row.name) ? gitDecoration(entries[row.name], row.isDir) : null;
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
    const gap = parseFloat(style.columnGap);
    const tagGap = gap + 2;
    const markerWidth = parseFloat(style.getPropertyValue('--git-marker-width'));
    const widths = rows.map((row) => {
      const tagCount = row.tags.filter((tag) => tag.color).length;
      // タグのドットは 8px 幅で、左に 3px ずつ重なる。
      const tagsWidth = row.tags.length ? tagGap + tagCount * (8 - 3) : 0;
      const gitWidth = decorationFor(row)?.marker ? markerWidth + gap : 0;
      return { textWidth: context.measureText(entryDisplayName(row)).width, extraWidth: padding + iconAndGap + tagsWidth + gitWidth };
    });
    store().setColumnWidth('name', fitNameWidth(widths));
  };

  // ---------- 描画 ----------

  const listStyle = listView ? {
    '--cols': gridTemplate(columnWidths),
    '--columns-width': `${COLUMNS.reduce((sum, { key }) => sum + columnWidths[key], 0)}px`,
  } as React.CSSProperties : undefined;

  const classesFor = (row: Entry, decoration: Decoration) => [
    (childPath ? childPath === row.path : selected.has(row.path)) ? 'selected' : '',
    childPath === row.path ? 'column-path' : '',
    row.isHidden ? 'hidden-item' : '',
    dropTarget === row.path ? 'drop' : '',
    decoration?.className ?? '',
  ].join(' ');

  const renderName = (row: Entry) => !childPath && renaming === row.path ? (
    <RenameInput entry={row} onDone={(name) => void finishRename(row, name)} />
  ) : (
    <span className={iconView ? 'icon-label' : 'name'}>{entryDisplayName(row)}</span>
  );

  return (
    <div className={inColumn ? 'filelist miller-column' : 'filelist'} style={listStyle}>
      {search && <div className="search-scope">
        <span>検索:</span><div className="segmented" role="group" aria-label="検索範囲">
          <button className={search.scope === null ? 'on' : ''} onClick={() => store().replacePath(paneIndex, searchPath(search.query, null))}>このMac</button>
          {searchFolder && <button className={search.scope === searchFolder ? 'on' : ''} onClick={() => store().replacePath(paneIndex, searchPath(search.query, searchFolder))}>“{displayName(searchFolder)}”</button>}
        </div>
      </div>}
      {listView && <div ref={headerViewportRef} className="list-header-viewport">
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
      </div>}

      <div
        ref={scrollRef}
        className={`list-scroll ${dropTarget === '__bg__' ? 'drop-bg' : ''}`}
        {...backgroundProps}
        onWheel={inColumn ? undefined : onWheel}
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
        <div className={listView ? 'list-rows' : 'file-items'} style={{ height: virt.getTotalSize() }}>
          {marquee && <div className="marquee" style={marquee} />}
          {iconView ? <IconGrid columns={columns} count={rows.length} virtualRows={virt.getVirtualItems()} renderCell={(index) => {
            const row = rows[index];
            const decoration = decorationFor(row);
            return (
              <div key={row.path} className={`icon-cell ${classesFor(row, decoration)}`} {...entryProps(row, index)}>
                <div className="icon-hit" draggable={renaming !== row.path} title={entryTitle(row, decoration)}>
                  <FileIcon entry={row} size={64} />
                  {renderName(row)}
                  <GitMarker decoration={decoration} />
                </div>
              </div>
            );
          }} /> : virt.getVirtualItems().map((v) => {
            const row = rows[v.index];
            const decoration = decorationFor(row);
            return (
              <div
                key={row.path}
                className={`row ${inColumn ? 'miller-row' : v.index % 2 ? 'odd' : ''} ${classesFor(row, decoration)}`}
                style={{ transform: `translateY(${v.start}px)`, height: ROW_H }}
                {...entryProps(row, v.index)}
              >
                <div className="cell col-name" title={entryTitle(row, decoration)}>
                  <span className="name-hit" draggable={!childPath && renaming !== row.path}>
                    <FileIcon entry={row} size={NAME_ICON_SIZE} />
                    {renderName(row)}
                  </span>
                  {row.tags.length > 0 && (
                    <span className="tag-dots">
                      {row.tags.filter((t) => t.color).map((t) => (
                        <i key={t.name} style={{ background: TAG_COLORS[t.color] }} />
                      ))}
                    </span>
                  )}
                  <GitMarker decoration={decoration} />
                  {inColumn && row.isDir && <span className="column-chevron" aria-hidden="true">›</span>}
                </div>
                {listView && <>
                  <div className="cell col-modified">{formatDate(row.modified)}</div>
                  <div className="cell col-size">{formatSize(row)}</div>
                  <div className="cell col-kind">{kindOf(row)}</div>
                </>}
              </div>
            );
          })}
        </div>
      </div>

      {!inColumn && <PathBar paneIndex={paneIndex} path={tab.path} count={rows.length} selectedCount={selectedCount} git={gitStatus} />}
    </div>
  );
}

type Decoration = ReturnType<typeof gitDecoration> | null;

function entryTitle(row: Entry, decoration: Decoration) {
  return decoration ? `${row.name}\n${decoration.label}` : row.name;
}

function GitMarker({ decoration }: { decoration: Decoration }) {
  if (!decoration?.marker) return null;
  const dot = decoration.marker === 'dot';
  return (
    <span className={`git-marker${dot ? ' git-marker-dot' : ''}`} role="img" aria-label={decoration.label}>
      {!dot && decoration.marker}
    </span>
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

