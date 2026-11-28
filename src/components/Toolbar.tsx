import { useStore, activeTab, type Layout } from '../lib/store';
import { displayName, searchPath } from '../lib/path';
import { newFolder } from '../lib/actions';
import { Icon } from './Icons';

const LAYOUTS: { id: Layout; label: string }[] = [
  { id: '1', label: '1ペイン (⌥⌘1)' },
  { id: '2h', label: '左右2分割 (⌥⌘2)' },
  { id: '2v', label: '上下2分割 (⌥⌘3)' },
  { id: '3', label: '3分割 (⌥⌘4)' },
  { id: '4', label: '4分割 (⌥⌘5)' },
];

export function Toolbar() {
  const layout = useStore((s) => s.layout);
  const pane = useStore((s) => s.activePane);
  const tab = useStore((s) => activeTab(s.panes[s.activePane]));
  const showHidden = useStore((s) => s.showHidden);
  const showPreview = useStore((s) => s.showPreview);
  const filter = useStore((s) => s.filters[tab.id] ?? '');
  const s = useStore.getState();

  return (
    <header className="toolbar" data-tauri-drag-region>
      <div className="tb-group">
        <button className="tb-btn" disabled={tab.index === 0} title="戻る (⌘[)" onClick={() => s.back(pane)}>
          <Icon name="back" />
        </button>
        <button className="tb-btn" disabled={tab.index >= tab.history.length - 1} title="進む (⌘])" onClick={() => s.forward(pane)}>
          <Icon name="forward" />
        </button>
      </div>
      <div className="tb-title" data-tauri-drag-region>{tab.path ? displayName(tab.path) : ''}</div>
      <div className="tb-spacer" data-tauri-drag-region />

      <div className="segmented" role="group" aria-label="レイアウト">
        {LAYOUTS.map((l) => (
          <button key={l.id} className={layout === l.id ? 'on' : ''} title={l.label} onClick={() => s.setLayout(l.id)}>
            <Icon name={`l${l.id}`} />
          </button>
        ))}
      </div>

      <div className="tb-group">
        <button className="tb-btn" title="新規フォルダ (⇧⌘N)" onClick={() => void newFolder(tab.path)}>
          <Icon name="newfolder" />
        </button>
        <button className={`tb-btn ${showHidden ? 'on' : ''}`} title="隠しファイルを表示 (⇧⌘.)" onClick={s.toggleHidden}>
          <Icon name="eye" />
        </button>
        <button className={`tb-btn ${showPreview ? 'on' : ''}`} title="プレビュー (⇧⌘P)" onClick={s.togglePreview}>
          <Icon name="preview" />
        </button>
        <button className="tb-btn" title="外観の設定 (⌘,)" onClick={() => s.setSettingsOpen(true)}>
          <Icon name="palette" />
        </button>
      </div>

      <label className="tb-search">
        <Icon name="search" size={14} />
        <input
          id="filter-input"
          placeholder="検索 / 絞り込み"
          value={filter}
          onChange={(e) => s.setFilter(tab.id, e.target.value)}
          onKeyDown={(e) => {
            // WebKitでは変換確定のEnterが isComposing=false・keyCode 229 で届く
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && filter.trim()) {
              s.navigate(pane, searchPath(filter.trim(), null));
              s.setFilter(tab.id, '');
              e.currentTarget.blur();
            }
            if (e.key === 'Escape') {
              s.setFilter(tab.id, '');
              e.currentTarget.blur();
            }
          }}
        />
      </label>
    </header>
  );
}
