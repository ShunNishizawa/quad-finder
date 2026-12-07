export type GitState = 'modified' | 'added' | 'renamed' | 'deleted' | 'untracked' | 'conflicted' | 'ignored';

export interface GitBranch {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface GitDirStatus extends GitBranch {
  root: string;
  entries: Record<string, GitState>;
}

const DECORATIONS = {
  modified: { marker: 'M', label: '変更' },
  added: { marker: 'A', label: '追加' },
  renamed: { marker: 'R', label: '名前変更' },
  deleted: { marker: 'D', label: '削除' },
  untracked: { marker: 'U', label: '未追跡' },
  conflicted: { marker: '!', label: '競合' },
  ignored: { marker: null, label: '無視' },
} satisfies Record<GitState, { marker: string | null; label: string }>;

export function gitDecoration(state: GitState, isDir: boolean) {
  const { marker, label } = DECORATIONS[state];
  return { className: `git-${state}`, marker: marker && isDir ? 'dot' : marker, label: `Git: ${label}` };
}

export function formatGitBranch({ branch, ahead, behind }: GitBranch): string {
  const parts = [branch ?? 'HEAD（ブランチなし）'];
  if (ahead) parts.push(`↑${ahead}`);
  if (behind) parts.push(`↓${behind}`);
  return parts.join(' ');
}
