import { Fragment } from 'react';
import { useStore } from '../lib/store';
import { displayName, isRealPath, parseTagPath, parseSearchPath } from '../lib/path';
import { TAG_COLORS } from '../lib/types';
import { formatGitBranch, type GitBranch } from '../lib/git';
import { Icon } from './Icons';

/** Finderの「パスバー」＋ステータス表示 */
export function PathBar({ paneIndex, path, count, selectedCount, git }: {
  paneIndex: number;
  path: string;
  count: number;
  selectedCount: number;
  git: GitBranch | null;
}) {
  const navigate = useStore((s) => s.navigate);
  const tag = parseTagPath(path);
  const search = parseSearchPath(path);
  const branch = git && formatGitBranch(git);

  const segments: { label: string; path: string }[] = [];
  if (isRealPath(path)) {
    segments.push({ label: 'Macintosh HD', path: '/' });
    const parts = path.split('/').filter(Boolean);
    parts.forEach((_, i) => {
      const p = '/' + parts.slice(0, i + 1).join('/');
      segments.push({ label: displayName(p), path: p });
    });
  }

  return (
    <div className="pathbar">
      <div className="crumbs">
        {search ? (
          <span className="crumb"><Icon name="search" size={12} />{displayName(path)} · {search.scope ? displayName(search.scope) : 'このMac'}</span>
        ) : tag ? (
          <span className="crumb">
            <i className="tag-dot" style={{ background: TAG_COLORS[tag.color] }} />
            {tag.name}
          </span>
        ) : (
          segments.map((s, i) => (
            <Fragment key={s.path}>
              <button className="crumb" data-drop-dir={s.path} onClick={() => navigate(paneIndex, s.path)}>
                <Icon name={i === 0 ? 'disk' : 'folder'} size={12} />
                {s.label}
              </button>
              {i < segments.length - 1 && <span className="crumb-sep"><Icon name="chevron" size={9} /></span>}
            </Fragment>
          ))
        )}
      </div>
      <div className="status">{selectedCount > 0 ? `${count} 項目中 ${selectedCount} 項目を選択` : `${count} 項目`}</div>
      {branch && <span className="pathbar-git" title={branch}>{branch}</span>}
    </div>
  );
}
