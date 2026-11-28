import type React from 'react';

/** アプリ内ドラッグのデータ形式 */
export const DND_FILES = 'application/x-qf-files';
export const DND_DIRS = 'application/x-qf-dirs';
export const DND_TAB = 'application/x-qf-tab';

export const has = (e: React.DragEvent, type: string) => e.dataTransfer.types.includes(type);

export function read<T>(e: React.DragEvent, type: string, fallback: T): T {
  try {
    return JSON.parse(e.dataTransfer.getData(type)) as T;
  } catch {
    return fallback;
  }
}

/** Option（Alt）キーを押しながらならコピー、それ以外は移動（Finderと同じ） */
export const isCopy = (e: React.DragEvent) => e.altKey;

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}
