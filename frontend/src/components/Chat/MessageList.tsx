import { useEffect, useRef } from 'react';
import type { ChatMessage } from '@/types';
import { MessageBubble } from './MessageBubble';

export function MessageList({ messages }: { messages: ChatMessage[] }) {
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
          <MessageBubble key={m.id} message={m} />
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
      <div className="max-w-md text-center">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-accent/10 text-accent">
          ✦
        </div>
        <h2 className="text-lg font-semibold text-ink-800">有问题，问这篇论文</h2>
        <p className="mt-1 text-sm text-ink-500">
          划词触发解释/翻译/总结，或者直接在下方提问。可以切换「当前页 / 选中 / 全文」上下文。
        </p>
        <div className="mt-5 grid gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="rounded-lg border border-ink-100 bg-paper px-3 py-2 text-left text-sm text-ink-700 hover:border-ink-200 hover:bg-ink-50"
            >
              {s}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
