/**
 * Markdown 章节目录解析器。
 *
 * 输出两种形态：
 * - 扁平 ``TocItem[]``：保持文档原序，给跳转 / 搜索用。
 * - 树形 ``TocNode[]``：父子关系按 ``level`` 聚合，给可折叠的 TOC 渲染用。
 *
 * id 用 GitHub Slugger（与 rehype-slug 同源），渲染端 ``rehype-slug`` 给每个
 * heading 自动加上一模一样的 id；点击 TOC 直接 ``getElementById`` 命中即可。
 *
 * 跳过 ```` ``` ```` / ``~~~`` 围栏代码块，避免误把代码里的 ``# comment`` 当成标题。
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

export interface TocNode extends TocItem {
  children: TocNode[];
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

/**
 * 把扁平 TOC 按 level 升降序聚合成树。
 *
 * 规则：每条目挂到「最近一个 level 比它小」的祖先下；找不到祖先就作为顶级条目。
 * 这样能容忍真实论文 markdown 里少见但合法的「跳级」（比如直接出现 h3 而没有 h2），
 * 也能容忍同 level 之间穿插更深 level 的项。
 */
export function buildTocTree(items: TocItem[]): TocNode[] {
  const roots: TocNode[] = [];
  // 维护当前活跃父链：栈顶到栈底的 level 严格递增（即更深的在栈顶）
  const stack: TocNode[] = [];

  for (const it of items) {
    const node: TocNode = { ...it, children: [] };
    // 弹出所有 level >= 当前 level 的栈顶（它们不可能是当前的祖先）
    while (stack.length > 0 && stack[stack.length - 1].level >= node.level) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
  }
  return roots;
}

/** 轻量去除 markdown inline 标记，仅用于 TOC 列表展示。 */
function cleanText(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/\[(.+?)\]\([^)]*\)/g, '$1')
    .trim();
}
