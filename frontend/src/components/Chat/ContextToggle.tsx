import { AlertTriangle, FileText, FolderGit2, Highlighter, Layers, Slash } from 'lucide-react';
import { useChatStore } from '@/stores/useChatStore';
import { cn } from '@/lib/cn';
import type { ContextMode } from '@/types';

const FULL_WARNING = '全文模式：token 超限会自动截断为当前页 ±2 页';

const OPTIONS: Array<{
  id: ContextMode;
  label: string;
  icon: React.ReactNode;
  hint: string;
  warning?: string;
}> = [
  { id: 'page', label: '当前页', icon: <FileText size={13} />, hint: '只用当前可视页面作为上下文' },
  { id: 'selection', label: '选中', icon: <Highlighter size={13} />, hint: '只用最近选中的文本' },
  {
    id: 'full',
    label: '全文',
    icon: <Layers size={13} />,
    hint: '把整篇论文作为上下文（v2 走 RAG）',
    warning: FULL_WARNING,
  },
  { id: 'none', label: '无', icon: <Slash size={13} />, hint: '不附加任何论文内容' },
];

export function ContextToggle() {
  const contextMode = useChatStore((s) => s.contextMode);
  const setContextMode = useChatStore((s) => s.setContextMode);
  const selection = useChatStore((s) => s.selection);
  const repoSlots = useChatStore((s) => s.repoSlots);
  const repoContextEnabled = useChatStore((s) => s.repoContextEnabled);
  const setRepoContextEnabled = useChatStore((s) => s.setRepoContextEnabled);

  // 「代码仓库」开关：未附加任何来源时置灰禁用；附加后自动亮起，可手动取消。
  const repoFileCount = repoSlots.reduce((n, s) => n + s.files.length, 0);
  const repoDisabled = repoSlots.length === 0;
  const repoActive = repoSlots.length > 0 && repoContextEnabled;
  const repoHint = repoDisabled
    ? '先通过「+」菜单附加本地文件或仓库'
    : repoActive
      ? `已附加 ${repoSlots.length} 个来源 / ${repoFileCount} 个文件；点击取消选用（改发占位说明，不发内容）`
      : '当前未发送仓库内容（占位模式）；点击重新启用';

  return (
    <div className="flex items-center gap-1 rounded-lg border border-ink-100 bg-paper p-0.5">
      {OPTIONS.map((o) => {
        const disabled = o.id === 'selection' && !selection;
        return (
          <button
            key={o.id}
            type="button"
            disabled={disabled}
            onClick={() => setContextMode(o.id)}
            title={o.hint}
            className={cn(
              'flex h-7 items-center gap-1 rounded-md px-2 text-xs transition active:scale-95',
              contextMode === o.id
                ? 'bg-gradient-to-br from-accent to-accent-600 text-paper shadow-[0_2px_8px_rgb(var(--accent)/0.3)]'
                : 'text-ink-600 hover:bg-ink-100',
              disabled && 'cursor-not-allowed opacity-40 hover:bg-transparent',
            )}
          >
            {o.icon}
            {o.label}
            {o.warning && (
              <span title={o.warning} aria-label={o.warning} className="inline-flex">
                <AlertTriangle size={12} className="text-amber-500" />
              </span>
            )}
          </button>
        );
      })}

      {/* 分隔线：左边是论文上下文单选，右边是独立的「代码仓库」叠加开关。 */}
      <span className="mx-0.5 h-4 w-px shrink-0 bg-ink-100" aria-hidden />

      <button
        type="button"
        disabled={repoDisabled}
        onClick={() => setRepoContextEnabled(!repoContextEnabled)}
        title={repoHint}
        className={cn(
          'flex h-7 items-center gap-1 rounded-md px-2 text-xs transition active:scale-95',
          repoActive
            ? 'bg-gradient-to-br from-accent to-accent-600 text-paper shadow-[0_2px_8px_rgb(var(--accent)/0.3)]'
            : 'text-ink-600 hover:bg-ink-100',
          repoDisabled && 'cursor-not-allowed opacity-40 hover:bg-transparent',
        )}
      >
        <FolderGit2 size={13} />
        代码仓库
      </button>
    </div>
  );
}
