import { useEffect, useRef, useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import { FolderGit2, ImagePlus, Send, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { useChatStore } from '@/stores/useChatStore';
import { cn } from '@/lib/cn';
import { ContextToggle } from './ContextToggle';
import { ContextMeter } from './ContextMeter';
import { RepoPicker } from './RepoPicker';

/** 单张图片上限 10 MiB，避免 data URL 撑爆请求体 / localStorage。 */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** 一条消息最多附 6 张图。 */
const MAX_IMAGES = 6;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ChatInput() {
  const [value, setValue] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [repoPickerOpen, setRepoPickerOpen] = useState(false);
  const isStreaming = useChatStore((s) => s.isStreaming);
  const inputDraft = useChatStore((s) => s.inputDraft);
  const repoSelection = useChatStore((s) => s.repoSelection);
  const setRepoSelection = useChatStore((s) => s.setRepoSelection);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // 「发送到对话」便捷粘贴：把选区文本追加进输入框并聚焦，由用户补充问题后再发送。
  useEffect(() => {
    if (!inputDraft) return;
    setValue((prev) => (prev ? `${prev}\n${inputDraft.text}` : inputDraft.text));
    useChatStore.getState().consumeInputDraft();
    // 聚焦并把光标移到末尾，方便用户接着打字。
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const end = el.value.length;
        el.setSelectionRange(end, end);
      }
    });
  }, [inputDraft]);

  async function addFiles(files: FileList | File[]) {
    const incoming = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (incoming.length === 0) return;

    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      toast.error(`最多附加 ${MAX_IMAGES} 张图片`);
      return;
    }

    const picked: string[] = [];
    for (const file of incoming.slice(0, room)) {
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error(`「${file.name || '图片'}」超过 10MB，已跳过`);
        continue;
      }
      try {
        picked.push(await readAsDataUrl(file));
      } catch {
        toast.error('读取图片失败');
      }
    }
    if (picked.length) setImages((prev) => [...prev, ...picked]);
  }

  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files) void addFiles(e.target.files);
    // 允许再次选择同一文件
    e.target.value = '';
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files);
    if (files.some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      void addFiles(files);
    }
  }

  function removeImage(idx: number) {
    setImages((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleSend() {
    const text = value.trim();
    if (!text && images.length === 0) return;
    // store.send 会自己读取 currentDocId / currentPage / contextMode / selection
    // 并在内部追加 user + 占位 assistant 消息，UI 这里只触发流程即可。
    void useChatStore.getState().send(text, { images });
    setValue('');
    setImages([]);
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

  const sendDisabled = !isStreaming && !value.trim() && images.length === 0;

  return (
    <div className="border-t border-ink-100 bg-paper/80 px-4 py-3 backdrop-blur">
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

      {repoSelection && (
        <div className="mb-2 flex items-center gap-2">
          <div className="flex max-w-full items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/10 px-2 py-1 text-[12px] text-ink-700">
            <FolderGit2 size={13} className="shrink-0 text-accent" />
            <span className="truncate" title={repoSelection.root}>
              {repoSelection.root.split('/').filter(Boolean).pop() || repoSelection.root}
            </span>
            <span className="shrink-0 text-ink-400">· {repoSelection.files.length} 个文件</span>
            <button
              type="button"
              onClick={() => setRepoPickerOpen(true)}
              title="编辑仓库选区"
              className="ml-0.5 shrink-0 rounded px-1 text-ink-400 transition hover:text-accent"
            >
              编辑
            </button>
            <button
              type="button"
              onClick={() => setRepoSelection(null)}
              title="移除仓库上下文"
              className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-ink-900/10 hover:text-ink-700"
            >
              <X size={11} />
            </button>
          </div>
        </div>
      )}

      {images.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {images.map((src, idx) => (
            <div
              key={idx}
              className="group/thumb relative h-16 w-16 overflow-hidden rounded-lg border border-ink-200 bg-ink-50 shadow-sm"
            >
              <img src={src} alt="" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => removeImage(idx)}
                title="移除"
                className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-ink-900/70 text-paper opacity-0 transition group-hover/thumb:opacity-100"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        className={cn(
          'flex items-end gap-2 rounded-2xl border border-ink-200 bg-paper px-3 py-2.5 transition',
          'focus-within:border-accent focus-within:shadow-[0_0_0_4px_rgb(var(--accent)/0.12)]',
        )}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={onPickFiles}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="附加图片"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-accent/10 hover:text-accent"
        >
          <ImagePlus size={16} />
        </button>
        <button
          type="button"
          onClick={() => setRepoPickerOpen(true)}
          title="附加本地仓库作为上下文"
          className={cn(
            'grid h-7 w-7 shrink-0 place-items-center rounded-lg transition hover:bg-accent/10 hover:text-accent',
            repoSelection ? 'text-accent' : 'text-ink-400',
          )}
        >
          <FolderGit2 size={16} />
        </button>
        <TextareaAutosize
          ref={textareaRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          minRows={1}
          maxRows={8}
          placeholder="问问这篇论文，或粘贴 / 附加一张图片…"
          className="min-w-0 flex-1 resize-none bg-transparent text-[14px] leading-6 text-ink-800 outline-none placeholder:text-ink-400"
        />
        <button
          type="button"
          onClick={isStreaming ? handleStop : handleSend}
          disabled={sendDisabled}
          title={isStreaming ? '停止生成' : '发送'}
          className={cn(
            'grid h-8 w-8 shrink-0 place-items-center rounded-xl text-paper transition active:scale-95',
            isStreaming
              ? 'bg-ink-600 hover:bg-ink-700'
              : 'bg-accent shadow-[0_2px_10px_rgb(var(--accent)/0.35)] hover:bg-accent-600',
            sendDisabled && 'opacity-40 shadow-none',
          )}
        >
          {isStreaming ? <Square size={14} /> : <Send size={14} />}
        </button>
      </div>

      <ContextMeter />
      {repoPickerOpen && <RepoPicker onClose={() => setRepoPickerOpen(false)} />}
    </div>
  );
}
