import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore, type Tab } from '../lib/store';
import { columnArrowTarget, columnPaths, type ColumnNavigation } from '../lib/columnView';
import type { Entry } from '../lib/types';
import { useSwipeNavigation } from '../lib/useFileListActions';
import { FileList, type FileListStatus } from './FileList';
import { PathBar } from './PathBar';

interface Props {
  paneIndex: number;
  tab: Tab;
  active: boolean;
}

export function ColumnView({ paneIndex, tab, active }: Props) {
  const home = useStore((s) => s.homeDir);
  const paths = useMemo(() => columnPaths(tab.path, home), [tab.path, home]);
  const currentPath = paths[paths.length - 1];
  const scrollRef = useRef<HTMLDivElement>(null);
  const onWheel = useSwipeNavigation(paneIndex);
  const [focus, setFocus] = useState<ColumnNavigation | null>(null);
  const [status, setStatus] = useState<FileListStatus | null>(null);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (scroll) scroll.scrollLeft = scroll.scrollWidth;
  }, [paths]);

  const clearFocus = useCallback(() => setFocus(null), []);
  useLayoutEffect(() => {
    if (focus && focus.path !== currentPath) clearFocus();
  }, [clearFocus, currentPath, focus]);

  const navigate = useCallback((path: string, selection: ColumnNavigation['selection'] | null) => {
    if (path === currentPath && !selection) return;
    const s = useStore.getState();
    // 矢印キーや途中の列で指定した項目を、元のフォルダの絞り込みで隠さない。
    if (selection && s.filters[tab.id]) s.setFilter(tab.id, '');
    s.navigate(paneIndex, path);
    const selectedPath = selection && selection !== 'first' ? selection.path : null;
    s.setSelection(tab.id, selectedPath ? [selectedPath] : [], selectedPath);
    setFocus(selection ? { path, selection } : null);
  }, [currentPath, paneIndex, tab.id]);

  const activate = useCallback((row: Entry, parent: string) => {
    if (row.isDir) navigate(row.path, null);
    else navigate(parent, { path: row.path });
  }, [navigate]);

  const onArrow = useCallback((direction: 'left' | 'right', selected?: Entry) => {
    const target = columnArrowTarget(paths, direction, selected);
    if (target) navigate(target.path, target.selection);
  }, [navigate, paths]);

  const columns = useMemo(() => paths.map((path, i) => ({
    path, childPath: paths[i + 1], activate, onArrow,
  })), [activate, onArrow, paths]);

  const currentStatus = status?.path === currentPath ? status : null;
  return (
    <div className="filelist">
      <div className="miller-scroll" ref={scrollRef} onWheel={onWheel}>
        {columns.map((column) => (
          <FileList
            key={column.path}
            paneIndex={paneIndex}
            tab={tab}
            active={active}
            column={column}
            focusSelection={!column.childPath && focus?.path === column.path ? focus.selection : undefined}
            onFocusHandled={clearFocus}
            onStatusChange={setStatus}
          />
        ))}
      </div>
      <PathBar paneIndex={paneIndex} path={tab.path} count={currentStatus?.count ?? 0} selectedCount={currentStatus?.selectedCount ?? 0} git={currentStatus?.git ?? null} />
    </div>
  );
}
