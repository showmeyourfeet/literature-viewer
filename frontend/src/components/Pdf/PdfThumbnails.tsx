/**
 * PDF 缩略图侧栏：每页一张缩略图，点击 → 跳转到对应页。
 *
 * 实现要点：
 * - 复用最外层的 ``<Document>`` 缓存（react-pdf 内部按 file URL 去重），同一份
 *   PDF 不会被重复下载；但每张 ``<Page>`` 仍会单独栅格化，有渲染成本。
 * - 缩略图本身也用 ``<Document>`` 包了一次：``react-pdf`` 要求 ``<Page>`` 必须
 *   在 ``<Document>`` 子树里。两个 ``<Document>`` 共用 url 但是各自管理生命周期，
 *   关闭侧栏后会被卸载、释放 worker 资源。
 * - 当前页加蓝色边框；切换 currentPage 时自动滚到可见区。
 */

import { useEffect, useMemo, useRef } from 'react';
import { Document, Page } from 'react-pdf';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { getDocumentFileUrl } from '@/lib/api';
import { cn } from '@/lib/cn';
// pdfjs worker 已由 PdfViewer 副作用 import 注册；这里再 import 一次幂等。
import '@/lib/pdfWorker';

const THUMB_WIDTH = 88; // 缩略图渲染宽度（px）

export function PdfThumbnails() {
  const currentDocId = useDocumentStore((s) => s.currentDocId);
  const totalPages = useDocumentStore((s) => s.totalPages);
  const currentPage = useDocumentStore((s) => s.currentPage);
  const setCurrentPage = useDocumentStore((s) => s.setCurrentPage);

  const fileObj = useMemo(
    () => (currentDocId ? { url: getDocumentFileUrl(currentDocId) } : null),
    [currentDocId],
  );

  // 当前页变化时把 active 缩略图滚到容器可见区。
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!currentDocId || !currentPage) return;
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-thumb="${currentDocId}:${currentPage}"]`,
    );
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [currentPage, currentDocId]);

  if (!fileObj || totalPages <= 0) {
    return (
      <div className="flex h-full w-[108px] shrink-0 items-center justify-center border-r border-ink-100 bg-ink-50/40 text-[11px] text-ink-400">
        无缩略图
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      className="flex h-full w-[108px] shrink-0 flex-col gap-2 overflow-y-auto border-r border-ink-100 bg-ink-50/40 px-2 py-3"
    >
      <Document
        file={fileObj}
        // 缩略图加载失败 / 加载中：保持容器空着即可，不必再放一份占位文案。
        loading={null}
        error={null}
      >
        {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => {
          const active = p === currentPage;
          return (
            <button
              key={p}
              type="button"
              onClick={() => setCurrentPage(p)}
              data-thumb={`${currentDocId}:${p}`}
              className={cn(
                'flex flex-col items-center gap-1 rounded-md p-1 transition',
                active ? 'bg-accent/10 ring-2 ring-accent' : 'hover:bg-ink-100',
              )}
              title={`第 ${p} 页`}
            >
              <div className="overflow-hidden rounded bg-paper shadow-sm ring-1 ring-ink-100">
                <Page
                  pageNumber={p}
                  width={THUMB_WIDTH}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                />
              </div>
              <span
                className={cn(
                  'text-[10px] tabular-nums',
                  active ? 'font-semibold text-accent' : 'text-ink-500',
                )}
              >
                {p}
              </span>
            </button>
          );
        })}
      </Document>
    </div>
  );
}
