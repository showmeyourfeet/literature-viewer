/**
 * 章节目录侧栏：解析 ``paper.md`` 的 heading 列表，点击跳转到 markdown 视图
 * 对应章节。
 *
 * 行为：
 * - 自动加载当前文档的 markdown，没生成时显示引导文案。
 * - 点击条目 → ``setViewMode('markdown')`` + ``scrollIntoView`` 到 ``#heading-N``。
 *   切换 viewMode 后 markdown DOM 才存在，这里用 ``requestAnimationFrame`` 等
 *   一帧再滚，避免在旧 PDF DOM 上找不到锚点。
 */

import { useEffect, useState } from 'react';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { getMarkdown, ApiError } from '@/lib/api';
import { parseToc, type TocItem } from '@/lib/markdownToc';
import { cn } from '@/lib/cn';

export function TocSidebar() {
  const docId = useDocumentStore((s) => s.currentDocId);
  const viewMode = useDocumentStore((s) => s.viewMode);
  const setViewMode = useDocumentStore((s) => s.setViewMode);

  const [toc, setToc] = useState<TocItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!docId) {
      setToc(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setError(null);
    getMarkdown(docId)
      .then((md) => {
        if (cancelled) return;
        setToc(parseToc(md));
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
    <div className="flex h-full w-[260px] shrink-0 flex-col overflow-y-auto border-r border-ink-100 bg-ink-50/40 px-3 py-3">
      {error && (
        <div className="rounded-md border border-ink-200 bg-paper px-2 py-2 text-[12px] leading-5 text-ink-500">
          {error}
        </div>
      )}
      {!error && (toc?.length ?? 0) === 0 && toc !== null && (
        <div className="rounded-md border border-ink-200 bg-paper px-2 py-2 text-[12px] text-ink-500">
          这篇 markdown 没有 heading。
        </div>
      )}
      {!error && toc && toc.length > 0 && (
        <ul className="space-y-0.5 text-[13px] leading-5">
          {toc.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => handleJump(item.id)}
                className={cn(
                  'block w-full truncate rounded px-2 py-1 text-left text-ink-600 hover:bg-ink-100 hover:text-ink-800',
                )}
                title={item.text}
                style={{ paddingLeft: 8 + (item.level - 1) * 12 }}
              >
                {item.text || '（未命名章节）'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function scrollToHeading(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  // 找最近的可滚动祖先并手动 scrollTo，与 PdfViewer 的反向滚动逻辑保持一致。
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
