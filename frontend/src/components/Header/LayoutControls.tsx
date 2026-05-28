import { ArrowLeftRight, Columns2, Rows2, RotateCcw } from 'lucide-react';
import { useLayoutStore } from '@/stores/useLayoutStore';
import { cn } from '@/lib/cn';

export function LayoutControls() {
  const orientation = useLayoutStore((s) => s.orientation);
  const swapped = useLayoutStore((s) => s.swapped);
  const toggleOrientation = useLayoutStore((s) => s.toggleOrientation);
  const toggleSwap = useLayoutStore((s) => s.toggleSwap);
  const reset = useLayoutStore((s) => s.reset);

  return (
    <div className="flex items-center gap-1 rounded-lg border border-ink-100 bg-paper p-1">
      <SegmentButton
        active={orientation === 'horizontal'}
        onClick={() => orientation !== 'horizontal' && toggleOrientation()}
        title="左右分屏 (Ctrl/Cmd+\)"
      >
        <Columns2 size={15} />
        <span>左右</span>
      </SegmentButton>
      <SegmentButton
        active={orientation === 'vertical'}
        onClick={() => orientation !== 'vertical' && toggleOrientation()}
        title="上下分屏 (Ctrl/Cmd+\)"
      >
        <Rows2 size={15} />
        <span>上下</span>
      </SegmentButton>

      <span className="mx-1 h-5 w-px bg-ink-100" />

      <button
        type="button"
        onClick={toggleSwap}
        title="对调 PDF 与 Chat 位置 (Ctrl/Cmd+Shift+X)"
        className={cn(
          'flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium',
          swapped
            ? 'bg-accent/10 text-accent'
            : 'text-ink-600 hover:bg-ink-100',
        )}
      >
        <ArrowLeftRight size={15} />
        对调
      </button>

      <button
        type="button"
        onClick={reset}
        title="重置比例"
        className="grid h-7 w-7 place-items-center rounded-md text-ink-500 hover:bg-ink-100 hover:text-ink-700"
      >
        <RotateCcw size={14} />
      </button>
    </div>
  );
}

function SegmentButton({
  active,
  onClick,
  children,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition',
        active
          ? 'bg-accent text-paper shadow-sm'
          : 'text-ink-600 hover:bg-ink-100',
      )}
    >
      {children}
    </button>
  );
}
