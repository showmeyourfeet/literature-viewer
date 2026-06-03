import { useEffect, useRef } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { ChatMessage } from '@/types';
import { MessageBubble } from './MessageBubble';
import { useChatStore } from '@/stores/useChatStore';

export function MessageList({
  messages,
  docId,
  threadId,
}: {
  messages: ChatMessage[];
  docId: string;
  threadId: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  if (messages.length === 0) {
    return <EmptyState />;
  }

  return (
    <div ref={ref} className="flex-1 overflow-y-auto">
      <div className="divide-y divide-ink-100">
        {messages.map((m) => (
          <MessageBubble key={m.id} message={m} docId={docId} threadId={threadId} />
        ))}
      </div>
    </div>
  );
}

function EmptyState() {
  const suggestions = [
    '帮我总结这篇论文的核心贡献',
    '把第 3 页的公式 (3) 解释一下',
    '这篇论文与 GraspNet-1Billion 的主要差异是什么？',
    '把当前页翻译成中文',
  ];

  return (
    <div className="flex flex-1 items-center justify-center px-8">
      <div className="lv-fade-in-up max-w-md text-center">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-accent to-accent-600 text-lg text-paper shadow-[0_6px_20px_rgb(var(--accent)/0.35)]">
          ✦
        </div>
        <h2 className="text-lg font-semibold text-ink-800">有问题，问这篇论文</h2>
        <p className="mt-1 text-sm text-ink-500">
          划词触发解释/翻译/总结，或者直接在下方提问。可以切换「当前页 / 选中 / 全文」上下文。
        </p>
        <div className="mt-5 grid gap-2">
          {suggestions.map((s, i) => (
            <button
              key={s}
              type="button"
              onClick={() => void useChatStore.getState().send(s)}
              style={{ animationDelay: `${60 + i * 50}ms` }}
              className="lv-fade-in-up group flex items-center justify-between gap-2 rounded-lg border border-ink-100 bg-paper px-3 py-2 text-left text-sm text-ink-700 transition hover:border-accent/40 hover:bg-accent/5 hover:text-ink-900"
            >
              <span>{s}</span>
              <ArrowUpRight
                size={14}
                className="shrink-0 text-ink-300 transition group-hover:text-accent"
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
