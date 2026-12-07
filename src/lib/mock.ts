/**
 * ブラウザ確認用のモック。Tauri上では使われない。
 */
import type { Entry, SidebarData, Tag } from './types';
import type { Progress } from './progress';
import type { PathPair } from './undo';
import type { GitDirStatus, GitState } from './git';
import { basename, dirname, join } from './path';

interface Node {
  isDir: boolean;
  size: number;
  modified: number;
  tags: Tag[];
}

const HOME = '/Users/shun';
const MOCK_REPO = `${HOME}/Documents/All-in-Share`;
const now = Date.now();
const day = 86400000;
const nodes = new Map<string, Node>();
let quickLookVisible = false;
const activeTransfers = new Map<string, { cancelled: boolean }>();

function add(path: string, isDir: boolean, size = 0, ageDays = 0, tags: Tag[] = []) {
  nodes.set(path, { isDir, size, modified: now - ageDays * day - Math.random() * 3600000, tags });
}

const red = { name: 'レッド', color: 6 };
const blue = { name: 'ブルー', color: 4 };
const green = { name: 'グリーン', color: 2 };

[
  '/', '/Applications', '/Users', HOME, `${HOME}/Desktop`, `${HOME}/Documents`, `${HOME}/Downloads`,
  `${HOME}/Pictures`, `${HOME}/Music`, `${HOME}/Movies`, `${HOME}/Documents/プロジェクト`,
  `${HOME}/Documents/All-in-Share`, `${HOME}/Documents/All-in-Share/lib`, `${HOME}/Documents/請求書`,
].forEach((p, i) => add(p, true, 0, i));

['Safari.app', 'Xcode.app', 'Visual Studio Code.app', 'Slack.app', 'Figma.app', 'Notion.app'].forEach((a, i) =>
  add(`/Applications/${a}`, false, 2e8, 30 + i),
);
add(`${HOME}/Documents/企画書.pdf`, false, 2_340_000, 0, [red]);
add(`${HOME}/Documents/メモ.md`, false, 4_200, 1, [blue]);
add(`${HOME}/Documents/予算.xlsx`, false, 88_000, 3);
add(`${HOME}/Documents/議事録.txt`, false, 12_000, 5);
add(`${HOME}/Documents/プレゼン.key`, false, 18_200_000, 12, [green]);
add(`${HOME}/Documents/All-in-Share/pubspec.yaml`, false, 1_820, 0);
add(`${HOME}/Documents/All-in-Share/README.md`, false, 3_100, 2);
add(`${HOME}/Documents/All-in-Share/lib/main.dart`, false, 6_400, 0);
for (let i = 1; i <= 40; i++) add(`${HOME}/Downloads/IMG_${String(1000 + i)}.jpg`, false, 2_000_000 + i * 31_000, i % 9);
add(`${HOME}/Downloads/installer.dmg`, false, 512_000_000, 2);
add(`${HOME}/Downloads/archive.zip`, false, 45_000_000, 4);
add(`${HOME}/Desktop/スクリーンショット 2026-11-15 9.20.12.png`, false, 1_200_000, 0, [red]);
add(`${HOME}/Desktop/todo.txt`, false, 800, 0);
add(`${HOME}/Pictures/夕焼け.heic`, false, 3_400_000, 20);
add(`${HOME}/Movies/demo.mov`, false, 120_000_000, 8);
add(`${HOME}/.zshrc`, false, 1_200, 40);

function ext(name: string) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

function entry(path: string): Entry {
  const n = nodes.get(path)!;
  const name = basename(path);
  const e = ext(name);
  const isPackage = e === 'app' || e === 'key';
  return {
    name, path, isDir: n.isDir, isPackage, isSymlink: false, isHidden: name.startsWith('.'),
    size: n.size, modified: n.modified, created: n.modified - day * 10, ext: e, tags: n.tags,
  };
}

const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 30));

function uniq(dir: string, name: string) {
  let p = join(dir, name);
  let i = 2;
  while (nodes.has(p)) p = join(dir, `${name} ${i++}`);
  return p;
}

function tree(path: string) {
  return [...nodes].filter(([p]) => p === path || p.startsWith(path + '/'));
}

function transferTree(from: string, to: string, move: boolean) {
  for (const [p, n] of tree(from)) {
    if (move) nodes.delete(p);
    nodes.set(to + p.slice(from.length), { ...n });
  }
}

export async function mock(cmd: string, a: Record<string, unknown>): Promise<unknown> {
  const s = (k: string) => a[k] as string;
  switch (cmd) {
    case 'apps_for_path':
    case 'installed_apps': return [];
    case 'open_with': return false;
    case 'repo_relative_paths':
      return (a.paths as string[]).map((path) =>
        path === HOME || path.startsWith(`${HOME}/`) ? `~${path.slice(HOME.length)}` : path,
      );
    case 'copy_text': {
      try {
        await navigator.clipboard?.writeText(s('text'));
      } catch {
        // ブラウザのクリップボード権限がなくてもモックは成功扱いにする。
      }
      return;
    }
    case 'write_file_urls': return;
    case 'read_file_urls': return [];
    case 'take_pending_open': return [];
    case 'git_status': {
      const dir = s('dir');
      if (!nodes.get(dir)?.isDir || (dir !== MOCK_REPO && !dir.startsWith(`${MOCK_REPO}/`))) return delay(null);
      const entries: Record<string, GitState> = {};
      if (dir === MOCK_REPO) Object.assign(entries, { lib: 'modified', 'README.md': 'modified', 'pubspec.yaml': 'ignored' });
      if (dir === `${MOCK_REPO}/lib`) entries['main.dart'] = 'modified';
      return delay({ root: MOCK_REPO, branch: 'main', upstream: 'origin/main', ahead: 1, behind: 2, entries } satisfies GitDirStatus);
    }
    case 'list_dir': {
      const dir = s('path');
      const out = [...nodes.keys()].filter((p) => p !== '/' && dirname(p) === dir).map(entry);
      return delay(a.showHidden ? out : out.filter((e) => !e.isHidden));
    }
    case 'file_info': return delay(entry(s('path')));
    case 'count_children': return delay([...nodes.keys()].filter((p) => p !== '/' && dirname(p) === s('path')).length);
    case 'sidebar_locations': {
      const d: SidebarData = {
        home: HOME, userName: 'shun',
        favorites: [
          { name: 'アプリケーション', path: '/Applications', icon: 'apps' },
          { name: 'デスクトップ', path: `${HOME}/Desktop`, icon: 'desktop' },
          { name: '書類', path: `${HOME}/Documents`, icon: 'doc' },
          { name: 'ダウンロード', path: `${HOME}/Downloads`, icon: 'download' },
          { name: 'shun', path: HOME, icon: 'home' },
        ],
        icloud: `${HOME}/Documents`,
        volumes: [{ name: 'Macintosh HD', path: '/', icon: 'disk' }],
      };
      return delay(d);
    }
    case 'search_files': {
      const query = s('query').trim().toLowerCase();
      const scope = s('scope');
      return delay(query ? [...nodes.keys()].filter(p => (!scope || p.startsWith(scope.replace(/\/$/, '') + '/')) && basename(p).toLowerCase().includes(query)).slice(0, 2000).map(entry) : []);
    }
    case 'tagged_files': return delay([...nodes.entries()].filter(([, n]) => n.tags.some((t) => t.name === s('tag'))).map(([p]) => entry(p)));
    case 'create_folder': { const p = uniq(s('dir'), '名称未設定フォルダ'); add(p, true); return delay(p); }
    case 'rename_item': {
      const from = s('path');
      const name = a.preserveWhitespace ? s('newName') : s('newName').trim();
      const to = join(dirname(from), name);
      if (!nodes.has(from)) throw new Error(`「${from}」が見つかりません`);
      if (from === to) return delay(to);
      if (nodes.has(to)) throw new Error(`「${name}」という名前はすでに使用されています`);
      transferTree(from, to, true);
      return delay(to);
    }
    case 'move_to_trash': {
      return delay((a.paths as string[]).map((from) => {
        if (!nodes.has(from)) return { from, to: null, error: `「${from}」が見つかりません` };
        const to = uniq(`${HOME}/.Trash`, basename(from));
        transferTree(from, to, true);
        return { from, to, error: null };
      }));
    }
    case 'restore_items': {
      return delay((a.pairs as PathPair[]).map(({ from, to }) => {
        if (nodes.has(from)) return { from, to, error: `${from}: 元の場所に同名の項目があります` };
        if (!nodes.has(to) || !nodes.has(dirname(from))) return { from, to, error: `${from}: 復元できません` };
        transferTree(to, from, true);
        return { from, to, error: null };
      }));
    }
    case 'cancel_job': {
      const job = activeTransfers.get(s('jobId'));
      if (job) job.cancelled = true;
      return;
    }
    case 'copy_items':
    case 'move_items': {
      const dest = s('destDir');
      const id = s('jobId');
      const moving = cmd === 'move_items';
      const send = a.onProgress as (progress: Progress) => void;
      const completed: PathPair[] = [];
      const plan = (a.sources as string[])
        .filter((src) => !moving || dirname(src) !== dest)
        .map((from) => {
          const entries = tree(from);
          return { from, items: moving ? 1 : entries.length, bytes: moving ? 0 : entries.reduce((sum, [, node]) => sum + node.size, 0) };
        });
      const progress = {
        totalItems: plan.reduce((sum, item) => sum + item.items, 0),
        totalBytes: plan.reduce((sum, item) => sum + item.bytes, 0),
        doneItems: 0, doneBytes: 0, current: '',
      };
      const job = { cancelled: false };
      activeTransfers.set(id, job);
      try {
        send({ ...progress });
        for (const { from, items, bytes } of plan) {
          await delay(null);
          if (job.cancelled) break;
          if (!nodes.has(from) || dest === from || dest.startsWith(from + '/')) {
            return { completed, cancelled: false, error: `「${from}」をコピー・移動できません` };
          }
          const to = uniq(dest, basename(from));
          transferTree(from, to, moving);
          completed.push({ from, to });
          progress.doneItems += items;
          progress.doneBytes += bytes;
          progress.current = basename(from);
          send({ ...progress });
        }
        return { completed, cancelled: job.cancelled, error: null };
      } finally {
        send({ ...progress, current: '' });
        activeTransfers.delete(id);
      }
    }
    case 'set_tags': { const n = nodes.get(s('path')); if (n) n.tags = a.tags as Tag[]; return delay(null); }
    case 'read_text': return delay({
      text: `# ${basename(s('path'))}\n\nこれはブラウザ用モックのプレビューです。\n\n- Tauri上では実際のファイル内容が表示されます\n- 先頭256KBまで読み込みます\n\n\`\`\`dart\nvoid main() => runApp(const App());\n\`\`\`\n`,
      truncated: false, binary: false,
    });
    case 'thumbnail': return delay(null);
    case 'quick_look': {
      const paths = a.paths as string[];
      const index = a.index as number;
      if (quickLookVisible) {
        quickLookVisible = false;
        return delay(false);
      }
      if (!paths[index]) throw new Error('Quick Look の項目が選択されていません');
      quickLookVisible = true;
      return delay(true);
    }
    default: return delay(null);
  }
}

export function mockFileSrc(path: string): string {
  const hue = [...path].reduce((h, c) => (h + c.charCodeAt(0)) % 360, 0);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,62%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},70%,42%)"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/><circle cx="600" cy="170" r="70" fill="rgba(255,255,255,.75)"/><path d="M0 600 L260 300 L420 460 L560 340 L800 600Z" fill="rgba(0,0,0,.25)"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
