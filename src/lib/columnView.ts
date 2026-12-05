import type { Entry } from './types';
import { join } from './path';

export type ColumnNavigation = { path: string; selection: 'first' | { path: string } };

export function columnPaths(path: string, home: string): string[] {
  const parts = path.split('/').filter(Boolean);
  const homeParts = home.split('/').filter(Boolean);
  const isUnderHome = home.startsWith('/') && homeParts.every((part, i) => parts[i] === part);
  const root = isUnderHome ? `/${homeParts.join('/')}` : '/';
  const paths = [root];
  let current = root;
  for (const part of parts.slice(isUnderHome ? homeParts.length : 0)) {
    current = join(current, part);
    paths.push(current);
  }
  return paths;
}

export function columnArrowTarget(
  paths: readonly string[], direction: 'left' | 'right', selected?: Pick<Entry, 'path' | 'isDir'>,
): ColumnNavigation | null {
  if (direction === 'right') return selected?.isDir ? { path: selected.path, selection: 'first' } : null;
  if (paths.length < 2) return null;
  return { path: paths[paths.length - 2], selection: { path: paths[paths.length - 1] } };
}
