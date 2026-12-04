import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('encodes the entire icon path and rounds CSS pixels times device pixel ratio', async () => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, devicePixelRatio: 1.25 });
  const { fileIconUrl } = await import('./api');
  expect(fileIconUrl('/書類/A +#?%.pdf', 18)).toBe(
    'fileicon://localhost/%2F%E6%9B%B8%E9%A1%9E%2FA%20%2B%23%3F%25.pdf?size=23',
  );
});

it('clamps icon requests to 16–512 physical pixels', async () => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, devicePixelRatio: 2 });
  const { fileIconUrl } = await import('./api');
  expect(fileIconUrl('/one', 5)).toBe('fileicon://localhost/%2Fone?size=16');
  expect(fileIconUrl('/one', 300)).toBe('fileicon://localhost/%2Fone?size=512');
});

it('uses the fallback icon in the browser', async () => {
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  const { fileIconUrl } = await import('./api');
  expect(fileIconUrl('/one', 16)).toBeNull();
});
