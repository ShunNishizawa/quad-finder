import { expect, it } from 'vitest';
import { shouldCommitOnBlur } from './renameInput';

it('keeps editing when the window loses focus', () => {
  expect(shouldCommitOnBlur({ windowFocused: false, msSinceMount: 1000 })).toBe(false);
});

it('keeps editing during the initial focus grace period', () => {
  expect(shouldCommitOnBlur({ windowFocused: true, msSinceMount: 0 })).toBe(false);
  expect(shouldCommitOnBlur({ windowFocused: true, msSinceMount: 299 })).toBe(false);
});

it('commits when focus moves within the window after the grace period', () => {
  expect(shouldCommitOnBlur({ windowFocused: true, msSinceMount: 300 })).toBe(true);
});
