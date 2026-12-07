import { describe, expect, it } from 'vitest';
import { formatGitBranch, gitDecoration, type GitState } from './git';

describe('Git decorations', () => {
  it.each<[GitState, string | null]>([
    ['modified', 'M'], ['added', 'A'], ['renamed', 'R'], ['deleted', 'D'],
    ['untracked', 'U'], ['conflicted', '!'], ['ignored', null],
  ])('maps a %s file to its class and marker', (state, marker) => {
    expect(gitDecoration(state, false)).toMatchObject({ className: `git-${state}`, marker });
  });

  it('uses a dot for directories, and only dims ignored directories', () => {
    expect(gitDecoration('modified', true)).toMatchObject({ className: 'git-modified', marker: 'dot' });
    expect(gitDecoration('ignored', true)).toMatchObject({ className: 'git-ignored', marker: null });
  });
});

describe('Git branch status', () => {
  const branch = { branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0 };

  it('formats only the non-zero tracking counts', () => {
    expect(formatGitBranch(branch)).toBe('main');
    expect(formatGitBranch({ ...branch, ahead: 1, behind: 2 })).toBe('main ↑1 ↓2');
    expect(formatGitBranch({ ...branch, ahead: 1 })).toBe('main ↑1');
    expect(formatGitBranch({ ...branch, behind: 2 })).toBe('main ↓2');
  });

  it('has a short label for detached HEAD', () => {
    expect(formatGitBranch({ ...branch, branch: null, upstream: null })).toBe('HEAD（ブランチなし）');
  });
});
