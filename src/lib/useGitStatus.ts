import { useEffect, useState } from 'react';
import { api, subscribeFsChanged, subscribeWindowFocus } from './api';
import type { GitDirStatus } from './git';
import { isRealPath } from './path';
import { useStore } from './store';

const CHANGE_DELAY = 120;
// Keep in sync with CACHE_TTL in git.rs.
const CACHE_TTL = 1000;

export function useGitStatus(path: string): GitDirStatus | null {
  const enabled = useStore((s) => s.showGitStatus);
  const dir = enabled && isRealPath(path) ? path : null;
  const [state, setState] = useState<{ dir: string; status: GitDirStatus | null } | null>(null);

  useEffect(() => {
    if (!dir) {
      setState(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let version = 0;

    const load = async (request: number, recheck: boolean) => {
      const status = await api.gitStatus(dir).catch(() => null);
      if (request !== version) return;
      setState(status ? { dir, status } : null);
      if (recheck && status) {
        // A refresh can still hit the one-second cache after an edit or a commit.
        timer = setTimeout(() => void load(request, false), CACHE_TTL);
      }
    };
    const refresh = () => {
      const request = ++version;
      clearTimeout(timer);
      timer = setTimeout(() => void load(request, true), CHANGE_DELAY);
    };

    void load(version, false);
    const unsubscribeFs = subscribeFsChanged((dirs) => {
      if (dirs.includes(dir)) refresh();
    });
    const unsubscribeFocus = subscribeWindowFocus(refresh);
    return () => {
      version++;
      clearTimeout(timer);
      unsubscribeFs();
      unsubscribeFocus();
    };
  }, [dir]);

  return state?.dir === dir ? state.status : null;
}
