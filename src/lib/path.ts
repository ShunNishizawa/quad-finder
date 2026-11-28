export function basename(p: string): string {
  if (p === '/') return 'Macintosh HD';
  const parts = p.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

export function dirname(p: string): string {
  const parts = p.split('/').filter(Boolean);
  parts.pop();
  return '/' + parts.join('/');
}

export function join(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`;
}

/** タグ表示用の擬似パス: "tag:6:レッド" */
export function tagPath(color: number, name: string): string {
  return `tag:${color}:${name}`;
}

export function parseTagPath(p: string): { color: number; name: string } | null {
  const m = /^tag:(\d+):(.*)$/.exec(p);
  return m ? { color: Number(m[1]), name: m[2] } : null;
}

export function isRealPath(p: string): boolean {
  return p.startsWith('/');
}

/** Finderと同じく、標準フォルダはローカライズ名で表示する（実際の名前は変えない） */
const LOCALIZED: [RegExp, string][] = [
  [/^\/Applications$/, 'アプリケーション'],
  [/^\/Users$/, 'ユーザ'],
  [/^\/Library$/, 'ライブラリ'],
  [/^\/System$/, 'システム'],
  [/^\/Users\/Shared$/, '共有'],
  [/^\/Users\/[^/]+\/Desktop$/, 'デスクトップ'],
  [/^\/Users\/[^/]+\/Documents$/, '書類'],
  [/^\/Users\/[^/]+\/Downloads$/, 'ダウンロード'],
  [/^\/Users\/[^/]+\/Pictures$/, 'ピクチャ'],
  [/^\/Users\/[^/]+\/Music$/, 'ミュージック'],
  [/^\/Users\/[^/]+\/Movies$/, 'ムービー'],
  [/^\/Users\/[^/]+\/Public$/, 'パブリック'],
  [/^\/Users\/[^/]+\/Library$/, 'ライブラリ'],
  [/^\/Users\/[^/]+\/Library\/Mobile Documents\/com~apple~CloudDocs$/, 'iCloud Drive'],
];

export function displayName(p: string): string {
  const search = parseSearchPath(p);
  if (search) return `「${search.query}」の検索結果`;
  const tag = parseTagPath(p);
  if (tag) return tag.name;
  for (const [re, name] of LOCALIZED) if (re.test(p)) return name;
  return basename(p);
}

export function searchPath(query: string, scope: string | null): string {
  return `search:${encodeURIComponent(scope ?? '')}:${encodeURIComponent(query)}`;
}
export function parseSearchPath(p: string): { query: string; scope: string | null } | null {
  const m = /^search:([^:]*):([^:]*)$/.exec(p);
  if (!m) return null;
  try { return { scope: decodeURIComponent(m[1]) || null, query: decodeURIComponent(m[2]) }; } catch { return null; }
}
