import { Bot, Check, Copy, Pencil, PictureInPicture2, RotateCcw, User, X } from 'lucide-react';
import type { ChatMessage } from '@/types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { cn } from '@/lib/cn';
import { useState } from 'react';
import { useChatStore } from '@/stores/useChatStore';
import { usePopoutStore } from '@/stores/usePopoutStore';

export function MessageBubble({
  message,
  docId,
  threadId,
}: {
  message: ChatMessage;
  docId: string;
  threadId: string;
}) {
  const isUser = message.role === 'user';
  const isError = message.status === 'error';
  const isStreaming = message.status === 'streaming';
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  const busy = useChatStore((s) => s.isStreaming);
  const regenerate = useChatStore((s) => s.regenerate);
  const editAndResend = useChatStore((s) => s.editAndResend);
  const togglePopout = usePopoutStore((s) => s.toggle);
  const popped = usePopoutStore((s) => s.cards.some((c) => c.messageId === message.id));

  function startEdit() {
    setDraft(message.content);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setDraft(message.content);
  }

  function saveEdit() {
    const next = draft.trim();
    // 无改动且无图片时直接退出，避免无谓重发。
    if (next === message.content.trim()) {
      setEditing(false);
      return;
    }
    if (!next && !message.images?.length) return;
    setEditing(false);
    void editAndResend(docId, threadId, message.id, next);
  }

  return (
    <div
      className={cn(
        'group flex gap-3 px-5 py-4 lv-fade-in-up',
        isUser ? 'bg-transparent' : 'bg-ink-50/60',
        // 错误态：整条气泡套红色环 + 浅红底，让视觉一眼识别。
        isError && 'rounded-md bg-rose-50/40 ring-1 ring-rose-300/60',
        // 已弹出为悬浮窗：左侧高亮一条，提示该回答正在悬浮对照。
        popped && !isError && 'rounded-md ring-1 ring-accent/30',
      )}
    >
      <div
        className={cn(
          'grid h-7 w-7 shrink-0 place-items-center rounded-lg text-xs shadow-sm',
          isUser
            ? 'bg-gradient-to-br from-accent to-accent-600 text-paper'
            : isError
              ? 'border border-rose-300 bg-rose-50 text-rose-600'
              : 'border border-ink-200 bg-paper text-ink-700',
        )}
      >
        {isUser ? <User size={14} /> : <Bot size={14} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2 text-[11px] uppercase tracking-wide text-ink-400">
          <span className={cn('font-medium', isError && 'text-rose-600')}>
            {isUser ? 'You' : 'Assistant'}
          </span>
          {isError && (
            <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">
              error
            </span>
          )}
          {message.contextMode && (
            <span className="rounded-full bg-ink-100 px-1.5 py-0.5 text-[10px] text-ink-500">
              {labelForContext(message.contextMode)}
              {message.pageRef ? ` · p.${message.pageRef}` : ''}
            </span>
          )}
        </div>
        {message.selectionRef && (
          <blockquote className="mb-2 border-l-2 border-accent/50 bg-accent/5 px-3 py-1.5 text-[12px] italic text-ink-600">
            {message.selectionRef.length > 220
              ? message.selectionRef.slice(0, 220) + '…'
              : message.selectionRef}
          </blockquote>
        )}
        {message.images && message.images.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {message.images.map((src, idx) => (
              <a
                key={idx}
                href={src}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-lg border border-ink-200 bg-ink-50 transition hover:ring-2 hover:ring-accent/40"
              >
                <img
                  src={src}
                  alt=""
                  className="max-h-44 max-w-[220px] object-cover"
                />
              </a>
            ))}
          </div>
        )}
        {/* Codex 思考摘要：流式中默认展开，结束后默认折叠（用 key 让 details 重置 open 态）。 */}
        {!isUser && message.reasoning && message.reasoning.trim() && (
          <details
            key={isStreaming ? 'thinking-open' : 'thinking-done'}
            open={isStreaming}
            className="mb-2 rounded-md border-l-2 border-ink-200 bg-ink-50/60 px-3 py-1.5"
          >
            <summary className="cursor-pointer select-none text-[11px] font-medium uppercase tracking-wide text-ink-400">
              思考过程
            </summary>
            <div className="mt-1.5 whitespace-pre-wrap break-words text-[12.5px] leading-6 text-ink-500">
              {message.reasoning}
            </div>
          </details>
        )}
        {editing ? (
          <div className="lv-fade-in-up">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  saveEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelEdit();
                }
              }}
              autoFocus
              rows={Math.min(10, Math.max(2, draft.split('\n').length))}
              className="w-full resize-y rounded-lg border border-ink-200 bg-paper px-3 py-2 text-[14px] leading-6 text-ink-800 outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
            />
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={saveEdit}
                disabled={busy}
                className={cn(
                  'flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-paper transition hover:bg-accent-600',
                  busy && 'opacity-40',
                )}
              >
                <Check size={12} />
                发送
              </button>
              <button
                type="button"
                onClick={cancelEdit}
                className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] text-ink-500 hover:bg-ink-100 hover:text-ink-700"
              >
                <X size={12} />
                取消
              </button>
              <span className="ml-auto text-[11px] text-ink-400">Ctrl+Enter 发送 · Esc 取消</span>
            </div>
          </div>
        ) : (
          <div className="relative">
            <MarkdownRenderer content={message.content} />
            {/* 流式中：在 assistant 气泡末尾追加一个脉冲光标，提示正在写入 */}
            {isStreaming && !isUser && (
              <span
                aria-hidden
                className="ml-0.5 inline-block h-3.5 w-[3px] -mb-[2px] animate-pulse bg-ink-500 align-baseline"
              />
            )}
          </div>
        )}
        {!editing && (
          <div className="mt-2 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
            <BubbleAction
              onClick={() => {
                if (!message.content) return;
                navigator.clipboard.writeText(message.content);
                setCopied(true);
                setTimeout(() => setCopied(false), 1000);
              }}
            >
              <Copy size={12} />
              {copied ? 'Copied' : 'Copy'}
            </BubbleAction>
            {isUser && (
              <BubbleAction onClick={startEdit} disabled={busy} title="修改并重新发送">
                <Pencil size={12} />
                Edit
              </BubbleAction>
            )}
            {!isUser && (
              <BubbleAction
                onClick={() => void regenerate(docId, threadId, message.id)}
                disabled={busy || isStreaming}
                title="重新生成回复"
              >
                <RotateCcw size={12} />
                Regenerate
              </BubbleAction>
            )}
            {!isUser && (
              <BubbleAction
                onClick={() => togglePopout({ docId, threadId, messageId: message.id })}
                title={popped ? '关闭悬浮对照窗' : '弹出为悬浮窗，便于对照'}
                active={popped}
              >
                <PictureInPicture2 size={12} />
                {popped ? '已弹出' : 'Pop out'}
              </BubbleAction>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function BubbleAction({
  children,
  onClick,
  disabled,
  title,
  active,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        'flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-500 hover:bg-ink-100 hover:text-ink-700',
        active && 'bg-accent/10 text-accent hover:bg-accent/15 hover:text-accent',
        disabled && 'cursor-not-allowed opacity-40 hover:bg-transparent hover:text-ink-500',
      )}
    >
      {children}
    </button>
  );
}

function labelForContext(mode: NonNullable<ChatMessage['contextMode']>) {
  switch (mode) {
    case 'page':
      return '当前页';
    case 'full':
      return '全文';
    case 'selection':
      return '选中';
    default:
      return '无上下文';
  }
}
