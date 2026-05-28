import { useEffect, useMemo, useRef } from 'react';
import { Document, Page } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { getDocumentFileUrl } from '@/lib/api';
// 副作用 import：注册 pdfjs worker。必须在 <Document> 渲染之前。
import '@/lib/pdfWorker';

type FitMode = 'width' | 'page' | 'custom';

/**
 * 三种 fit 模式下的基础页宽（CSS px）。
 *
 * - `width`：填满父容器的常用阅读宽度（约 IEEE 双栏的可视宽度）
 * - `page`：整页缩略，让一页能落在视口里
 * - `custom`：用户自定义比例的中间值，再叠加 zoom 倍率
 *
 * 实际宽度 = 基础宽 × `useDocumentStore.zoom`。
 */
const BASE_WIDTH: Record<FitMode, number> = {
  width: 860,
  page: 600,
  custom: 760,
};

export function PdfViewer() {
  const docs = useDocumentStore((s) => s.docs);
  const currentDocId = useDocumentStore((s) => s.currentDocId);
  const totalPages = useDocumentStore((s) => s.totalPages);
  const zoom = useDocumentStore((s) => s.zoom);
  const fitMode = useDocumentStore((s) => s.fitMode);
  const currentPage = useDocumentStore((s) => s.currentPage);
  const setTotalPages = useDocumentStore((s) => s.setTotalPages);
  const setCurrentPage = useDocumentStore((s) => s.setCurrentPage);

  const currentDoc = docs.find((d) => d.id === currentDocId);

  // 把 `file` 包成稳定引用，避免父组件每次重渲染都让 react-pdf 重新拉文件。
  // 仅在 currentDocId 变化时重新生成。
  const fileObj = useMemo(
    () => (currentDocId ? { url: getDocumentFileUrl(currentDocId) } : null),
    [currentDocId],
  );

  // 程序化滚动期间冻结 IntersectionObserver 的回写，避免「点跳转 → store 更新 →
  // 滚动开始 → 中途经过的页触发 IO → store 又变 → 又开始新滚动」这种来回拉锯。
  // 用 ref 而不是 state，避免改它造成额外渲染。
  const programmaticScrollRef = useRef(false);
  // 监听到的 IO 事件先缓存到这里，等一帧再 flush 到 store，做软防抖。
  const lastReportedPageRef = useRef<number>(0);

  // 当 store.currentPage 变化（来源：toolbar 翻页 / 跳转输入）时，
  // 把对应的 <Page> DOM 元素滚到容器顶部。
  useEffect(() => {
    if (!currentDocId || totalPages <= 0) return;
    const el = document.querySelector<HTMLElement>(
      `[data-page-anchor="${currentDocId}:${currentPage}"]`,
    );
    if (!el) return;

    // 找 PdfPane 那个 overflow-auto 的滚动容器：沿 ancestor 链向上找第一个
    // 计算样式 overflowY 是 auto/scroll 的元素。比 scrollIntoView 更可控，
    // 不会被 Allotment / body 等不该滚的父级抢走。
    let scrollEl: HTMLElement | null = el.parentElement;
    while (scrollEl) {
      const oy = window.getComputedStyle(scrollEl).overflowY;
      if (oy === 'auto' || oy === 'scroll') break;
      scrollEl = scrollEl.parentElement;
    }
    if (!scrollEl) return;

    const elTop = el.getBoundingClientRect().top;
    const scrollTop = scrollEl.getBoundingClientRect().top;
    const offset = elTop - scrollTop;
    // 已经接近顶部就不滚，避免抖动。
    if (Math.abs(offset) < 8) return;

    programmaticScrollRef.current = true;
    scrollEl.scrollTo({
      top: scrollEl.scrollTop + offset - 8, // 留 8px 顶部呼吸空间
      behavior: 'smooth',
    });
    const tid = window.setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 700);
    return () => window.clearTimeout(tid);
  }, [currentPage, currentDocId, totalPages]);

  if (!currentDocId || !fileObj) {
    return <EmptyState />;
  }

  function handleLoadSuccess({ numPages }: { numPages: number }) {
    setTotalPages(numPages);
  }

  function reportVisible(page: number) {
    if (programmaticScrollRef.current) return;
    if (lastReportedPageRef.current === page) return;
    lastReportedPageRef.current = page;
    setCurrentPage(page);
  }

  const baseWidth = BASE_WIDTH[fitMode];
  const pageWidth = baseWidth * zoom;

  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-col items-center">
      <Document
        file={fileObj}
        onLoadSuccess={handleLoadSuccess}
        loading={<div className="py-12 text-sm text-ink-500">正在加载 PDF…</div>}
        error={<div className="py-12 text-sm text-rose-500">PDF 加载失败</div>}
        className="flex flex-col gap-3"
      >
        {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
          <PageWrapper
            key={`${currentDocId}:${p}`}
            docId={currentDocId}
            page={p}
            width={pageWidth}
            onVisible={() => reportVisible(p)}
          />
        ))}
      </Document>
      {currentDoc ? (
        <div className="py-3 text-xs text-ink-400">{currentDoc.title ?? currentDoc.name}</div>
      ) : null}
    </div>
  );
}

interface PageWrapperProps {
  docId: string;
  page: number;
  width: number;
  onVisible: () => void;
}

/**
 * 单页容器：渲染一页 + 通过 IntersectionObserver 把可见性回调给父组件，
 * 由父组件写入 `useDocumentStore.currentPage`。
 *
 * 阈值取 0.5：当一页有过半进入视口才认为是“当前页”，避免相邻两页快速来回切换。
 *
 * `data-page-anchor` 给反向滚动（toolbar 翻页跳转）用。
 */
function PageWrapper({ docId, page, width, onVisible }: PageWrapperProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio >= 0.5) {
            onVisible();
          }
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [onVisible]);

  return (
    <div
      ref={ref}
      data-page={page}
      data-page-anchor={`${docId}:${page}`}
      className="overflow-hidden rounded-md bg-paper shadow-sheet ring-1 ring-ink-100"
    >
      <Page
        pageNumber={page}
        width={width}
        renderTextLayer
        renderAnnotationLayer={false}
      />
    </div>
  );
}

function EmptyState() {
  return (
    <div className="mx-auto flex h-full max-w-[520px] flex-col items-center justify-center gap-2 py-24 text-center">
      <div className="text-sm font-medium text-ink-700">尚未选择 PDF</div>
      <p className="text-xs leading-relaxed text-ink-500">
        从顶部上传一份 PDF，或在左侧历史面板中选择一篇已存在的文档。
      </p>
    </div>
  );
}
