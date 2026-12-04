import { useCallback, useEffect, useState } from 'react';
import type React from 'react';
import ReactMarkdown from 'react-markdown';
import { activeTab, useStore } from '../lib/store';
import { api, fileSrc } from '../lib/api';
import type { Entry, TextPreview } from '../lib/types';
import { TAG_COLORS } from '../lib/types';
import { AUDIO_EXTS, IMAGE_EXTS, TEXT_EXTS, VIDEO_EXTS, formatDate, formatSize, kindOf } from '../lib/format';
import { dirname } from '../lib/path';
import { openEntry, quickLook, reveal } from '../lib/actions';
import { FileIcon } from './Icons';

type Kind = 'folder' | 'image' | 'pdf' | 'video' | 'audio' | 'markdown' | 'text' | 'thumb';

function kindFor(e: Entry): Kind {
  if (e.isDir) return 'folder';
  if (IMAGE_EXTS.has(e.ext)) return 'image';
  if (e.ext === 'pdf') return 'pdf';
  if (VIDEO_EXTS.has(e.ext)) return 'video';
  if (AUDIO_EXTS.has(e.ext)) return 'audio';
  if (e.ext === 'md' || e.ext === 'markdown') return 'markdown';
  if (TEXT_EXTS.has(e.ext)) return 'text';
  // 拡張子なしの小さいファイルはテキストとして試す（バイナリならサムネイルへ）
  if (!e.ext && !e.isPackage && e.size < 2_000_000) return 'text';
  return 'thumb';
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function PreviewPanel() {
  const raw = useStore((s) => s.preview);
  const entry = useDebounced(raw, 120); // 矢印キーで高速移動しても読み込みすぎない
  const width = useStore((s) => s.previewWidth);

  const onResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => useStore.getState().setPreviewWidth(window.innerWidth - ev.clientX);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing', 'resizing-row');
    };
    document.body.classList.add('resizing', 'resizing-row');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <aside className="preview" style={{ width }}>
      <div className="preview-resizer" onPointerDown={onResize} />
      {entry ? (
        <PreviewContent key={`${entry.path}:${entry.modified}`} entry={entry} />
      ) : (
        <div className="preview-empty">項目が選択されていません</div>
      )}
    </aside>
  );
}

function PreviewContent({ entry }: { entry: Entry }) {
  const [kind, setKind] = useState<Kind>(() => kindFor(entry));
  const [dims, setDims] = useState<string | null>(null);
  const [childCount, setChildCount] = useState<number | null>(null);
  const pane = useStore((s) => s.activePane);
  const toThumb = useCallback(() => setKind('thumb'), []);

  useEffect(() => {
    if (entry.isDir) api.countChildren(entry.path).then(setChildCount, () => setChildCount(null));
  }, [entry]);

  const meta: [string, string][] = [
    ['種類', kindOf(entry)],
    ...(entry.isDir ? [] : ([['サイズ', formatSize(entry)]] as [string, string][])),
    ...(childCount != null ? ([['項目数', `${childCount} 項目`]] as [string, string][]) : []),
    ...(dims ? ([['寸法', dims]] as [string, string][]) : []),
    ['作成日', formatDate(entry.created)],
    ['変更日', formatDate(entry.modified)],
    ['場所', dirname(entry.path)],
  ];

  return (
    <div className="preview-body">
      <div className="preview-media">
        {kind === 'folder' && <FileIcon entry={entry} size={128} />}
        {kind === 'image' && (
          <img
            src={fileSrc(entry.path)}
            alt=""
            onLoad={(e) => setDims(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)}
            onError={toThumb}
          />
        )}
        {kind === 'pdf' && <iframe src={fileSrc(entry.path)} title={entry.name} />}
        {kind === 'video' && <video src={fileSrc(entry.path)} controls onError={toThumb} />}
        {kind === 'audio' && (
          <div className="audio-wrap">
            <FileIcon entry={entry} size={96} />
            <audio src={fileSrc(entry.path)} controls />
          </div>
        )}
        {(kind === 'text' || kind === 'markdown') && (
          <TextView entry={entry} markdown={kind === 'markdown'} onBinary={toThumb} />
        )}
        {kind === 'thumb' && <ThumbView entry={entry} />}
      </div>

      <div className="preview-title">
        <div className="preview-name">{entry.name}</div>
        {entry.tags.length > 0 && (
          <div className="preview-tags">
            {entry.tags.map((t) => (
              <span key={t.name} className="tag-chip">
                <i className="tag-dot" style={{ background: TAG_COLORS[t.color] }} />
                {t.name}
              </span>
            ))}
          </div>
        )}
      </div>

      <dl className="preview-meta">
        {meta.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd title={v}>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="preview-actions">
        <button onClick={() => openEntry(pane, entry)}>開く</button>
        <button onClick={() => void quickLook([entry.path], 0, activeTab(useStore.getState().panes[pane]))}>Quick Look</button>
        <button onClick={() => void reveal(entry.path)}>Finderで表示</button>
      </div>
    </div>
  );
}

function TextView({ entry, markdown, onBinary }: { entry: Entry; markdown: boolean; onBinary: () => void }) {
  const [data, setData] = useState<TextPreview | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.readText(entry.path).then(
      (d) => {
        if (cancelled) return;
        if (d.binary) onBinary();
        else setData(d);
      },
      () => !cancelled && onBinary(),
    );
    return () => {
      cancelled = true;
    };
  }, [entry.path, onBinary]);

  if (!data) return <div className="preview-loading" />;
  return (
    <div className="text-preview">
      {markdown ? (
        <div className="md-body">
          <ReactMarkdown>{data.text}</ReactMarkdown>
        </div>
      ) : (
        <pre>{data.text}</pre>
      )}
      {data.truncated && <div className="truncated">（先頭のみ表示しています）</div>}
    </div>
  );
}

function ThumbView({ entry }: { entry: Entry }) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    api.thumbnail(entry.path, 512).then(
      (p) => !cancelled && setSrc(p ? fileSrc(p) : null),
      () => !cancelled && setSrc(null),
    );
    return () => {
      cancelled = true;
    };
  }, [entry.path]);

  if (src === undefined) return <div className="preview-loading" />;
  if (src === null) return <FileIcon entry={entry} size={128} />;
  return <img src={src} alt="" className="thumb" />;
}
