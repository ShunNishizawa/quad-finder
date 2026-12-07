import { useEffect, useRef, useState, type ReactNode } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { loadDevToolApps } from '../lib/actions';
import { useStore } from '../lib/store';
import { api, fileSrc, isTauri } from '../lib/api';
import { ACCENTS, GRADIENTS, wallpaperBackground, type Appearance, type ThemeMode } from '../lib/appearance';
import { DEV_TOOL_LABELS } from '../lib/devTools';
import { Icon } from './Icons';

const THEMES: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: '自動' },
  { id: 'light', label: 'ライト' },
  { id: 'dark', label: 'ダーク' },
];

export function SettingsPanel() {
  const a = useStore((s) => s.appearance);
  const { setAppearance: set, resetAppearance, setSettingsOpen } = useStore.getState();
  const fileInput = useRef<HTMLInputElement>(null);

  /** 背景を選んだとき、パネルが不透明のままだと隙間にしか見えないので自動で透かす */
  const setWallpaper = (patch: Partial<Appearance>) => {
    const extra: Partial<Appearance> =
      patch.wallpaper && patch.wallpaper !== 'none' && a.panelOpacity > 0.9
        ? { panelOpacity: 0.62, panelBlur: true }
        : patch.wallpaper === 'none' && !a.windowTransparent
          ? { panelOpacity: 1 }
          : {};
    set({ ...patch, ...extra });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSettingsOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setSettingsOpen]);

  const chooseImage = async () => {
    if (!isTauri) {
      fileInput.current?.click();
      return;
    }
    const p = await openDialog({
      multiple: false,
      directory: false,
      defaultPath: '/System/Library/Desktop Pictures',
      filters: [{ name: '画像', extensions: ['png', 'jpg', 'jpeg', 'heic', 'webp', 'gif', 'tif', 'tiff'] }],
    });
    if (typeof p === 'string') {
      await api.allowAsset(p).catch(() => {});
      setWallpaper({ wallpaper: 'image', wallpaperImage: p });
    }
  };

  const imageSrc = a.wallpaperImage
    ? a.wallpaperImage.startsWith('data:') ? a.wallpaperImage : fileSrc(a.wallpaperImage)
    : null;

  return (
    <div className="settings-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setSettingsOpen(false)}>
      <div className="settings" role="dialog" aria-label="設定">
        <header className="settings-head">
          <h2>設定</h2>
          <button className="settings-close" onClick={() => setSettingsOpen(false)} title="閉じる (esc)">
            <Icon name="close" size={12} />
          </button>
        </header>

        <div className="settings-scroll">
          <DevelopmentSettings />

          <Section title="モード">
            <div className="theme-cards">
              {THEMES.map((t) => (
                <button key={t.id} className={`theme-card ${a.theme === t.id ? 'on' : ''}`} onClick={() => set({ theme: t.id })}>
                  <span className={`theme-thumb ${t.id}`}>
                    <i className="tt-side" />
                    <i className="tt-main" />
                  </span>
                  {t.label}
                </button>
              ))}
            </div>
          </Section>

          <Section title="アクセントカラー">
            <div className="swatches">
              {ACCENTS.map((c) => (
                <button
                  key={c.color}
                  className={`swatch ${a.accent.toLowerCase() === c.color ? 'on' : ''}`}
                  style={{ background: c.color }}
                  title={c.name}
                  onClick={() => set({ accent: c.color })}
                />
              ))}
              <label
                className={`swatch custom ${ACCENTS.some((c) => c.color === a.accent.toLowerCase()) ? '' : 'on'}`}
                title="カスタム"
                style={{ background: ACCENTS.some((c) => c.color === a.accent.toLowerCase()) ? undefined : a.accent }}
              >
                <input type="color" value={a.accent} onChange={(e) => set({ accent: e.target.value })} />
              </label>
            </div>
          </Section>

          <Section title="背景">
            <div className="wp-grid">
              <WpTile label="なし" on={a.wallpaper === 'none'} onClick={() => setWallpaper({ wallpaper: 'none' })} bg="none" plain />
              {GRADIENTS.map((g) => (
                <WpTile
                  key={g.id}
                  label={g.name}
                  bg={g.css}
                  on={a.wallpaper === 'gradient' && a.wallpaperGradient === g.id}
                  onClick={() => setWallpaper({ wallpaper: 'gradient', wallpaperGradient: g.id })}
                />
              ))}
              <label className={`wp-tile ${a.wallpaper === 'color' ? 'on' : ''}`} title="単色">
                <span className="wp-thumb" style={{ background: a.wallpaperColor }} />
                <span className="wp-label">単色…</span>
                <input
                  type="color"
                  value={a.wallpaperColor}
                  onClick={() => setWallpaper({ wallpaper: 'color' })}
                  onChange={(e) => setWallpaper({ wallpaper: 'color', wallpaperColor: e.target.value })}
                />
              </label>
              <WpTile
                label="画像…"
                bg={imageSrc ? wallpaperBackground({ ...a, wallpaper: 'image' }, imageSrc) : 'none'}
                on={a.wallpaper === 'image'}
                plain={!imageSrc}
                onClick={() => void chooseImage()}
              />
            </div>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const r = new FileReader();
                r.onload = () => setWallpaper({ wallpaper: 'image', wallpaperImage: String(r.result) });
                r.readAsDataURL(f);
              }}
            />
            {a.wallpaper !== 'none' && (
              <>
                <Slider label="背景の濃さ" value={a.wallpaperOpacity} min={0.1} max={1} onChange={(v) => set({ wallpaperOpacity: v })} />
                <Slider label="背景のぼかし" value={a.wallpaperBlur} min={0} max={40} step={1} unit="px" onChange={(v) => set({ wallpaperBlur: v })} />
              </>
            )}
            <Slider label="一覧・サイドバーの不透明度" value={a.panelOpacity} min={0.15} max={1} onChange={(v) => set({ panelOpacity: v })} />
            <Toggle
              label="一覧の後ろをすりガラス状にぼかす"
              checked={a.panelBlur}
              disabled={a.panelOpacity >= 1}
              onChange={(v) => set({ panelBlur: v })}
            />
            <p className="settings-note">
              不透明度を下げるほど、ファイル一覧の後ろに背景が見えます（背景を選ぶと自動で 62% になります）。
            </p>
          </Section>

          <Section title="ウインドウの透過">
            <Toggle label="ウインドウを透過してデスクトップを見せる" checked={a.windowTransparent} onChange={(v) => set({ windowTransparent: v })} />
            {a.windowTransparent && (
              <>
                <Slider label="背景の不透明度" value={a.windowOpacity} min={0} max={1} onChange={(v) => set({ windowOpacity: v })} />
                <Toggle label="デスクトップをぼかす（macOSのすりガラス効果）" checked={a.vibrancy} onChange={(v) => set({ vibrancy: v })} />
              </>
            )}
            <p className="settings-note">
              パネルの不透明度も下げると、より透けて見えます。透過にはmacOSの非公開APIを使うため、Mac App Storeでは配布できません。
            </p>
          </Section>
        </div>

        <footer className="settings-foot">
          <button onClick={resetAppearance}>外観を初期設定に戻す</button>
          <button className="primary" onClick={() => setSettingsOpen(false)}>完了</button>
        </footer>
      </div>
    </div>
  );
}

function DevelopmentSettings() {
  const selected = useStore((s) => s.devTools);
  const setDevTool = useStore((s) => s.setDevTool);
  const showGitStatus = useStore((s) => s.showGitStatus);
  const setShowGitStatus = useStore((s) => s.setShowGitStatus);
  const [installed, setInstalled] = useState<Awaited<ReturnType<typeof loadDevToolApps>> | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let disposed = false;
    void loadDevToolApps().then((apps) => {
      if (!disposed) setInstalled(apps);
    }).catch(() => {
      if (!disposed) setLoadError(true);
    });
    return () => { disposed = true; };
  }, []);

  return (
    <Section title="開発">
      {(['terminal', 'editor'] as const).map((tool) => {
        const apps = installed?.[tool] ?? [];
        const current = selected[tool];
        const available = apps.find((app) => app.path === current?.path);
        let placeholder = '読み込み中…';
        if (loadError) placeholder = 'アプリを取得できませんでした';
        else if (installed) {
          if (current && !available) placeholder = `${current.name}（見つかりません）`;
          else placeholder = apps.length ? '選択してください' : 'インストール済みのアプリがありません';
        }
        return (
          <label className="setting-row dev-tool-row" key={tool}>
            <span>{DEV_TOOL_LABELS[tool]}</span>
            <select value={available?.path ?? ''} disabled={!apps.length} onChange={(e) => {
              const app = apps.find((candidate) => candidate.path === e.target.value);
              if (app) setDevTool(tool, app);
            }}>
              <option value="" disabled>{placeholder}</option>
              {apps.map((app) => <option key={app.path} value={app.path}>{app.name}</option>)}
            </select>
          </label>
        );
      })}
      <Toggle label="Git の状態を表示" checked={showGitStatus} onChange={setShowGitStatus} />
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function WpTile({ label, bg, on, onClick, plain }: { label: string; bg: string; on: boolean; onClick: () => void; plain?: boolean }) {
  return (
    <button className={`wp-tile ${on ? 'on' : ''}`} onClick={onClick} title={label}>
      <span className={`wp-thumb ${plain ? 'plain' : ''}`} style={{ background: bg }} />
      <span className="wp-label">{label}</span>
    </button>
  );
}

function Slider({ label, value, min, max, step = 0.01, unit = '%', onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: '%' | 'px';
  onChange: (v: number) => void;
}) {
  return (
    <label className="setting-row">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="setting-value">{unit === '%' ? `${Math.round(value * 100)}%` : `${value}px`}</span>
    </label>
  );
}

function Toggle({ label, checked, onChange, disabled }: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`setting-row toggle-row ${disabled ? 'disabled' : ''}`}>
      <span>{label}</span>
      <input type="checkbox" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

