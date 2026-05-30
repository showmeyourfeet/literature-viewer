import { useEffect, useRef } from 'react';
import { MoreHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { MessageList } from './MessageList';
import { ChatInput } from './ChatInput';
import { ChatTabs } from './ChatTabs';
import { useChatStore } from '@/stores/useChatStore';
import { useDocumentStore } from '@/stores/useDocumentStore';

export function ChatPane() {
  const docId = useDocumentStore((s) => s.currentDocId);
  const docs = useDocumentStore((s) => s.docs);
  const currentDoc = docs.find((d) => d.id === docId);

  const threadsByDoc = useChatStore((s) => s.threadsByDoc);
  const activeThreadByDoc = useChatStore((s) => s.activeThreadByDoc);
  const ensureThread = useChatStore((s) => s.ensureThread);
  const clear = useChatStore((s) => s.clear);

  // 文档切换时确保至少有一条 thread；空 docId 则不渲染消息体。
  useEffect(() => {
    if (docId) ensureThread(docId);
  }, [docId, ensureThread]);

  const threads = docId ? threadsByDoc[docId] ?? [] : [];
  const activeId = docId ? activeThreadByDoc[docId] : undefined;
  const activeThread = threads.find((t) => t.id === activeId);
  const messages = activeThread?.messages ?? [];

  // assistant 消息翻到 error 时弹一次 toast。
  const lastErrorRef = useRef<{ id: string; status: string } | null>(null);
  const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  useEffect(() => {
    if (!lastMsg) return;
    if (lastMsg.role !== 'assistant' || lastMsg.status !== 'error') return;
    const prev = lastErrorRef.current;
    if (prev && prev.id === lastMsg.id && prev.status === 'error') return;
    lastErrorRef.current = { id: lastMsg.id, status: 'error' };
    const tail = lastMsg.content.split('[error]').pop()?.trim();
    toast.error(tail ? `LLM 出错：${tail.slice(0, 120)}` : 'LLM 出错');
  }, [lastMsg?.id, lastMsg?.status, lastMsg?.content]);

  // 用户主动 abort：store 末尾给 content 追加「（已停止）」标记。
  const lastAbortRef = useRef<string | null>(null);
  useEffect(() => {
    if (!lastMsg) return;
    if (lastMsg.role !== 'assistant') return;
    if (!lastMsg.content.endsWith('（已停止）')) return;
    if (lastAbortRef.current === lastMsg.id) return;
    lastAbortRef.current = lastMsg.id;
    toast.info('已停止生成');
  }, [lastMsg?.id, lastMsg?.content]);

  return (
    <div className="flex h-full flex-col bg-paper">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-ink-100 bg-paper/80 px-4 backdrop-blur">
        <div className="grid h-6 w-6 place-items-center rounded-md bg-gradient-to-br from-accent to-accent-600 text-[11px] font-semibold text-paper shadow-sm">
          AI
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-ink-800">
            {currentDoc?.title ?? 'Conversation'}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1 text-ink-500">
          <button
            type="button"
            onClick={() => docId && activeId && clear(docId, activeId)}
            title="清空当前对话"
            className="grid h-7 w-7 place-items-center rounded-md hover:bg-ink-100"
          >
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            title="More"
            className="grid h-7 w-7 place-items-center rounded-md hover:bg-ink-100"
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      </header>
      {docId && <ChatTabs docId={docId} />}
      <MessageList messages={messages} />
      <ChatInput />
    </div>
  );
}
