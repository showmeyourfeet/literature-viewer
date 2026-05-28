import { useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { PdfToolbar } from './PdfToolbar';
import { PdfViewer } from './PdfViewer';
import { PdfThumbnails } from './PdfThumbnails';
import { TocSidebar } from './TocSidebar';
import { MarkdownView } from './MarkdownView';
import { SourceMdView } from './SourceMdView';
import { SelectionPopover } from './SelectionPopover';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { cn } from '@/lib/cn';

/**
 * 三个视图（PDF / Markdown / Source）**同时挂载**，用 ``display: none`` 切换。
 *
 * 这样切换后再切回去，原视图的 DOM、滚动位置、内部状态全部保留——你之前
 * 看到的「跳一下源码再回 markdown 要从头翻」就是因为旧实现条件渲染卸载了组件。
 *
 * 每个视图有独立的 ``overflow-auto`` 容器，scrollTop 互相独立。SelectionPopover
 * 只附着在 PDF 容器上（其它两个视图没有 PDF 文本层，不需要划词浮窗）。
 */
export function PdfPane() {
  const pdfContainerRef = useRef<HTMLDivElement>(null);
  const thumbnailsOpen = useLayoutStore((s) => s.thumbnailsOpen);
  const sidebarTab = useLayoutStore((s) => s.sidebarTab);
  const setSidebarTab = useLayoutStore((s) => s.setSidebarTab);
  const viewMode = useDocumentStore((s) => s.viewMode);
  // dragDepth 计数解决子节点 dragenter/dragleave 来回触发的闪烁问题。
  const [dragDepth, setDragDepth] = useState(0);
  const isDragging = dragDepth > 0;

  function isPdfDrag(e: DragEvent): boolean {
    if (!e.dataTransfer) return false;
    return Array.from(e.dataTransfer.items).some((it) => it.kind === 'file');
  }

  function onDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!isPdfDrag(e)) return;
    e.preventDefault();
    setDragDepth((d) => d + 1);
  }

  function onDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!isPdfDrag(e)) return;
    e.preventDefault();
    setDragDepth((d) => Math.max(0, d - 1));
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    if (!isPdfDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }

  async function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragDepth(0);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const pdfFile = files.find(
      (f) => f.type.includes('pdf') || f.name.toLowerCase().endsWith('.pdf'),
    );
    if (!pdfFile) {
      toast.error('请拖入 PDF 文件');
      return;
    }
    const meta = await useDocumentStore.getState().uploadDoc(pdfFile);
    if (meta) {
      toast.success(`已上传 ${meta.name}`);
    } else {
      toast.error(useDocumentStore.getState().error ?? '上传失败');
    }
  }

  return (
    <div className="flex h-full flex-col bg-ink-100/40">
      <PdfToolbar />
      <div className="flex min-h-0 flex-1">
        {thumbnailsOpen && (
          <div className="flex h-full">
            <div className="flex w-[40px] shrink-0 flex-col items-center gap-1 border-r border-ink-100 bg-ink-50/40 py-2">
              <SidebarTabBtn
                active={sidebarTab === 'thumbnails'}
                onClick={() => setSidebarTab('thumbnails')}
                title="缩略图"
              >
                缩略
              </SidebarTabBtn>
              <SidebarTabBtn
                active={sidebarTab === 'toc'}
                onClick={() => setSidebarTab('toc')}
                title="章节目录"
              >
                目录
              </SidebarTabBtn>
            </div>
            {sidebarTab === 'thumbnails' ? <PdfThumbnails /> : <TocSidebar />}
          </div>
        )}
        <div className="relative min-w-0 flex-1">
          {/* PDF 视图：附带划词浮窗 + 拖拽上传。 */}
          <div
            ref={pdfContainerRef}
            onDragEnter={onDragEnter}
            onDragLeave={onDragLeave}
            onDragOver={onDragOver}
            onDrop={onDrop}
            className={cn(
              'absolute inset-0 overflow-auto px-6 py-6',
              viewMode === 'pdf' ? 'block' : 'hidden',
              isDragging && 'outline outline-2 outline-offset-[-8px] outline-accent',
            )}
          >
            <PdfViewer />
            <SelectionPopover containerRef={pdfContainerRef} />
            {isDragging && (
              <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-lg bg-accent/10 backdrop-blur-[1px]">
                <div className="rounded-xl bg-paper px-4 py-2 text-sm font-medium text-accent shadow-popover">
                  松开以上传 PDF
                </div>
              </div>
            )}
          </div>

          {/* Markdown 渲染视图。 */}
          <div
            className={cn(
              'absolute inset-0 overflow-auto px-6 py-6',
              viewMode === 'markdown' ? 'block' : 'hidden',
            )}
          >
            <MarkdownView />
          </div>

          {/* 源码视图。 */}
          <div
            className={cn(
              'absolute inset-0 overflow-auto px-6 py-6',
              viewMode === 'source' ? 'block' : 'hidden',
            )}
          >
            <SourceMdView />
          </div>
        </div>
      </div>
    </div>
  );
}

function SidebarTabBtn({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'h-9 w-7 rounded-md text-[10px] font-medium transition',
        active ? 'bg-accent/10 text-accent' : 'text-ink-500 hover:bg-ink-100 hover:text-ink-800',
      )}
    >
      {children}
    </button>
  );
}
