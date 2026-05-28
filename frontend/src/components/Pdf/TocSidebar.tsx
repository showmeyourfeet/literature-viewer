/**
 * 章节目录侧栏：解析 ``paper.md`` 的 heading 列表，点击跳转到 markdown 视图
 * 对应章节；父级章节可折叠子级。
 *
 * 视觉层级：
 *   level 1 → 论文标题：14px 加粗，最暗的颜色，无缩进
 *   level 2 → Abstract / 1 / 2 / Acknowledgments / References / 附录章节：13px 半粗
 *   level 3 → 3.1 / 3.2：12.5px 常规，缩进一格
 *   level 4+ → 12px 浅灰，再缩进一格
 *
 * 折叠状态保存在组件内部 state，按 ``docId + node.id`` 索引；切文档不串。
 *
 * 行为：
 * - 点击文字 → 跳转章节（自动切到 markdown 视图）。
 * - 点击行首三角 → 折叠 / 展开子级；只有有子级的节点才显示三角。
 * - 默认全展开。
 */

import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { getMarkdown, ApiError } from '@/lib/api';
import { buildTocTree, parseToc, type TocNode } from '@/lib/markdownToc';
import { cn } from '@/lib/cn';

export function TocSidebar() {
  const docId = useDocumentStore((s) => s.currentDocId);
  const viewMode = useDocumentStore((s) => s.viewMode);
  const setViewMode = useDocumentStore((s) => s.setViewMode);

  const [tree, setTree] = useState<TocNode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 折叠节点 id 集合；不在集合 = 展开（默认）。 */
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!docId) {
      setTree(null);
      setError(null);
      setCollapsed(new Set());
      return;
    }
    let cancelled = false;
    setError(null);
    setCollapsed(new Set());
    getMarkdown(docId)
      .then((md) => {
        if (cancelled) return;
        setTree(buildTocTree(parseToc(md)));
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(
          e instanceof ApiError && e.status === 404
            ? 'Markdown 尚未生成，请在「设置 → 文档解析」配置 MinerU Token 后重新解析。'
            : e instanceof Error
              ? e.message
              : '加载目录失败',
        );
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  function toggleCollapse(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleJump(id: string) {
    if (viewMode !== 'markdown') {
      setViewMode('markdown');
      // markdown 视图首次挂载需要一帧；用 rAF 链等待 DOM 就绪。
      requestAnimationFrame(() => requestAnimationFrame(() => scrollToHeading(id)));
    } else {
      scrollToHeading(id);
    }
  }

  if (!docId) return null;

  return (
    <div className="flex h-full w-[260px] shrink-0 flex-col overflow-y-auto border-r border-ink-100 bg-ink-50/40 px-2 py-2">
      {error && (
        <div className="rounded-md border border-ink-200 bg-paper px-2 py-2 text-[12px] leading-5 text-ink-500">
          {error}
        </div>
      )}
      {!error && (tree?.length ?? 0) === 0 && tree !== null && (
        <div className="rounded-md border border-ink-200 bg-paper px-2 py-2 text-[12px] text-ink-500">
          这篇 markdown 没有 heading。
        </div>
      )}
      {!error && tree && tree.length > 0 && (
        <ul className="space-y-px">
          {tree.map((node) => (
            <TocNodeRow
              key={node.id}
              node={node}
              collapsed={collapsed}
              onToggle={toggleCollapse}
              onJump={handleJump}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

interface RowProps {
  node: TocNode;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onJump: (id: string) => void;
}

function TocNodeRow({ node, collapsed, onToggle, onJump }: RowProps) {
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(node.id);

  return (
    <li>
      <div
        className={cn(
          'group flex items-center gap-1 rounded px-1.5 py-1 hover:bg-ink-100',
          // 视觉层级：字号 / 字重 / 颜色按 level 派生
          LEVEL_TEXT_CLASS[Math.min(node.level, 4) as 1 | 2 | 3 | 4],
        )}
        // 缩进按 level 递增，level 1 不缩，level 2 起每级 +12px
        style={{ paddingLeft: 4 + Math.max(0, node.level - 1) * 12 }}
      >
        {/* 折叠三角：占位宽度固定，没有子级时不渲染图标但保留宽度，保证文字对齐 */}
        <button
          type="button"
          onClick={() => hasChildren && onToggle(node.id)}
          aria-label={hasChildren ? (isCollapsed ? '展开' : '折叠') : undefined}
          className={cn(
            'grid h-4 w-4 shrink-0 place-items-center rounded text-ink-400',
            hasChildren ? 'cursor-pointer hover:bg-ink-200 hover:text-ink-700' : 'invisible',
          )}
        >
          <ChevronRight
            size={11}
            className={cn('transition-transform', !isCollapsed && 'rotate-90')}
          />
        </button>
        <button
          type="button"
          onClick={() => onJump(node.id)}
          className="min-w-0 flex-1 truncate text-left"
          title={node.text}
        >
          {node.text || '（未命名章节）'}
        </button>
      </div>
      {hasChildren && !isCollapsed && (
        <ul className="space-y-px">
          {node.children.map((child) => (
            <TocNodeRow
              key={child.id}
              node={child}
              collapsed={collapsed}
              onToggle={onToggle}
              onJump={onJump}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** 不同 heading level 的字号 / 字重 / 颜色映射。 */
const LEVEL_TEXT_CLASS: Record<1 | 2 | 3 | 4, string> = {
  1: 'text-[14px] font-semibold text-ink-900',
  2: 'text-[13px] font-medium text-ink-800',
  3: 'text-[12.5px] text-ink-700',
  4: 'text-[12px] text-ink-500',
};

function scrollToHeading(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  let scrollEl: HTMLElement | null = el.parentElement;
  while (scrollEl) {
    const oy = window.getComputedStyle(scrollEl).overflowY;
    if (oy === 'auto' || oy === 'scroll') break;
    scrollEl = scrollEl.parentElement;
  }
  if (!scrollEl) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const elTop = el.getBoundingClientRect().top;
  const scrollTop = scrollEl.getBoundingClientRect().top;
  scrollEl.scrollTo({
    top: scrollEl.scrollTop + (elTop - scrollTop) - 12,
    behavior: 'smooth',
  });
}
