import type { Entry } from './types';

/** Finderと同じく10進（1 KB = 1000 バイト） */
export function formatSize(entry: Entry): string {
  return entry.isDir ? '--' : formatBytes(entry.size);
}

export function formatBytes(b: number): string {
  if (b < 1000) return `${b} バイト`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = b / 1000;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

const timeFmt = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDate(ms: number | null): string {
  if (ms == null) return '--';
  const d = new Date(ms);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= startOfToday) return `今日 ${timeFmt.format(d)}`;
  if (ms >= startOfToday - 86400000) return `昨日 ${timeFmt.format(d)}`;
  return dateFmt.format(d);
}

const KINDS: Record<string, string> = {
  png: 'PNGイメージ', jpg: 'JPEGイメージ', jpeg: 'JPEGイメージ', gif: 'GIFイメージ', heic: 'HEICイメージ',
  webp: 'WebPイメージ', svg: 'SVGイメージ', tiff: 'TIFFイメージ', bmp: 'BMPイメージ',
  pdf: 'PDF書類', txt: 'テキスト', md: 'Markdown書類', rtf: 'RTF書類', csv: 'CSV書類', json: 'JSON',
  zip: 'ZIPアーカイブ', dmg: 'ディスクイメージ', pkg: 'インストーラパッケージ',
  doc: 'Word書類', docx: 'Word書類', xls: 'Excelワークブック', xlsx: 'Excelワークブック',
  ppt: 'PowerPointプレゼンテーション', pptx: 'PowerPointプレゼンテーション',
  key: 'Keynote書類', pages: 'Pages書類', numbers: 'Numbersスプレッドシート',
  mp4: 'MPEG-4ムービー', mov: 'QuickTimeムービー', mp3: 'MP3オーディオ', m4a: 'Apple MPEG-4オーディオ',
  wav: 'WAVEオーディオ', html: 'HTMLテキスト', js: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript',
  rs: 'Rustソース', py: 'Pythonスクリプト', swift: 'Swiftソース', dart: 'Dartソース', sh: 'シェルスクリプト',
};

export function kindOf(entry: Entry): string {
  if (entry.isDir) return 'フォルダ';
  if (entry.ext === 'app') return 'アプリケーション';
  if (KINDS[entry.ext]) return KINDS[entry.ext];
  if (entry.isPackage) return 'パッケージ';
  return entry.ext ? `${entry.ext.toUpperCase()}ファイル` : '書類';
}

export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'svg', 'ico', 'avif']);
export const VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm']);
export const AUDIO_EXTS = new Set(['mp3', 'm4a', 'wav', 'aac', 'flac', 'aiff', 'aif']);
export const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'scss', 'html', 'htm', 'xml',
  'yml', 'yaml', 'toml', 'rs', 'py', 'rb', 'go', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'm', 'mm',
  'sh', 'zsh', 'bash', 'fish', 'ini', 'conf', 'cfg', 'log', 'csv', 'tsv', 'sql', 'dart', 'gradle', 'env',
  'gitignore', 'lock', 'vue', 'svelte', 'php', 'pl', 'lua', 'r', 'srt', 'vtt',
]);
