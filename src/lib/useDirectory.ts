import { useCallback, useEffect, useRef, useState } from 'react';
import { api, subscribeFsChanged } from './api';
import type { Entry } from './types';
import { parseTagPath, parseSearchPath, isRealPath } from './path';
import { errorMessage } from './store';

interface DirState {
  path: string;
  entries: Entry[];
  loading: boolean;
  error: string | null;
}

/**
 * フォルダの中身を取得し、FSEventsで変更を監視する。
 * 表示中のタブだけがこのフックを使うので、裏のタブは監視されない（軽量化）。
 */
export function useDirectory(path: string, showHidden: boolean) {
  const [state, setState] = useState<DirState>({ path, entries: [], loading: true, error: null });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    // 別フォルダに移ったときだけ一覧をクリア（再読み込み時はちらつかせない）
    setState((s) => (s.path === path ? { ...s, loading: true } : { path, entries: [], loading: true, error: null }));
    const tag = parseTagPath(path);
    const search = parseSearchPath(path);
    const p = search ? api.searchFiles(search.query, search.scope) : tag ? api.taggedFiles(tag.name) : api.listDir(path, showHidden);
    p.then(
      (entries) => !cancelled && setState({ path, entries, loading: false, error: null }),
      (e) => !cancelled && setState({ path, entries: [], loading: false, error: errorMessage(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [path, showHidden, version]);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!path) return;
    const real = isRealPath(path);
    if (real) void api.watch(path);
    const unsub = subscribeFsChanged((dirs) => {
      if (real ? dirs.includes(path) : true) {
        clearTimeout(timer.current);
        timer.current = setTimeout(reload, 120);
      }
    });
    return () => {
      unsub();
      clearTimeout(timer.current);
      if (real) void api.unwatch(path);
    };
  }, [path, reload]);

  return { ...state, reload };
}
