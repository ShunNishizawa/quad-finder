export function shouldCommitOnBlur({ windowFocused, msSinceMount }: { windowFocused: boolean; msSinceMount: number }): boolean {
  return windowFocused && msSinceMount >= 300;
}
