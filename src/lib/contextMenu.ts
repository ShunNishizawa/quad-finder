/**
 * ネイティブの右クリックメニュー（Tauri の Menu API）。
 * ブラウザでの確認時は何もしない。
 */
import { Menu, MenuItem, PredefinedMenuItem, Submenu, CheckMenuItem } from '@tauri-apps/api/menu';
import { isTauri } from './api';

export type MenuSpec =
  | '-'
  | { label: string; action?: () => void; enabled?: boolean; checked?: boolean; submenu?: MenuSpec[] };

type Built = MenuItem | PredefinedMenuItem | Submenu | CheckMenuItem;

async function build(items: MenuSpec[]): Promise<Built[]> {
  const out: Built[] = [];
  for (const it of items) {
    if (it === '-') out.push(await PredefinedMenuItem.new({ item: 'Separator' }));
    else if (it.submenu) out.push(await Submenu.new({ text: it.label, items: await build(it.submenu) }));
    else if (it.checked !== undefined)
      out.push(await CheckMenuItem.new({ text: it.label, checked: it.checked, enabled: it.enabled ?? true, action: it.action }));
    else out.push(await MenuItem.new({ text: it.label, enabled: it.enabled ?? true, action: it.action }));
  }
  return out;
}

export async function popupMenu(items: MenuSpec[]) {
  if (!isTauri) return;
  const menu = await Menu.new({ items: await build(items) });
  await menu.popup();
}
