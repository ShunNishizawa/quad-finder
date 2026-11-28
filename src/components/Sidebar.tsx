import { useState, type ReactNode } from 'react';
import type React from 'react';
import { useStore, activeTab } from '../lib/store';
import type { Loc, SidebarData } from '../lib/types';
import { FINDER_TAGS, TAG_COLORS } from '../lib/types';
import { basename, isRealPath, tagPath } from '../lib/path';
import { DND_DIRS, DND_FILES, has, read, isCopy } from '../lib/dnd';
import { transfer } from '../lib/actions';
import { popupMenu } from '../lib/contextMenu';
import { Icon } from './Icons';

/** Finderと同じ構成のサイドバー */
export function Sidebar({ data }: { data: SidebarData | null }) {
  const favorites = useStore((s) => s.favorites) ?? [];
  const activePath = useStore((s) => activeTab(s.panes[s.activePane]).path);
  const [favDrop, setFavDrop] = useState(false);

  return (
    <nav className="sidebar">
      <div className="sidebar-titlebar" data-tauri-drag-region />
      <div className="sidebar-scroll">
        <Section
          id="fav"
          title="よく使う項目"
          highlight={favDrop}
          onDragOver={(e) => {
            if (!has(e, DND_DIRS)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'link';
            setFavDrop(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setFavDrop(false)}
          onDrop={(e) => {
            e.preventDefault();
            setFavDrop(false);
            const s = useStore.getState();
            read<string[]>(e, DND_DIRS, []).forEach((p) => s.addFavorite({ name: basename(p), path: p, icon: 'folder' }));
          }}
        >
          {favorites.map((f) => (
            <Item key={f.path} loc={f} active={activePath === f.path} removable />
          ))}
        </Section>

        {data?.icloud && (
          <Section id="icloud" title="iCloud">
            <Item loc={{ name: 'iCloud Drive', path: data.icloud, icon: 'icloud' }} active={activePath === data.icloud} />
          </Section>
        )}

        {data && data.volumes.length > 0 && (
          <Section id="loc" title="場所">
            {data.volumes.map((v) => (
              <Item key={v.path} loc={v} active={activePath === v.path} />
            ))}
          </Section>
        )}

        <Section id="tags" title="タグ">
          {FINDER_TAGS.map((t) => {
            const p = tagPath(t.color, t.name);
            return <Item key={p} loc={{ name: t.name, path: p, icon: 'tag' }} color={TAG_COLORS[t.color]} active={activePath === p} />;
          })}
        </Section>
      </div>
    </nav>
  );
}

function Section(props: {
  id: string;
  title: string;
  children: ReactNode;
  highlight?: boolean;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
}) {
  const collapsed = useStore((s) => !!s.collapsed[props.id]);
  const toggle = useStore((s) => s.toggleSection);
  return (
    <div
      className={`sb-section ${props.highlight ? 'drop' : ''}`}
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
    >
      <div className="sb-header" onClick={() => toggle(props.id)}>
        <span>{props.title}</span>
        <span className="sb-toggle">{collapsed ? '表示' : '隠す'}</span>
      </div>
      {!collapsed && props.children}
    </div>
  );
}

function Item({ loc, active, removable, color }: { loc: Loc; active: boolean; removable?: boolean; color?: string }) {
  const [drop, setDrop] = useState(false);
  const real = isRealPath(loc.path);

  const go = (e: React.MouseEvent) => {
    const s = useStore.getState();
    if (e.metaKey) s.newTab(s.activePane, loc.path);
    else s.navigate(s.activePane, loc.path);
  };

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    const s = useStore.getState();
    void popupMenu([
      { label: '新規タブで開く', action: () => s.newTab(s.activePane, loc.path) },
      ...(removable ? (['-', { label: 'サイドバーから削除', action: () => s.removeFavorite(loc.path) }] as const) : []),
    ]);
  };

  return (
    <div
      className={`sb-item ${active ? 'active' : ''} ${drop ? 'drop' : ''}`}
      title={real ? loc.path : undefined}
      data-drop-dir={real ? loc.path : undefined}
      onClick={go}
      onContextMenu={onContext}
      onDragOver={(e) => {
        if (!real || !has(e, DND_FILES)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = isCopy(e) ? 'copy' : 'move';
        setDrop(true);
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        if (!real) return;
        e.preventDefault();
        e.stopPropagation();
        setDrop(false);
        void transfer(read<string[]>(e, DND_FILES, []), loc.path, isCopy(e));
      }}
    >
      <span className="sb-icon">
        {color ? <i className="tag-dot big" style={{ background: color }} /> : <Icon name={loc.icon} size={16} />}
      </span>
      <span className="sb-label">{loc.name}</span>
    </div>
  );
}
