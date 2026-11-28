/** 外観（テーマ・アクセントカラー・壁紙・透過）の定義と適用 */
import { useEffect, useState } from 'react';
import { getCurrentWindow, Effect, EffectState } from '@tauri-apps/api/window';
import { api, isTauri } from './api';

export type ThemeMode = 'system' | 'light' | 'dark';
export type WallpaperKind = 'none' | 'color' | 'gradient' | 'image';

export interface Appearance {
  theme: ThemeMode;
  accent: string;
  wallpaper: WallpaperKind;
  wallpaperColor: string;
  wallpaperGradient: string;
  /** 画像のパス（ブラウザ確認時は data URL） */
  wallpaperImage: string | null;
  wallpaperOpacity: number; // 0〜1
  wallpaperBlur: number; // px
  panelOpacity: number; // パネル（サイドバー・ペイン等）の不透明度 0.2〜1
  panelBlur: boolean; // パネル越しの背景をぼかす
  windowTransparent: boolean; // ウインドウ自体を透過
  windowOpacity: number; // 透過時のウインドウ背景の不透明度 0〜1
  vibrancy: boolean; // デスクトップをすりガラス状にぼかす（macOSのvibrancy）
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'system',
  accent: '#0a7aff',
  wallpaper: 'none',
  wallpaperColor: '#2f5d8a',
  wallpaperGradient: 'aurora',
  wallpaperImage: null,
  wallpaperOpacity: 1,
  wallpaperBlur: 0,
  panelOpacity: 1,
  panelBlur: true,
  windowTransparent: false,
  windowOpacity: 0.6,
  vibrancy: true,
};

/** macOSのアクセントカラーに近いプリセット */
export const ACCENTS: { name: string; color: string }[] = [
  { name: 'ブルー', color: '#0a7aff' },
  { name: 'パープル', color: '#a550a7' },
  { name: 'ピンク', color: '#f74f9e' },
  { name: 'レッド', color: '#ff5257' },
  { name: 'オレンジ', color: '#f7821b' },
  { name: 'イエロー', color: '#e6b300' },
  { name: 'グリーン', color: '#62ba46' },
  { name: 'グラファイト', color: '#8c8c8c' },
];

export const GRADIENTS: { id: string; name: string; css: string }[] = [
  { id: 'aurora', name: 'オーロラ', css: 'linear-gradient(135deg, #1e3c72 0%, #2a5298 45%, #6dd5ed 100%)' },
  { id: 'sunset', name: '夕焼け', css: 'linear-gradient(160deg, #ff9a8b 0%, #ff6a88 55%, #ff99ac 100%)' },
  { id: 'lavender', name: 'ラベンダー', css: 'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)' },
  { id: 'mint', name: 'ミント', css: 'linear-gradient(135deg, #d4fc79 0%, #96e6a1 100%)' },
  { id: 'ocean', name: '深海', css: 'linear-gradient(160deg, #0f2027 0%, #203a43 50%, #2c5364 100%)' },
  { id: 'sand', name: '砂丘', css: 'linear-gradient(135deg, #fdfcfb 0%, #e2d1c3 100%)' },
  { id: 'peach', name: 'ピーチ', css: 'linear-gradient(180deg, #f6d365 0%, #fda085 100%)' },
  { id: 'night', name: '夜空', css: 'radial-gradient(ellipse at top, #3b2667 0%, #1a1033 55%, #0b0716 100%)' },
];

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 選択行の色：明るいアクセント（イエロー等）は白文字が読めるよう暗くする */
function selectionColor(hex: string, dark: boolean): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const k = lum > 0.6 ? 0.68 : lum > 0.45 ? 0.82 : dark ? 0.85 : 0.92;
  return `rgb(${Math.round(r * k)} ${Math.round(g * k)} ${Math.round(b * k)})`;
}

export function wallpaperBackground(a: Appearance, src?: string | null): string {
  switch (a.wallpaper) {
    case 'color':
      return a.wallpaperColor;
    case 'gradient':
      return GRADIENTS.find((g) => g.id === a.wallpaperGradient)?.css ?? GRADIENTS[0].css;
    case 'image':
      return src ? `center / cover no-repeat url("${src}")` : 'none';
    default:
      return 'none';
  }
}

/** 初回描画前にテーマだけ当てておく（白く光るのを防ぐ） */
export function bootstrapTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem('quadfinder-workspace') ?? '{}');
    const mode: ThemeMode = saved?.state?.appearance?.theme ?? 'system';
    const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch {
    /* 無視 */
  }
}

/** 外観設定をCSS変数とネイティブウインドウに反映する */
export function useApplyAppearance(a: Appearance) {
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const f = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);

  const dark = a.theme === 'dark' || (a.theme === 'system' && systemDark);

  useEffect(() => {
    const r = document.documentElement;
    r.dataset.theme = dark ? 'dark' : 'light';
    const [R, G, B] = hexToRgb(a.accent);
    r.style.setProperty('--accent', a.accent);
    r.style.setProperty('--accent-rgb', `${R} ${G} ${B}`);
    r.style.setProperty('--sel', selectionColor(a.accent, dark));
    r.style.setProperty('--panel-alpha', String(a.panelOpacity));
    r.style.setProperty('--panel-backdrop', a.panelBlur && a.panelOpacity < 1 ? 'blur(24px) saturate(1.6)' : 'none');
    r.style.setProperty('--window-alpha', String(a.windowTransparent ? a.windowOpacity : 1));
  }, [a, dark]);

  // ネイティブ部分（メニュー・すりガラス）もテーマに合わせる
  useEffect(() => {
    if (!isTauri) return;
    void getCurrentWindow().setTheme(a.theme === 'system' ? null : a.theme).catch(() => {});
  }, [a.theme]);

  useEffect(() => {
    if (!isTauri) return;
    const w = getCurrentWindow();
    const p = a.windowTransparent && a.vibrancy
      ? w.setEffects({ effects: [Effect.UnderWindowBackground], state: EffectState.FollowsWindowActiveState })
      : w.clearEffects();
    void p.catch(() => {});
  }, [a.windowTransparent, a.vibrancy]);

  // 保存済みの壁紙画像を読めるようにする
  useEffect(() => {
    if (isTauri && a.wallpaper === 'image' && a.wallpaperImage && !a.wallpaperImage.startsWith('data:')) {
      void api.allowAsset(a.wallpaperImage).catch(() => {});
    }
  }, [a.wallpaper, a.wallpaperImage]);

  return dark;
}
