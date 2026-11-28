export type NavAction = 'back' | 'forward';
export interface KeyLike { key: string; code: string; metaKey: boolean; shiftKey: boolean; altKey: boolean; ctrlKey: boolean }
export function navKeyAction(e: KeyLike): NavAction | null {
  if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return null;
  if (e.key === '[' || e.code === 'BracketLeft' || e.key === 'ArrowLeft') return 'back';
  if (e.key === ']' || e.code === 'BracketRight' || e.key === 'ArrowRight') return 'forward';
  return null;
}
export function mouseButtonAction(button: number): NavAction | null { return button === 3 ? 'back' : button === 4 ? 'forward' : null; }
export function createSwipeTracker(opts: { threshold?: number; cooldownMs?: number; gapMs?: number } = {}) {
  const { threshold = 120, cooldownMs = 700, gapMs = 300 } = opts;
  let sum = 0, last = -Infinity, cooldownUntil = -Infinity;
  return { feed(deltaX: number, deltaY: number, now: number): NavAction | null {
    const gap = now - last;
    last = now;
    if (now < cooldownUntil) return null;
    if (gap >= gapMs) sum = 0;
    if (Math.abs(deltaX) <= Math.abs(deltaY)) return null;
    if (Math.sign(sum) !== Math.sign(deltaX)) sum = 0;
    sum += deltaX;
    if (Math.abs(sum) <= threshold) return null;
    const action = sum < 0 ? 'back' : 'forward';
    sum = 0;
    cooldownUntil = now + cooldownMs;
    return action;
  } };
}
