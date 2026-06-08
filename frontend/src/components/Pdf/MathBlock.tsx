/**
 * 公式「点击显示原始 LaTeX」交互（仿 Obsidian），行内 / 块级公式通用。
 *
 * - 默认只渲染 KaTeX 公式。
 * - 点击公式：在公式**上方**展开原始 LaTeX 源（来自 KaTeX annotation，
 *   由 ``rehypeMathSource`` 贴到节点的 ``data-math-source`` 上）。
 * - 再次点击 / 点到公式之外：收起，只剩渲染后的公式。
 *
 * 块级（display）公式：源码块占整行展开在公式上方。
 * 行内（inline）公式：源码以浮层形式悬浮在公式上方，不挤动正文排版。
 *
 * 拿不到源码（``source`` 为空）时透明降级，仍渲染原公式且无点击行为。
 */

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

interface Props {
  /** 原始 LaTeX 源码；为空时不启用展开交互。 */
  source: string | undefined;
  /** 是否块级公式（``katex-display``）。 */
  display: boolean;
  /** 被包裹的 KaTeX 渲染节点。 */
  children: React.ReactNode;
}

export function MathBlock({ source, display, children }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocPointerDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocPointerDown);
    return () => document.removeEventListener('mousedown', onDocPointerDown);
  }, [open]);

  if (!source) {
    return <>{children}</>;
  }

  const toggle = () => setOpen((o) => !o);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpen((o) => !o);
    }
  };

  // -- 行内公式：相对定位 + 浮层源码，避免撑动正文行高 --
  if (!display) {
    return (
      <span ref={ref as React.RefObject<HTMLSpanElement>} className="relative inline-block">
        {open && (
          <span
            className={cn(
              'absolute bottom-full left-0 z-30 mb-1 max-w-[80vw] whitespace-pre-wrap break-words',
              'rounded-md px-2 py-1 text-left font-mono text-[12px] leading-5 text-ink-700',
              'bg-paper shadow-popover ring-1 ring-accent/30',
            )}
          >
            {source}
          </span>
        )}
        <span
          role="button"
          tabIndex={0}
          onClick={toggle}
          onKeyDown={onKey}
          title="点击显示 / 隐藏 LaTeX 源码"
          className={cn(
            'cursor-pointer rounded transition-colors',
            open ? 'bg-accent/10' : 'hover:bg-accent/10',
          )}
        >
          {children}
        </span>
      </span>
    );
  }

  // -- 块级公式：源码块整行展开在公式上方 --
  return (
    <span ref={ref as React.RefObject<HTMLSpanElement>} className="block">
      {open && (
        <span
          className={cn(
            'mb-1 block whitespace-pre-wrap break-words rounded-md px-3 py-2 text-left',
            'font-mono text-[12.5px] leading-6 text-ink-700',
            'bg-accent/10 ring-1 ring-accent/20',
          )}
        >
          {source}
        </span>
      )}
      <span
        role="button"
        tabIndex={0}
        onClick={toggle}
        onKeyDown={onKey}
        title="点击显示 / 隐藏 LaTeX 源码"
        className={cn(
          'block cursor-pointer rounded-md transition-colors',
          open ? 'bg-accent/5' : 'hover:bg-accent/5',
        )}
      >
        {children}
      </span>
    </span>
  );
}
