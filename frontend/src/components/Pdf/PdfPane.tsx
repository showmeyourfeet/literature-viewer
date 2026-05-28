import { useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';
import { PdfToolbar } from './PdfToolbar';
import { PdfViewer } from './PdfViewer';
import { PdfThumbnails } from './PdfThumbnails';
import { TocSidebar } from './TocSidebar';
import { MarkdownView } from './MarkdownView';
import { SelectionPopover } from './SelectionPopover';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { cn } from '@/lib/cn';

export function PdfPane() {
  const containerRef = useRef<HTMLDivElement>(null);
  const thumbnailsOpen = useLayoutStore((s) => s.thumbnailsOpen);
  const sidebarTab = useLayoutStore((s) => s.sidebarTab);
  const setSidebarTab = useLayoutStore((s) => s.setSidebarTab);
  const viewMode = useDocumentStore((s) => s.viewMode);
  // dragDepth 计数解决子节点 dragenter/dragleave 来回触发的闪烁问题。
  const [dragDepth, setDragDepth] = useState(0);
  const isDragging = dragDepth > 0;

  function isPdfDrag(e: DragEvent): boolean {
    // 拖拽过程中 file.type 在某些浏览器为空，items 里会有 kind === 'file'。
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
        <div
          ref={containerRef}
          onDragEnter={onDragEnter}
          onDragLeave={onDragLeave}
          onDragOver={onDragOver}
          onDrop={onDrop}
          className={cn(
            'relative min-w-0 flex-1 overflow-auto px-6 py-6',
            isDragging && 'outline outline-2 outline-offset-[-8px] outline-accent',
          )}
        >
          {viewMode === 'pdf' ? <PdfViewer /> : <MarkdownView />}
          <SelectionPopover containerRef={containerRef} />
          {isDragging && (
            <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-lg bg-accent/10 backdrop-blur-[1px]">
              <div className="rounded-xl bg-paper px-4 py-2 text-sm font-medium text-accent shadow-popover">
                松开以上传 PDF
              </div>
            </div>
          )}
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
