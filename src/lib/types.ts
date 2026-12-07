export interface Tag {
  name: string;
  /** 0=なし 1=グレイ 2=グリーン 3=パープル 4=ブルー 5=イエロー 6=レッド 7=オレンジ */
  color: number;
}

export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
  isPackage: boolean;
  isSymlink: boolean;
  isHidden: boolean;
  size: number;
  modified: number | null;
  created: number | null;
  ext: string;
  tags: Tag[];
}

export interface Loc {
  name: string;
  path: string;
  icon: string;
}

export interface AppRef {
  name: string;
  path: string;
}

export interface AppInfo extends AppRef {
  is_default: boolean;
}

export interface SidebarData {
  home: string;
  userName: string;
  favorites: Loc[];
  icloud: string | null;
  volumes: Loc[];
}

export interface OpenTarget {
  dir: string;
  select: string[];
}

export interface TextPreview {
  text: string;
  truncated: boolean;
  binary: boolean;
}

/** Finder標準タグ（日本語環境の名前） */
export const FINDER_TAGS: Tag[] = [
  { name: 'レッド', color: 6 },
  { name: 'オレンジ', color: 7 },
  { name: 'イエロー', color: 5 },
  { name: 'グリーン', color: 2 },
  { name: 'ブルー', color: 4 },
  { name: 'パープル', color: 3 },
  { name: 'グレイ', color: 1 },
];

export const TAG_COLORS: Record<number, string> = {
  0: 'transparent',
  1: '#8e8e93',
  2: '#34c759',
  3: '#af52de',
  4: '#0a84ff',
  5: '#ffcc00',
  6: '#ff3b30',
  7: '#ff9500',
};
