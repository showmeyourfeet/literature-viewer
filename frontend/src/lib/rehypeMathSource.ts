/**
 * rehype 插件：把 KaTeX 渲染结果里的原始 LaTeX 源「贴」回包裹节点上，
 * 供「点击公式展开源码」交互（仿 Obsidian）使用。
 *
 * 必须在 ``rehype-katex`` **之后**运行：那时块级 / 行内公式已变成
 *   ``<span class="katex-display">…<annotation encoding="application/x-tex">LaTeX</annotation>…``
 *   ``<span class="katex">…<annotation …>LaTeX</annotation>…``
 * 我们取出 annotation 文本（KaTeX 的语义注释，即原始 LaTeX），写到该
 * 包裹节点的 ``data-math-source`` / ``data-math-display`` 属性上。
 *
 * 渲染端（``MarkdownView`` 的 ``span`` 覆写）读 ``node.properties`` 拿到这两个值，
 * 决定是否包一层 ``MathBlock``。
 */

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

export function rehypeMathSource() {
  return (tree: HastNode) => walk(tree, false);
}

function walk(node: HastNode, insideKatex: boolean): void {
  if (!node || typeof node !== 'object') return;

  let nextInside = insideKatex;
  if (node.type === 'element') {
    const cls = node.properties?.className;
    const classes = Array.isArray(cls) ? (cls as string[]) : [];
    const isDisplay = classes.includes('katex-display');
    const isKatex = classes.includes('katex');

    if (!insideKatex && (isDisplay || isKatex)) {
      const tex = findAnnotation(node);
      if (tex != null) {
        node.properties = node.properties ?? {};
        // 用 hast 规范的 camelCase data 键；react-markdown 会输出为
        // ``data-math-source`` / ``data-math-display`` DOM 属性，可安全透传。
        node.properties.dataMathSource = tex;
        node.properties.dataMathDisplay = isDisplay ? 'true' : 'false';
      }
      // 进入公式子树后，内层的 .katex（display 里嵌的）不再单独标记。
      nextInside = true;
    }
  }

  if (Array.isArray(node.children)) {
    for (const child of node.children) walk(child, nextInside);
  }
}

/** 递归找 ``<annotation encoding="application/x-tex">`` 的纯文本内容。 */
function findAnnotation(node: HastNode): string | null {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'element' && node.tagName === 'annotation') {
    return collectText(node);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findAnnotation(child);
      if (found != null) return found;
    }
  }
  return null;
}

function collectText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  if (Array.isArray(node.children)) return node.children.map(collectText).join('');
  return '';
}
