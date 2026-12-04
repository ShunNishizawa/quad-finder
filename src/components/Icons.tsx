import { useState } from 'react';
import type { Entry } from '../lib/types';
import { fileIconUrl } from '../lib/api';
import { IMAGE_EXTS, VIDEO_EXTS, AUDIO_EXTS } from '../lib/format';

/** サイドバー・ツールバー用の線アイコン（SF Symbols風） */
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const p = {
    width: size, height: size, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
  };
  switch (name) {
    case 'apps':
      return <svg {...p}><rect x="3" y="3" width="5.5" height="5.5" rx="1.5" /><rect x="11.5" y="3" width="5.5" height="5.5" rx="1.5" /><rect x="3" y="11.5" width="5.5" height="5.5" rx="1.5" /><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.5" /></svg>;
    case 'desktop':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="10" rx="1.5" /><path d="M7 17h6M10 13.5V17" /></svg>;
    case 'doc':
      return <svg {...p}><path d="M5 2.5h6.5L15 6v11.5H5z" /><path d="M11.5 2.5V6H15M7.5 10h5M7.5 13h5" /></svg>;
    case 'download':
      return <svg {...p}><circle cx="10" cy="10" r="7.5" /><path d="M10 6v7M7 10.5l3 3 3-3" /></svg>;
    case 'home':
      return <svg {...p}><path d="M3 9.5 10 3.5l7 6M5 8v8.5h4v-5h2v5h4V8" /></svg>;
    case 'icloud':
      return <svg {...p}><path d="M6 15.5h8.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 6 15.5z" /></svg>;
    case 'disk':
      return <svg {...p}><rect x="2.5" y="6" width="15" height="8" rx="2" /><path d="M14 10h.5" /></svg>;
    case 'external':
      return <svg {...p}><rect x="2.5" y="6" width="15" height="8" rx="2" /><path d="M5.5 10h5" /></svg>;
    case 'folder':
      return <svg {...p}><path d="M2.5 5.5a1 1 0 0 1 1-1h4l1.5 2h7.5a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z" /></svg>;
    case 'back':
      return <svg {...p}><path d="M12.5 4 6.5 10l6 6" /></svg>;
    case 'forward':
      return <svg {...p}><path d="M7.5 4l6 6-6 6" /></svg>;
    case 'plus':
      return <svg {...p}><path d="M10 4.5v11M4.5 10h11" /></svg>;
    case 'close':
      return <svg {...p}><path d="M6 6l8 8M14 6l-8 8" /></svg>;
    case 'eye':
      return <svg {...p}><path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10z" /><circle cx="10" cy="10" r="2.5" /></svg>;
    case 'preview':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M12 3.5v13" /></svg>;
    case 'newfolder':
      return <svg {...p}><path d="M2.5 5.5a1 1 0 0 1 1-1h4l1.5 2h7.5a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z" /><path d="M10 9v5M7.5 11.5h5" /></svg>;
    case 'search':
      return <svg {...p}><circle cx="8.5" cy="8.5" r="5" /><path d="M12.5 12.5 17 17" /></svg>;
    case 'palette':
      return <svg {...p}><path d="M10 2.5a7.5 7.5 0 0 0 0 15c1.2 0 1.6-.9 1.2-1.8-.5-1-.1-2.2 1.2-2.2h1.6a3.5 3.5 0 0 0 3.5-3.5c0-4.1-3.4-7.5-7.5-7.5z" /><circle cx="6.5" cy="9" r="1" fill="currentColor" /><circle cx="9" cy="6" r="1" fill="currentColor" /><circle cx="12.8" cy="6.8" r="1" fill="currentColor" /></svg>;
    case 'chevron':
      return <svg {...p}><path d="M7.5 5l5 5-5 5" /></svg>;
    case 'view-icon':
      return <svg {...p}><rect x="3" y="3" width="5" height="5" rx="1" /><rect x="12" y="3" width="5" height="5" rx="1" /><rect x="3" y="12" width="5" height="5" rx="1" /><rect x="12" y="12" width="5" height="5" rx="1" /></svg>;
    case 'view-list':
      return <svg {...p}><path d="M7 5h10M7 10h10M7 15h10M3 5h.5M3 10h.5M3 15h.5" /></svg>;
    case 'view-column':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M7.5 3.5v13M12.5 3.5v13" /></svg>;
    // レイアウト
    case 'l1':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /></svg>;
    case 'l2h':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M10 3.5v13" /></svg>;
    case 'l2v':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M2.5 10h15" /></svg>;
    case 'l3':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M10 3.5v13M10 10h7.5" /></svg>;
    case 'l4':
      return <svg {...p}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M10 3.5v13M2.5 10h15" /></svg>;
    default:
      return <svg {...p}><circle cx="10" cy="10" r="6" /></svg>;
  }
}

/** ファイル一覧・プレビュー用の macOS アイコン */
export function FileIcon({ entry, size = 16 }: { entry: Entry; size?: number }) {
  const url = fileIconUrl(entry.path, size);
  return url ? <NativeFileIcon key={url} url={url} entry={entry} size={size} /> : <FallbackFileIcon entry={entry} size={size} />;
}

function NativeFileIcon({ url, entry, size }: { url: string; entry: Entry; size: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <FallbackFileIcon entry={entry} size={size} />;
  return <img className="file-icon" src={url} width={size} height={size} alt="" draggable={false} decoding="async" loading="lazy" onError={() => setFailed(true)} />;
}

function FallbackFileIcon({ entry, size }: { entry: Entry; size: number }) {
  const s = { width: size, height: size, viewBox: '0 0 32 32' };
  if (entry.isDir) {
    return (
      <svg {...s}>
        <path d="M2 8a2 2 0 0 1 2-2h8l2.5 3H28a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" fill="#3e9bf3" />
        <path d="M2 12a2 2 0 0 1 2-2h24a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" fill="#6cb8fa" />
      </svg>
    );
  }
  if (entry.ext === 'app') {
    return (
      <svg {...s}>
        <defs>
          <linearGradient id="appg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#9aa5b8" />
            <stop offset="1" stopColor="#5b6576" />
          </linearGradient>
        </defs>
        <rect x="3" y="3" width="26" height="26" rx="7" fill="url(#appg)" />
        <path d="M11 21l5-11 5 11M12.8 17.5h6.4" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  let color = '#8e8e93';
  let label = entry.ext.slice(0, 4).toUpperCase();
  if (IMAGE_EXTS.has(entry.ext)) color = '#34a853';
  else if (VIDEO_EXTS.has(entry.ext)) color = '#7d5bd6';
  else if (AUDIO_EXTS.has(entry.ext)) color = '#ff2d55';
  else if (entry.ext === 'pdf') color = '#e5483d';
  else if (['doc', 'docx', 'pages'].includes(entry.ext)) color = '#2b6bd8';
  else if (['xls', 'xlsx', 'numbers', 'csv'].includes(entry.ext)) color = '#1f9d55';
  else if (['ppt', 'pptx', 'key'].includes(entry.ext)) color = '#f28a1d';
  else if (['zip', 'dmg', 'gz', 'tar', '7z', 'rar'].includes(entry.ext)) color = '#a2845e';
  if (!label) label = '';
  return (
    <svg {...s}>
      <path d="M7 2h12l7 7v19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#fff" stroke="#c7c7cc" />
      <path d="M19 2v5a2 2 0 0 0 2 2h5" fill="#ececf0" stroke="#c7c7cc" />
      {label && (
        <>
          <rect x="7" y="18" width="18" height="8" rx="2" fill={color} />
          <text x="16" y="24.2" fontSize="6.2" fontWeight="700" fill="#fff" textAnchor="middle" fontFamily="-apple-system, sans-serif">
            {label}
          </text>
        </>
      )}
    </svg>
  );
}
