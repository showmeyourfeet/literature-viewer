/**
 * Markdown 章节目录解析器。
 *
 * id 用 GitHub Slugger（与 rehype-slug 同源），渲染端 ``rehype-slug`` 会给每个
 * heading 自动加上一模一样的 id；点击 TOC 直接 ``getElementById`` 命中即可。
 *
 * 跳过 ```` ``` ```` 围栏代码块，避免误把代码里的 ``# comment`` 当成标题。
 */

import GithubSlugger from 'github-slugger';

export interface TocItem {
  /** 1..6，对应 h1..h6 */
  level: number;
  /** 标题原文（已 trim，去 markdown inline；展示用） */
  text: string;
  /** rehype-slug 的 id（与渲染端一致） */
  id: string;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

export function parseToc(md: string): TocItem[] {
  if (!md) return [];
  const slugger = new GithubSlugger();
  const lines = md.split('\n');
  const out: TocItem[] = [];
  let fence: '```' | '~~~' | null = null;

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (fence === null) {
      if (line.startsWith('```')) {
        fence = '```';
        continue;
      }
      if (line.startsWith('~~~')) {
        fence = '~~~';
        continue;
      }
    } else {
      if (line.startsWith(fence)) fence = null;
      continue;
    }

    const m = HEADING_RE.exec(line);
    if (!m) continue;
    const text = cleanText(m[2]);
    out.push({
      level: m[1].length,
      text,
      // slug() 内部计数器保证同名 heading 拿到不同 id，与 rehype-slug 行为一致。
      id: slugger.slug(text),
    });
  }
  return out;
}

function cleanText(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/\[(.+?)\]\([^)]*\)/g, '$1')
    .trim();
}
