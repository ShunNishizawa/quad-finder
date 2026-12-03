import { useRef, useState } from 'react';
import type React from 'react';
import { useStore, activeTab } from '../lib/store';
import { displayName, isRealPath, parseTagPath } from '../lib/path';
import { DND_FILES, DND_TAB, has, read, isCopy } from '../lib/dnd';
import { transfer } from '../lib/actions';
import { TAG_COLORS } from '../lib/types';
import { FileList } from './FileList';
import { ColumnView } from './ColumnView';
import { Icon } from './Icons';

export function PaneView({ index }: { index: number }) {
  const pane = useStore((s) => s.panes[index]);
  const active = useStore((s) => s.activePane === index);
  const focusPane = useStore((s) => s.focusPane);
  const tab = activeTab(pane);
  const view = tab.view === 'column' && !isRealPath(tab.path) ? 'list' : tab.view;
  const Contents = view === 'column' ? ColumnView : FileList;

  return (
    <section data-pane-index={index} className={`pane ${active ? 'active' : ''}`} onMouseDownCapture={() => focusPane(index)}>
      <TabBar index={index} />
      {tab.path ? <Contents key={`${tab.id}:${view}`} paneIndex={index} tab={tab} active={active} /> : <div className="filelist" />}
    </section>
  );
}

function TabBar({ index }: { index: number }) {
  const pane = useStore((s) => s.panes[index]);
  const { selectTab, closeTab, newTab, moveTab } = useStore.getState();
  const [fileDrop, setFileDrop] = useState<string | null>(null);
  const [tabDrop, setTabDrop] = useState<number | null>(null);
  const springTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const onTabDragOver = (e: React.DragEvent, tabId: string, i: number, path: string) => {
    if (has(e, DND_TAB)) {
      e.preventDefault();
      e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      setTabDrop(e.clientX < r.left + r.width / 2 ? i : i + 1);
    } else if (has(e, DND_FILES) && isRealPath(path)) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = isCopy(e) ? 'copy' : 'move';
      if (fileDrop !== tabId) {
        setFileDrop(tabId);
        // ファイルを乗せたまま待つとそのタブに切り替わる（スプリングロード）
        clearTimeout(springTimer.current);
        springTimer.current = setTimeout(() => selectTab(index, tabId), 700);
      }
    }
  };

  const clearDrop = () => {
    setFileDrop(null);
    setTabDrop(null);
    clearTimeout(springTimer.current);
  };

  const onTabDrop = (e: React.DragEvent, path: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (has(e, DND_TAB)) {
      const from = read<{ pane: number; tabId: string } | null>(e, DND_TAB, null);
      if (from) moveTab(from.pane, from.tabId, index, tabDrop ?? pane.tabs.length);
    } else if (has(e, DND_FILES)) {
      void transfer(read<string[]>(e, DND_FILES, []), path, isCopy(e));
    }
    clearDrop();
  };

  return (
    <div
      className="tabbar"
      onDoubleClick={(e) => e.target === e.currentTarget && newTab(index)}
      onDragOver={(e) => {
        if (has(e, DND_TAB)) {
          e.preventDefault();
          if (e.target === e.currentTarget) setTabDrop(pane.tabs.length);
        }
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && clearDrop()}
      onDrop={(e) => onTabDrop(e, '')}
    >
      {pane.tabs.map((t, i) => {
        const tag = parseTagPath(t.path);
        return (
          <div
            key={t.id}
            className={[
              'tab',
              t.id === pane.activeTabId ? 'active' : '',
              fileDrop === t.id ? 'drop' : '',
              tabDrop === i ? 'insert-before' : '',
              tabDrop === i + 1 && i === pane.tabs.length - 1 ? 'insert-after' : '',
            ].join(' ')}
            title={t.path}
            draggable
            data-drop-dir={isRealPath(t.path) ? t.path : undefined}
            onDragStart={(e) => {
              e.dataTransfer.setData(DND_TAB, JSON.stringify({ pane: index, tabId: t.id }));
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => onTabDragOver(e, t.id, i, t.path)}
            onDrop={(e) => onTabDrop(e, t.path)}
            onClick={() => selectTab(index, t.id)}
            onAuxClick={(e) => e.button === 1 && closeTab(index, t.id)}
          >
            {pane.tabs.length > 1 && (
              <button
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(index, t.id);
                }}
              >
                <Icon name="close" size={10} />
              </button>
            )}
            {tag && <i className="tag-dot" style={{ background: TAG_COLORS[tag.color] }} />}
            <span className="tab-title">{displayName(t.path)}</span>
          </div>
        );
      })}
      <button className="tab-add" title="新規タブ (⌘T)" onClick={() => newTab(index)}>
        <Icon name="plus" size={12} />
      </button>
    </div>
  );
}
