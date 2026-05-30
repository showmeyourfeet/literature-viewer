import { Bot, Copy, RotateCcw, User } from 'lucide-react';
import type { ChatMessage } from '@/types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { cn } from '@/lib/cn';
import { useState } from 'react';

export function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === 'user';
  const isError = message.status === 'error';
  const isStreaming = message.status === 'streaming';
  const [copied, setCopied] = useState(false);

  return (
    <div
      className={cn(
        'group flex gap-3 px-5 py-4 lv-fade-in-up',
        isUser ? 'bg-transparent' : 'bg-ink-50/60',
        // 错误态：整条气泡套红色环 + 浅红底，让视觉一眼识别。
        isError && 'rounded-md bg-rose-50/40 ring-1 ring-rose-300/60',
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
          {!isUser && (
            <BubbleAction onClick={() => undefined}>
              <RotateCcw size={12} />
              Regenerate
            </BubbleAction>
          )}
        </div>
      </div>
    </div>
  );
}

function BubbleAction({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-500 hover:bg-ink-100 hover:text-ink-700"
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
