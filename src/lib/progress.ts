import { formatBytes } from './format';

export interface Progress {
  totalBytes: number;
  doneBytes: number;
  totalItems: number;
  doneItems: number;
  current: string;
}

export function progressText(progress: Progress): { items: string; bytes: string | null } {
  return {
    items: `${progress.doneItems} / ${progress.totalItems} 項目`,
    bytes: progress.totalBytes > 0
      ? `${formatBytes(progress.doneBytes)} / ${formatBytes(progress.totalBytes)}`
      : null,
  };
}

export const PROGRESS_DELAY_MS = 500;

export function shouldShowProgress(elapsedMs: number): boolean {
  return elapsedMs > PROGRESS_DELAY_MS;
}
