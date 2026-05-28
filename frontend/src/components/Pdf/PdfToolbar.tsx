import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Code,
  Download,
  FileText,
  FileType,
  Maximize2,
  PanelLeft,
  ScanSearch,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { cn } from '@/lib/cn';

// 缩放硬边界，与 useDocumentStore.setZoom 的 clamp 范围保持一致。
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.1;

export function PdfToolbar() {
  const docs = useDocumentStore((s) => s.docs);
  const currentDocId = useDocumentStore((s) => s.currentDocId);
  const currentDoc = docs.find((d) => d.id === currentDocId);
  const currentPage = useDocumentStore((s) => s.currentPage);
  const zoom = useDocumentStore((s) => s.zoom);
  const setCurrentPage = useDocumentStore((s) => s.setCurrentPage);
  const setZoom = useDocumentStore((s) => s.setZoom);
  const setFitMode = useDocumentStore((s) => s.setFitMode);
  const fitMode = useDocumentStore((s) => s.fitMode);
  const removeDoc = useDocumentStore((s) => s.removeDoc);
  const viewMode = useDocumentStore((s) => s.viewMode);
  const setViewMode = useDocumentStore((s) => s.setViewMode);
  const thumbnailsOpen = useLayoutStore((s) => s.thumbnailsOpen);
  const toggleThumbnails = useLayoutStore((s) => s.toggleThumbnails);

  const totalPages = currentDoc?.pages ?? 0;
  const hasDoc = currentDoc !== undefined;

  // 页码输入采用「受控字符串 + 显式 commit」的方式，
  // 这样可以在 Enter / blur 时执行越界拒绝，而不会被 store 的 clamp 静默纠正。
  const [pageInput, setPageInput] = useState<string>(String(currentPage));
  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  function commitPageInput() {
    const n = Number(pageInput);
    // 拒绝非整数 / 越界输入；恢复显示为当前页并提示。
    if (!Number.isInteger(n) || n < 1 || n > totalPages) {
      setPageInput(String(currentPage));
      if (totalPages > 0) {
        toast.error(`页码需在 1 - ${totalPages} 之间`);
      }
      return;
    }
    setCurrentPage(n);
  }

  async function handleDelete() {
    if (!currentDocId || !currentDoc) return;
    // 删除是不可逆操作，弹原生 confirm 进行二次确认。
    const ok = window.confirm(`确定删除「${currentDoc.name}」？`);
    if (!ok) return;
    await removeDoc(currentDocId);
    const err = useDocumentStore.getState().error;
    if (err) {
      toast.error(err);
    } else {
      toast.success('已删除');
    }
  }

  return (
    <div className="flex h-11 items-center gap-2 border-b border-ink-100 bg-paper px-3">
      <IconButton
        title={thumbnailsOpen ? '隐藏缩略图' : '显示缩略图'}
        disabled={!hasDoc}
        onClick={toggleThumbnails}
        active={thumbnailsOpen}
      >
        <PanelLeft size={15} />
      </IconButton>

      <span className="mx-1 h-5 w-px bg-ink-100" />

      <div className="flex items-center gap-0.5 rounded-md border border-ink-100 p-0.5">
        <ViewModeBtn
          active={viewMode === 'pdf'}
          disabled={!hasDoc}
          onClick={() => setViewMode('pdf')}
          icon={<FileType size={13} />}
          label="PDF"
        />
        <ViewModeBtn
          active={viewMode === 'markdown'}
          disabled={!hasDoc}
          onClick={() => setViewMode('markdown')}
          icon={<FileText size={13} />}
          label="Markdown"
        />
        <ViewModeBtn
          active={viewMode === 'source'}
          disabled={!hasDoc}
          onClick={() => setViewMode('source')}
          icon={<Code size={13} />}
          label="Source"
        />
      </div>

      <span className="mx-1 h-5 w-px bg-ink-100" />

      <div className="flex items-center gap-1 rounded-md border border-ink-100 px-1 py-0.5">
        <IconButton
          onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
          disabled={!hasDoc || currentPage <= 1}
          title="Previous page"
        >
          <ChevronLeft size={15} />
        </IconButton>
        <input
          type="number"
          min={1}
          max={totalPages || 1}
          value={pageInput}
          disabled={!hasDoc}
          onChange={(e) => setPageInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitPageInput();
              (e.target as HTMLInputElement).blur();
            }
          }}
          onBlur={commitPageInput}
          className="h-7 w-10 rounded bg-transparent text-center text-sm tabular-nums text-ink-800 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40"
        />
        <span className="text-xs text-ink-400">/ {totalPages || '-'}</span>
        <IconButton
          onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
          disabled={!hasDoc || currentPage >= totalPages}
          title="Next page"
        >
          <ChevronRight size={15} />
        </IconButton>
      </div>

      <span className="mx-1 h-5 w-px bg-ink-100" />

      <div className="flex items-center gap-1 rounded-md border border-ink-100 px-1 py-0.5">
        <IconButton
          onClick={() => setZoom(zoom - ZOOM_STEP)}
          disabled={!hasDoc || zoom <= MIN_ZOOM}
          title="Zoom out"
        >
          <ZoomOut size={15} />
        </IconButton>
        <span className="w-12 text-center text-xs tabular-nums text-ink-600">
          {Math.round(zoom * 100)}%
        </span>
        <IconButton
          onClick={() => setZoom(zoom + ZOOM_STEP)}
          disabled={!hasDoc || zoom >= MAX_ZOOM}
          title="Zoom in"
        >
          <ZoomIn size={15} />
        </IconButton>
      </div>

      <div className="flex items-center gap-1">
        <FitButton
          active={fitMode === 'width'}
          disabled={!hasDoc}
          onClick={() => setFitMode('width')}
        >
          Fit Width
        </FitButton>
        <FitButton
          active={fitMode === 'page'}
          disabled={!hasDoc}
          onClick={() => setFitMode('page')}
        >
          Fit Page
        </FitButton>
      </div>

      <div className="ml-auto flex items-center gap-1 text-ink-500">
        <IconButton title="Find in document" disabled={!hasDoc}>
          <ScanSearch size={15} />
        </IconButton>
        <IconButton title="Download" disabled={!hasDoc}>
          <Download size={15} />
        </IconButton>
        <IconButton title="Fullscreen" disabled={!hasDoc}>
          <Maximize2 size={15} />
        </IconButton>
        <IconButton
          title="Delete document"
          disabled={!hasDoc}
          onClick={handleDelete}
        >
          <Trash2 size={15} />
        </IconButton>
      </div>
    </div>
  );
}

function IconButton({
  children,
  disabled,
  onClick,
  title,
  active,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  title?: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      className={cn(
        'grid h-7 w-7 place-items-center rounded text-ink-500 hover:bg-ink-100 hover:text-ink-700',
        active && 'bg-ink-100 text-ink-800',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-500',
      )}
    >
      {children}
    </button>
  );
}

function FitButton({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-7 rounded-md px-2 text-xs',
        active
          ? 'bg-ink-100 text-ink-800'
          : 'text-ink-500 hover:bg-ink-100 hover:text-ink-700',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-500',
      )}
    >
      {children}
    </button>
  );
}

function ViewModeBtn({
  active,
  disabled,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={`${label} 视图`}
      className={cn(
        'flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition',
        active
          ? 'bg-accent text-paper shadow-sm'
          : 'text-ink-500 hover:bg-ink-100 hover:text-ink-800',
        'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-500',
      )}
    >
      {icon}
      {label}
    </button>
  );
}
