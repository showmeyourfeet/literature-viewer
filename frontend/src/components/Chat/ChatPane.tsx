import { useEffect, useRef, useState } from 'react';
import { Archive, Check, ImageOff, Loader2, MoreHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { MessageList } from './MessageList';
import { ChatInput } from './ChatInput';
import { ChatTabs } from './ChatTabs';
import { useChatStore } from '@/stores/useChatStore';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { archiveConversation, describeApiError } from '@/lib/api';
import type { ChatMessage } from '@/types';
import { cn } from '@/lib/cn';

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
      <header className="relative z-30 flex h-11 shrink-0 items-center gap-2 border-b border-ink-100 bg-paper/80 px-4 backdrop-blur">
        <div className="grid h-6 w-6 place-items-center rounded-md bg-gradient-to-br from-accent to-accent-600 text-[11px] font-semibold text-paper shadow-sm">
          AI
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-ink-800">
            {currentDoc?.title ?? 'Conversation'}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1 text-ink-500">
          <ArchiveButton
            messages={messages}
            docTitle={currentDoc?.title ?? currentDoc?.name ?? null}
            threadTitle={activeThread?.title ?? null}
          />
          <button
            type="button"
            onClick={() => docId && activeId && clear(docId, activeId)}
            title="清空当前对话"
            className="grid h-7 w-7 place-items-center rounded-md hover:bg-ink-100"
          >
            <Trash2 size={14} />
          </button>
          <MoreMenu />
        </div>
      </header>
      {docId && <ChatTabs docId={docId} />}
      <MessageList messages={messages} docId={docId ?? ''} threadId={activeId ?? ''} />
      <ChatInput />
    </div>
  );
}

/** 一键归档按钮：把当前对话发给后端，由 LLM 整理成详尽笔记并落盘。 */
function ArchiveButton({
  messages,
  docTitle,
  threadTitle,
}: {
  messages: ChatMessage[];
  docTitle: string | null;
  threadTitle: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);

  // 仅统计真实对话轮（去掉 system / 错误 / 空白消息）；无内容时禁用。
  const archivable = messages.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && m.status !== 'error' && m.content.trim(),
  );
  const disabled = busy || archivable.length === 0;

  async function handleArchive() {
    if (disabled) return;
    const profile = profiles.find((p) => p.id === activeProfileId);
    if (!profile) {
      toast.error('未配置活跃 LLM Profile，请先在设置中选择一个。');
      return;
    }

    setBusy(true);
    const toastId = toast.loading('正在归档对话…');
    try {
      const res = await archiveConversation({
        profile,
        messages: archivable.map((m) => ({ role: m.role, content: m.content })),
        docTitle,
        threadTitle,
      });
      toast.success(`已归档：${res.filename}`, { id: toastId });
    } catch (e) {
      toast.error(`归档失败：${describeApiError(e)}`, { id: toastId });
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleArchive}
      disabled={disabled}
      title={archivable.length === 0 ? '当前对话为空，无法归档' : '归档当前对话（AI 生成复盘笔记）'}
      className="grid h-7 w-7 place-items-center rounded-md hover:bg-ink-100 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {busy ? <Loader2 size={14} className="animate-spin" /> : <Archive size={14} />}
    </button>
  );
}

/** 图片保留轮数预设（轮）：以贴图轮为第 1 轮。不限单独处理。 */
const IMAGE_TURN_PRESETS: { value: number; label: string; hint: string }[] = [
  { value: 1, label: '仅当前轮', hint: '只在贴图那一轮发送图片，之后用文字占位' },
  { value: 2, label: '2 轮', hint: '贴图轮 + 之后 1 轮追问仍带图' },
  { value: 3, label: '3 轮', hint: '贴图轮 + 之后 2 轮追问仍带图' },
  { value: 5, label: '5 轮', hint: '贴图轮 + 之后 4 轮追问仍带图' },
];

/** 顶部「...」菜单：目前承载「图片保留轮数」这个对话级设置。 */
function MoreMenu() {
  const imageInfoMaxTurns = useChatStore((s) => s.imageInfoMaxTurns);
  const setImageInfoMaxTurns = useChatStore((s) => s.setImageInfoMaxTurns);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const presetValues = IMAGE_TURN_PRESETS.map((o) => o.value);
  // 「自定义」：当前值既不是预设、也不是「不限(0)」时即为自定义。
  const isCustom = imageInfoMaxTurns !== 0 && !presetValues.includes(imageInfoMaxTurns);
  const [customText, setCustomText] = useState(isCustom ? String(imageInfoMaxTurns) : '');

  useEffect(() => {
    if (!open) return;
    // 每次打开时，让自定义输入框反映当前状态：自定义值回填，否则清空。
    setCustomText(isCustom ? String(imageInfoMaxTurns) : '');
    function onDown(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function commitCustom() {
    const n = parseInt(customText, 10);
    // 自定义轮数限定 >=1（0 已由「不限」表达）；非法输入回退到当前值的展示。
    if (Number.isFinite(n) && n >= 1) {
      setImageInfoMaxTurns(n);
      setCustomText(String(n));
    } else {
      setCustomText(isCustom ? String(imageInfoMaxTurns) : '');
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="更多设置"
        className={cn(
          'grid h-7 w-7 place-items-center rounded-md hover:bg-ink-100',
          open && 'bg-ink-100 text-ink-700',
        )}
      >
        <MoreHorizontal size={14} />
      </button>

      {open && (
        <div className="lv-pop-in absolute right-0 z-50 mt-2 w-64 origin-top-right overflow-hidden rounded-xl border border-ink-100 bg-paper shadow-popover">
          <div className="flex items-center gap-1.5 border-b border-ink-100 px-3 py-2 text-xs font-semibold text-ink-600">
            <ImageOff size={13} className="text-accent" />
            图片保留轮数
          </div>
          <p className="px-3 pb-1.5 pt-2 text-[11px] leading-4 text-ink-400">
            多轮对话里图片会被反复发送、消耗较多 token。超过设定轮数后，历史图片
            自动替换为文字占位。
          </p>
          <div className="py-1">
            {IMAGE_TURN_PRESETS.map((o) => (
              <TurnOption
                key={o.value}
                active={imageInfoMaxTurns === o.value}
                label={o.label}
                hint={o.hint}
                onClick={() => {
                  setImageInfoMaxTurns(o.value);
                  setOpen(false);
                }}
              />
            ))}

            {/* 自定义轮数：手动输入 */}
            <div
              className={cn(
                'flex items-center gap-2 px-3 py-1.5 text-sm',
                isCustom ? 'bg-accent/10 text-accent' : 'text-ink-700',
              )}
            >
              <span
                className={cn(
                  'grid h-4 w-4 shrink-0 place-items-center rounded-full border',
                  isCustom ? 'border-accent bg-accent text-paper' : 'border-ink-300',
                )}
              >
                {isCustom && <Check size={11} />}
              </span>
              <span className="font-medium">自定义</span>
              <input
                type="number"
                min={1}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                onBlur={commitCustom}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitCustom();
                  }
                }}
                placeholder="轮"
                className="ml-auto h-7 w-16 rounded-md border border-ink-200 bg-paper px-2 text-xs text-ink-800 placeholder:text-ink-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>

            <TurnOption
              active={imageInfoMaxTurns === 0}
              label="不限"
              hint="每轮都重发图片（最费 token）"
              onClick={() => {
                setImageInfoMaxTurns(0);
                setOpen(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function TurnOption({
  active,
  label,
  hint,
  onClick,
}: {
  active: boolean;
  label: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      className={cn(
        'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm',
        active ? 'bg-accent/10 text-accent' : 'text-ink-700 hover:bg-ink-100',
      )}
    >
      <span
        className={cn(
          'grid h-4 w-4 shrink-0 place-items-center rounded-full border',
          active ? 'border-accent bg-accent text-paper' : 'border-ink-300',
        )}
      >
        {active && <Check size={11} />}
      </span>
      <span className="font-medium">{label}</span>
    </button>
  );
}
