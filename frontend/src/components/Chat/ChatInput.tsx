import { useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import { Paperclip, Send, Square } from 'lucide-react';
import { useChatStore } from '@/stores/useChatStore';
import { cn } from '@/lib/cn';
import { ContextToggle } from './ContextToggle';

export function ChatInput() {
  const [value, setValue] = useState('');
  const isStreaming = useChatStore((s) => s.isStreaming);

  function handleSend() {
    const text = value.trim();
    if (!text) return;
    // store.send 会自己读取 currentDocId / currentPage / contextMode / selection
    // 并在内部追加 user + 占位 assistant 消息，UI 这里只触发流程即可。
    void useChatStore.getState().send(text);
    setValue('');
  }

  function handleStop() {
    useChatStore.getState().abort();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Ctrl/Cmd+Enter 发送；Shift+Enter 由 textarea 默认行为换行；普通 Enter 不拦截。
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSend();
    }
  }

  const sendDisabled = !isStreaming && !value.trim();

  return (
    <div className="border-t border-ink-100 bg-paper px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <ContextToggle />
        <span className="text-[11px] text-ink-400">
          <kbd className="rounded border border-ink-200 bg-ink-50 px-1 py-0.5 text-[10px]">
            Ctrl
          </kbd>
          {' + '}
          <kbd className="rounded border border-ink-200 bg-ink-50 px-1 py-0.5 text-[10px]">
            Enter
          </kbd>{' '}
          发送 · Shift+Enter 换行
        </span>
      </div>
      <div
        className={cn(
          'flex items-end gap-2 rounded-xl border border-ink-200 bg-paper px-3 py-2.5',
          'focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20',
        )}
      >
        <button
          type="button"
          title="附加图片（v2）"
          className="grid h-7 w-7 place-items-center rounded-md text-ink-400 hover:bg-ink-100"
        >
          <Paperclip size={15} />
        </button>
        <TextareaAutosize
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          minRows={1}
          maxRows={8}
          placeholder="问问这篇论文…"
          className="min-w-0 flex-1 resize-none bg-transparent text-[14px] leading-6 text-ink-800 outline-none placeholder:text-ink-400"
        />
        <button
          type="button"
          onClick={isStreaming ? handleStop : handleSend}
          disabled={sendDisabled}
          title={isStreaming ? '停止生成' : '发送'}
          className={cn(
            'grid h-8 w-8 place-items-center rounded-lg text-paper transition',
            isStreaming ? 'bg-ink-600 hover:bg-ink-700' : 'bg-accent hover:bg-accent-600',
            sendDisabled && 'opacity-40',
          )}
        >
          {isStreaming ? <Square size={14} /> : <Send size={14} />}
        </button>
      </div>
    </div>
  );
}
