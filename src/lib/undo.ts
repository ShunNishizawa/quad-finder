export interface PathPair {
  from: string;
  to: string;
}

export type UndoEntry =
  | { kind: 'copy' | 'newFolder'; paths: string[] }
  | { kind: 'move' | 'trash' | 'rename'; pairs: PathPair[] };

const UNDO_LIMIT = 50;

export function pushUndo(history: UndoEntry[], entry: UndoEntry): UndoEntry[] {
  const items = 'paths' in entry ? entry.paths : entry.pairs;
  return items.length ? [...history.slice(1 - UNDO_LIMIT), entry] : history;
}

export function popUndo(history: UndoEntry[]): { history: UndoEntry[]; entry: UndoEntry | undefined } {
  return { history: history.slice(0, -1), entry: history.at(-1) };
}

export function inverseOf(entry: UndoEntry):
  | { kind: 'trash'; paths: string[] }
  | { kind: 'restore' | 'rename'; pairs: PathPair[] } {
  if ('paths' in entry) return { kind: 'trash', paths: entry.paths };
  return { kind: entry.kind === 'rename' ? 'rename' : 'restore', pairs: entry.pairs };
}

const ACTION_LABEL = { copy: 'コピー', move: '移動', trash: 'ゴミ箱への移動', rename: '名前の変更', newFolder: '作成' };

export function undoMessage(entry: UndoEntry, names: string[]): string {
  const subject = names.length === 1 ? `“${names[0]}”` : `${names.length} 項目`;
  return `${subject}の${ACTION_LABEL[entry.kind]}を取り消しました`;
}
