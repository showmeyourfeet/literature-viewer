/**
 * 在 markdown 渲染视图里给「公式 / 表格 / 图片」块包一层 hover 浮窗，
 * 提供「跳到源码」（公式 / 表格 / 图片）+「复制图片本机路径」（仅图片）。
 *
 * 工作方式：
 * - MarkdownView 启动时扫描 markdown 源得到 ``BlockInfo[]``，按 kind 分桶 FIFO。
 * - 渲染对应 hast 节点时，FIFO 取出一个 BlockInfo，把它绑给一个 ``JumpableBlock``。
 *   该绑定只在第一次渲染时发生（用 ``useState`` lazy 初始化），之后稳定不变。
 * - 浮窗按钮调用 ``useDocumentStore.jumpToSource(startLine)``，SourceMdView
 *   会监听 ``sourceJumpLine`` 滚到对应行。
 */

import { useState } from 'react';
import { ArrowDownToLine, Copy, Check } from 'lucide-react';
import { toast } from 'sonner';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { getMarkdownImagePath } from '@/lib/api';
import type { BlockLocation } from '@/lib/markdownBlocks';
import { cn } from '@/lib/cn';

interface Props {
  block: BlockLocation | undefined;
  /** ``children`` 传被包裹的真实渲染节点。 */
  children: React.ReactNode;
  /** 用于布局：display 设成 inline-block / block 之类。 */
  className?: string;
  /** 当为 image 时由父组件提供：图片对应的 docId（用于本机路径查询）。 */
  docId?: string;
}

export function JumpableBlock({ block, children, className, docId }: Props) {
  const jumpToSource = useDocumentStore((s) => s.jumpToSource);
  const [pathCopied, setPathCopied] = useState(false);

  if (!block) {
    // 扫描没找到对应块（比如同行多张图但扫描漏一个）—— 透明降级，仍渲染原内容。
    return <>{children}</>;
  }

  function handleJump() {
    if (!block) return;
    jumpToSource(block.startLine);
  }

  async function handleCopyPath() {
    if (!block || !docId || !block.imageFilename) return;
    try {
      const absPath = await getMarkdownImagePath(docId, block.imageFilename);
      await navigator.clipboard.writeText(absPath);
      setPathCopied(true);
      toast.success('已复制图片本机路径');
      setTimeout(() => setPathCopied(false), 1500);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '复制路径失败');
    }
  }

  return (
    <span className={cn('group relative inline-block', className)}>
      {children}
      <span
        // 浮窗：默认隐形，hover 时浮出；定位在右上，避免遮挡公式 / 图片本身。
        className={cn(
          'pointer-events-none absolute right-1 top-1 z-20 flex items-center gap-1 rounded-md',
          'bg-paper px-1 py-0.5 text-[11px] text-ink-600 opacity-0 shadow-md ring-1 ring-ink-200',
          'transition-opacity group-hover:pointer-events-auto group-hover:opacity-100',
        )}
        // 用户经常滑到块外面才点按钮，给浮窗一个 4px 的悬停宽容区。
        onMouseEnter={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={handleJump}
          title={`跳到源码第 ${block.startLine} 行`}
          className="flex items-center gap-0.5 rounded px-1 hover:bg-ink-100 hover:text-ink-800"
        >
          <ArrowDownToLine size={11} />
          源码
        </button>
        {block.kind === 'image' && block.imageFilename && (
          <button
            type="button"
            onClick={handleCopyPath}
            title="复制图片在本机的绝对路径（用于丢给本地 AI 工具读图）"
            className="flex items-center gap-0.5 rounded px-1 hover:bg-ink-100 hover:text-ink-800"
          >
            {pathCopied ? <Check size={11} /> : <Copy size={11} />}
            路径
          </button>
        )}
      </span>
    </span>
  );
}
