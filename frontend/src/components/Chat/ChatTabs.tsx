/**
 * ChatTabs：同一篇文档下的多对话 tab 条。
 *
 * 行为参照浏览器 tab strip：
 * - 单击切换激活；中键关闭；右端 + 新建。
 * - 关闭按钮在 hover 时显示；激活 tab 始终显示。
 * - 永远至少保留一条 tab：删完最后一条会自动重建空对话。
 *
 * 标题是非交互的（自动派生于首条 user 消息）；如果以后想支持双击重命名，
 * 把 ``onDoubleClick`` 接到 ``renameThread`` 即可，store action 已就绪。
 */

import { Plus, X } from 'lucide-react';
import { useChatStore } from '@/stores/useChatStore';
import { cn } from '@/lib/cn';

interface Props {
  docId: string;
}

export function ChatTabs({ docId }: Props) {
  const threads = useChatStore((s) => s.threadsByDoc[docId] ?? []);
  const activeId = useChatStore((s) => s.activeThreadByDoc[docId]);
  const setActive = useChatStore((s) => s.setActiveThread);
  const newThread = useChatStore((s) => s.newThread);
  const closeThread = useChatStore((s) => s.closeThread);

  return (
    <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-ink-100 bg-paper px-2">
      {threads.map((t) => {
        const active = t.id === activeId;
        return (
          <div
            key={t.id}
            onClick={() => setActive(docId, t.id)}
            // 中键关闭：参考浏览器 tab。
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                closeThread(docId, t.id);
              }
            }}
            title={t.title}
            className={cn(
              'group flex h-7 min-w-0 max-w-[180px] cursor-pointer items-center gap-1 rounded-md px-2 text-xs',
              active
                ? 'bg-accent/10 text-accent'
                : 'text-ink-600 hover:bg-ink-100',
            )}
          >
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                closeThread(docId, t.id);
              }}
              className={cn(
                'grid h-4 w-4 place-items-center rounded-sm text-ink-400 hover:bg-ink-200 hover:text-ink-700',
                active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
              )}
              aria-label="关闭对话"
            >
              <X size={11} />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => newThread(docId)}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-ink-500 hover:bg-ink-100 hover:text-ink-800"
        title="新建对话"
      >
        <Plus size={14} />
      </button>
    </div>
  );
}
