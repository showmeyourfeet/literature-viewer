import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, Check, Copy, User, X } from 'lucide-react';
import { usePopoutStore, type PopoutCard } from '@/stores/usePopoutStore';
import { useChatStore } from '@/stores/useChatStore';
import { MarkdownRenderer } from './MarkdownRenderer';

/**
 * 悬浮窗层：把所有弹出的消息渲染成可拖拽 / 可缩放的浮动卡片，portal 到 body，
 * 因此独立于聊天面板布局、始终浮在最上方（仍低于设置 / 选择器等模态）。
 */
export function PopoutLayer() {
  const cards = usePopoutStore((s) => s.cards);
  if (cards.length === 0) return null;
  return createPortal(
    <>
      {cards.map((c) => (
        <PopoutCardView key={c.id} card={c} />
      ))}
    </>,
    document.body,
  );
}

function PopoutCardView({ card }: { card: PopoutCard }) {
  const close = usePopoutStore((s) => s.close);
  const move = usePopoutStore((s) => s.move);
  const focus = usePopoutStore((s) => s.focus);

  // 实时从对话 store 读取该消息：流式更新会同步反映；消息被删（清空 / 重生成）则自动关闭。
  const message = useChatStore((s) => {
    const thread = s.threadsByDoc[card.docId]?.find((t) => t.id === card.threadId);
    return thread?.messages.find((m) => m.id === card.messageId);
  });

  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const [copied, setCopied] = useState(false);

  // 初次挂载设默认高度并开启浏览器原生缩放（之后尺寸由用户拖拽决定，不再受 React 控制）。
  useEffect(() => {
    const el = boxRef.current;
    if (el) {
      el.style.height = '360px';
      el.style.resize = 'both';
    }
  }, []);

  // 消息不存在（被清空 / 重新生成）：关闭卡片。
  useEffect(() => {
    if (!message) close(card.id);
  }, [message, close, card.id]);

  if (!message) return null;

  function onPointerDown(e: React.PointerEvent) {
    focus(card.id);
    dragRef.current = { dx: e.clientX - card.x, dy: e.clientY - card.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    const x = Math.max(0, Math.min(window.innerWidth - 80, e.clientX - d.dx));
    const y = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - d.dy));
    move(card.id, x, y);
  }
  function onPointerUp(e: React.PointerEvent) {
    dragRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  }

  const isUser = message.role === 'user';
  const title = message.content.trim().replace(/\s+/g, ' ').slice(0, 48) || (isUser ? 'You' : 'Assistant');

  return (
    <div
      ref={boxRef}
      onPointerDown={() => focus(card.id)}
      style={{ left: card.x, top: card.y }}
      className="fixed z-[45] flex max-h-[85vh] min-h-[160px] w-[420px] min-w-[260px] flex-col overflow-hidden rounded-xl border border-accent/30 bg-paper shadow-popover"
    >
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        className="flex h-9 shrink-0 cursor-move items-center gap-2 border-b border-ink-100 bg-ink-50/70 px-3"
      >
        {isUser ? (
          <User size={13} className="shrink-0 text-accent" />
        ) : (
          <Bot size={13} className="shrink-0 text-accent" />
        )}
        <span
          className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink-600"
          title={title}
        >
          {title}
        </span>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            if (!message.content) return;
            navigator.clipboard.writeText(message.content);
            setCopied(true);
            setTimeout(() => setCopied(false), 1000);
          }}
          title="复制"
          className="grid h-6 w-6 shrink-0 place-items-center rounded text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
        >
          {copied ? <Check size={13} className="text-green-600" /> : <Copy size={13} />}
        </button>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => close(card.id)}
          title="关闭悬浮窗"
          className="grid h-6 w-6 shrink-0 place-items-center rounded text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
        >
          <X size={13} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {message.selectionRef && (
          <blockquote className="mb-2 border-l-2 border-accent/50 bg-accent/5 px-3 py-1.5 text-[12px] italic text-ink-600">
            {message.selectionRef.length > 220
              ? message.selectionRef.slice(0, 220) + '…'
              : message.selectionRef}
          </blockquote>
        )}
        <MarkdownRenderer content={message.content} />
      </div>
    </div>
  );
}
