export type ThemeId =
  | 'paper'
  | 'solar-light'
  | 'sepia'
  | 'solar-dark'
  | 'slate'
  | 'nord';

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  mode: 'light' | 'dark';
  description: string;
  /** Preview swatches: [bg, surface, text, accent] */
  swatches: [string, string, string, string];
}

export const THEMES: ThemeMeta[] = [
  {
    id: 'paper',
    name: 'Paper',
    mode: 'light',
    description: '默认纸张白，搭配钢蓝强调色。',
    swatches: ['#f7f7f5', '#fdfdfb', '#1d1d1f', '#3a5ccc'],
  },
  {
    id: 'solar-light',
    name: 'Solarized Light',
    mode: 'light',
    description: 'Ethan Schoonover 经典暖米黄，长时间阅读最舒服。',
    swatches: ['#f7f0d5', '#fdf6e3', '#073642', '#268bd2'],
  },
  {
    id: 'sepia',
    name: 'Sepia',
    mode: 'light',
    description: '深棕暖色，类似 Kindle 纸感。',
    swatches: ['#ebdec6', '#f2e6cf', '#37291b', '#9e5b23'],
  },
  {
    id: 'solar-dark',
    name: 'Solarized Dark',
    mode: 'dark',
    description: 'Solarized 暗色面板，蓝绿背景。',
    swatches: ['#002b36', '#073642', '#eee8d5', '#268bd2'],
  },
  {
    id: 'slate',
    name: 'Slate Dark',
    mode: 'dark',
    description: '现代极简深灰，靛蓝强调。',
    swatches: ['#0c0d0e', '#18191b', '#ecf0f4', '#818cf8'],
  },
  {
    id: 'nord',
    name: 'Nord',
    mode: 'dark',
    description: '北欧寒色深蓝灰，搭配 Frost 蓝。',
    swatches: ['#242933', '#2e3440', '#eceff4', '#88c0d0'],
  },
];

/** 当前主题是否暗色。给需要挑配色的第三方渲染器用（代码高亮 / mermaid）。 */
export function isDarkTheme(id: ThemeId): boolean {
  return (THEMES.find((t) => t.id === id) ?? THEMES[0]).mode === 'dark';
}

const THEME_CLASS_RE = /\btheme-\S+/g;

export function applyTheme(id: ThemeId) {
  const meta = THEMES.find((t) => t.id === id) ?? THEMES[0];
  const root = document.documentElement;
  root.className = root.className.replace(THEME_CLASS_RE, '').trim();
  root.classList.add(`theme-${meta.id}`);
  root.classList.toggle('dark', meta.mode === 'dark');
}
