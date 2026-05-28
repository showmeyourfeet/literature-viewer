/**
 * 扫描 markdown 源码，构建「公式 / 表格 / 图片 → 源码行号」的查找表。
 *
 * 设计：以**内容指纹**（不是出现顺序）为 key 索引，渲染端用 hast 节点抠出
 * 同样的指纹来反查行号。这样无论 React 挂载顺序、StrictMode 双调用等
 * 时序问题，都能正确定位。
 *
 * 三种指纹：
 *   - math：去空白后的 LaTeX 源（公式块内字符序列）
 *   - table：表头行去空白 + 数据行数（足够区分一篇论文里的多张表）
 *   - image：图片文件 basename
 */

export type BlockKind = 'math' | 'table' | 'image';

export interface BlockLocation {
  kind: BlockKind;
  /** 1-based 起始行号（用于 SourceMdView 的 [data-line] 锚点） */
  startLine: number;
  /** 1-based 结束行号（含） */
  endLine: number;
  /** 仅 image 用：MinerU 相对路径里抠出的 basename（带扩展名） */
  imageFilename?: string;
}

export interface BlockIndex {
  /** key = 公式 LaTeX 源的归一化字符串 */
  math: Map<string, BlockLocation>;
  /** key = 表头行归一化文本 + ``::`` + 数据行数 */
  table: Map<string, BlockLocation>;
  /** key = 图片 basename */
  image: Map<string, BlockLocation>;
  /** 同一指纹首次未命中时的兜底：扁平按出现顺序的位置数组 */
  flat: BlockLocation[];
}

const FENCE_RE = /^(```|~~~)/;
const MATH_FENCE_RE = /^\$\$\s*$/;
const HTML_TABLE_OPEN_RE = /<table[\s>]/i;
const HTML_TABLE_CLOSE_RE = /<\/table>/i;
const MD_TABLE_ROW_RE = /^\s*\|.*\|/;
const MD_TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const IMG_RE = /!\[[^\]]*\]\(([^)]+)\)/g;

export function buildBlockIndex(md: string): BlockIndex {
  const idx: BlockIndex = {
    math: new Map(),
    table: new Map(),
    image: new Map(),
    flat: [],
  };
  if (!md) return idx;

  const lines = md.split('\n');
  let i = 0;
  let codeFence: string | null = null;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();

    // -- 普通代码围栏：跳过整段 --
    if (codeFence === null) {
      const m = FENCE_RE.exec(line);
      if (m) {
        codeFence = m[1];
        i += 1;
        continue;
      }
    } else {
      if (line.startsWith(codeFence)) codeFence = null;
      i += 1;
      continue;
    }

    // -- 块级公式 $$...$$ --
    if (MATH_FENCE_RE.test(line)) {
      const start = i;
      let j = i + 1;
      const buf: string[] = [];
      while (j < lines.length && !MATH_FENCE_RE.test(lines[j].trimEnd())) {
        buf.push(lines[j]);
        j += 1;
      }
      const loc: BlockLocation = {
        kind: 'math',
        startLine: start + 1,
        endLine: Math.min(j, lines.length - 1) + 1,
      };
      const key = normalizeMath(buf.join('\n'));
      // 同 key 取首个出现位置；极少见的同 LaTeX 重复块用 flat 兜底
      if (!idx.math.has(key)) idx.math.set(key, loc);
      idx.flat.push(loc);
      i = j + 1;
      continue;
    }

    // -- HTML 表格 --
    if (HTML_TABLE_OPEN_RE.test(line)) {
      const start = i;
      let j = i;
      const rowsBuf: string[] = [];
      while (j < lines.length && !HTML_TABLE_CLOSE_RE.test(lines[j])) {
        rowsBuf.push(lines[j]);
        j += 1;
      }
      const loc: BlockLocation = {
        kind: 'table',
        startLine: start + 1,
        endLine: Math.min(j, lines.length - 1) + 1,
      };
      const key = normalizeHtmlTable(rowsBuf.join('\n'));
      if (key && !idx.table.has(key)) idx.table.set(key, loc);
      idx.flat.push(loc);
      i = j + 1;
      continue;
    }

    // -- markdown 表格 --
    if (MD_TABLE_ROW_RE.test(line) && i + 1 < lines.length && MD_TABLE_SEP_RE.test(lines[i + 1])) {
      const start = i;
      let j = i + 2;
      while (j < lines.length && MD_TABLE_ROW_RE.test(lines[j])) j += 1;
      const loc: BlockLocation = { kind: 'table', startLine: start + 1, endLine: j };
      const key = normalizeMdTable(lines[i], j - i - 2 /* 数据行数 */);
      if (key && !idx.table.has(key)) idx.table.set(key, loc);
      idx.flat.push(loc);
      i = j;
      continue;
    }

    // -- 图片 --
    let m: RegExpExecArray | null;
    IMG_RE.lastIndex = 0;
    while ((m = IMG_RE.exec(line)) !== null) {
      const filename = extractImageFilename(m[1]);
      if (!filename) continue;
      const loc: BlockLocation = {
        kind: 'image',
        startLine: i + 1,
        endLine: i + 1,
        imageFilename: filename,
      };
      if (!idx.image.has(filename)) idx.image.set(filename, loc);
      idx.flat.push(loc);
    }

    i += 1;
  }
  return idx;
}

/** 归一化 LaTeX：去 ``\tag{...}`` 标号、压缩空白，作为查表 key。 */
export function normalizeMath(s: string): string {
  return s
    .replace(/\\tag\s*\{[^}]*\}/g, '') // \tag{1}、\tag{eq:foo} 等
    .replace(/\\label\s*\{[^}]*\}/g, '')
    .replace(/\s+/g, '') // 全部去空白：渲染端拿到的可能跨行换过格式
    .trim();
}

/** HTML 表指纹：拼接所有 ``<td>`` / ``<th>`` 内的文字（去标签 / 空白）。 */
function normalizeHtmlTable(html: string): string | null {
  // 抠所有单元格文字
  const cells = Array.from(html.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi))
    .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (cells.length === 0) return null;
  // 取前 8 个单元格（足够区分），加总数防止前缀同名误匹
  return `${cells.slice(0, 8).join('|')}::${cells.length}`;
}

/** markdown 表指纹：表头行去空白 + 数据行数。 */
function normalizeMdTable(headerLine: string, bodyRowCount: number): string | null {
  const cells = headerLine
    .split('|')
    .map((c) => c.trim())
    .filter(Boolean);
  if (cells.length === 0) return null;
  return `${cells.join('|')}::${bodyRowCount}`;
}

function extractImageFilename(src: string): string | undefined {
  if (!src) return undefined;
  const cleaned = src.trim().replace(/^\.?\//, '');
  const lastSlash = cleaned.lastIndexOf('/');
  return lastSlash >= 0 ? cleaned.slice(lastSlash + 1) : cleaned;
}
