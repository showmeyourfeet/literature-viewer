import { useEffect, useRef, useState, type RefObject } from 'react';
import { Copy, Languages, MessageSquarePlus, Sparkles, StickyNote } from 'lucide-react';
import { useChatStore } from '@/stores/useChatStore';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { streamQuickAction } from '@/lib/sseClient';
import type { ChatMessage } from '@/types';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';

interface Props {
  containerRef: RefObject<HTMLDivElement>;
}

type QuickAction = 'explain' | 'translate' | 'summarize';

const ACTION_LABELS: Record<QuickAction, string> = {
  explain: '解释',
  translate: '翻译',
  summarize: '总结',
};

/**
 * 选区可识别性判断（Req 3.5）。
 *
 * PDF.js 在没有 ToUnicode CMap 的字体上会把 glyph 编码为 U+FFFD 或控制字符。
 * 启发式：去掉空白后，可识别字符（字母 / 数字 / 标点 / 符号）占比 ≥ 60% 才算可识别。
 */
function isRecognisableText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const compact = trimmed.replace(/\s/g, '');
  if (compact.length === 0) return false;
  const ok = (compact.match(/[\p{L}\p{N}\p{P}\p{S}]/gu) ?? []).length;
  return ok / compact.length >= 0.6;
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `m_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export function SelectionPopover({ containerRef }: Props) {
  const [rect, setRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const [text, setText] = useState('');
  const popoverRef = useRef<HTMLDivElement>(null);
  const appendMessage = useChatStore((s) => s.appendMessage);
  const mutateMessage = useChatStore((s) => s.mutateMessage);
  const docId = useDocumentStore((s) => s.currentDocId);
  const currentPage = useDocumentStore((s) => s.currentPage);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    function onSelectionEnd() {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setRect(null);
        return;
      }
      const selectedText = sel.toString();
      if (!selectedText.trim()) {
        setRect(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const containerEl = containerRef.current;
      const containerRect = containerEl?.getBoundingClientRect();
      const selRect = range.getBoundingClientRect();
      if (!containerRect || !containerEl) return;
      const ancestor = range.commonAncestorContainer;
      const node = ancestor.nodeType === 1 ? (ancestor as Element) : ancestor.parentElement;
      if (!node || !containerEl.contains(node)) {
        setRect(null);
        return;
      }
      setText(selectedText);
      setRect({
        top: selRect.top - containerRect.top + containerEl.scrollTop - 8,
        left: selRect.left - containerRect.left + selRect.width / 2,
        width: selRect.width,
      });
    }

    function onMouseDown(e: MouseEvent) {
      // 点击浮窗外 → 关闭（Req 3.6）
      if (popoverRef.current?.contains(e.target as Node)) return;
      setRect(null);
    }

    container.addEventListener('mouseup', onSelectionEnd);
    container.addEventListener('touchend', onSelectionEnd);
    container.addEventListener('mousedown', onMouseDown);
    return () => {
      container.removeEventListener('mouseup', onSelectionEnd);
      container.removeEventListener('touchend', onSelectionEnd);
      container.removeEventListener('mousedown', onMouseDown);
    };
  }, [containerRef]);

  // Esc 关闭浮窗（Req 3.6）。仅在浮窗显示时挂监听。
  useEffect(() => {
    if (!rect) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setRect(null);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [rect]);

  if (!rect) return null;

  function closePopover() {
    setRect(null);
    window.getSelection()?.removeAllRanges();
  }

  function handleCopy() {
    // Req 3.2：写剪贴板 + toast。不做可识别性检查（用户复制原文是合法用例）。
    navigator.clipboard.writeText(text).then(
      () => toast.success('已复制'),
      () => toast.error('复制失败'),
    );
    closePopover();
  }

  function handleSendToChat() {
    // 「发送到对话」= 便捷粘贴：把选中文本作为引用注入输入框，由用户补充问题后再发送。
    // 不切换上下文模式、不自动发送、不追加消息。
    if (!isRecognisableText(text)) {
      toast.error('选区不可识别');
      closePopover();
      return;
    }
    const quoted = text
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    useChatStore.getState().requestInputDraft(`${quoted}\n\n`);
    toast.success('已粘贴到输入框，补充你的问题后发送');
    closePopover();
  }

  async function runQuickAction(action: QuickAction) {
    // Req 3.5：空选区或全是不可识别字符 → toast「选区不可识别」并关闭。
    if (!isRecognisableText(text)) {
      toast.error('选区不可识别');
      closePopover();
      return;
    }
    if (!docId) {
      toast.error('请先选择文档');
      closePopover();
      return;
    }
    const settings = useSettingsStore.getState();
    const profile = settings.profiles.find((p) => p.id === settings.activeProfileId);
    if (!profile) {
      toast.error('未配置活跃 LLM Profile');
      closePopover();
      return;
    }
    // quick-action 也写到当前激活 thread；保证不会污染别的 tab。
    const targetThreadId = useChatStore.getState().ensureThread(docId);

    const label = ACTION_LABELS[action];
    // 「翻译」是一次性问答：结果留在界面，但不进入后续对话上下文，
    // 避免每轮都把译文重新发给 LLM。解释 / 总结仍保留为可追问的上下文。
    const ephemeral = action === 'translate';
    const userMsg: ChatMessage = {
      id: newId(),
      role: 'user',
      content: `【${label}】\n\n> ${text.slice(0, 240)}${text.length > 240 ? '…' : ''}`,
      createdAt: Date.now(),
      contextMode: 'selection',
      pageRef: currentPage,
      selectionRef: text,
      status: 'done',
      excludeFromContext: ephemeral,
    };
    const assistantId = newId();
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      status: 'streaming',
      excludeFromContext: ephemeral,
    };
    appendMessage(docId, userMsg);
    appendMessage(docId, assistantMsg);

    // 关掉浮窗以避免 SSE 期间用户继续点
    const targetDoc = docId;
    closePopover();

    let settled: 'done' | 'error' | null = null;
    await streamQuickAction(
      {
        profile,
        action,
        text,
        docId: targetDoc,
        currentPage,
        targetLang: action === 'translate' ? 'zh-CN' : null,
      },
      {
        onDelta: (chunk) =>
          mutateMessage(targetDoc, targetThreadId, assistantId, (m) => ({
            ...m,
            content: m.content + chunk,
          })),
        onDone: () => {
          settled = 'done';
          mutateMessage(targetDoc, targetThreadId, assistantId, (m) => ({
            ...m,
            status: 'done',
          }));
        },
        onError: (errText) => {
          settled = 'error';
          mutateMessage(targetDoc, targetThreadId, assistantId, (m) => ({
            ...m,
            status: 'error',
            content: m.content + (m.content ? '\n\n' : '') + `[error] ${errText}`,
          }));
          toast.error(errText);
        },
      },
    );
    // SSE 既未 done 也未 error（理论上不会发生，但保底收尾）。
    if (settled === null) {
      mutateMessage(targetDoc, targetThreadId, assistantId, (m) => ({
        ...m,
        status: 'done',
      }));
    }
  }

  return (
    <div
      ref={popoverRef}
      style={{
        position: 'absolute',
        top: rect.top,
        left: rect.left,
        transform: 'translate(-50%, -100%)',
      }}
      className={cn(
        'z-30 flex items-center gap-0.5 rounded-xl border border-ink-100 bg-paper p-1 text-ink-700 shadow-popover',
      )}
    >
      <PopButton onClick={() => void runQuickAction('explain')} icon={<Sparkles size={14} />}>
        解释
      </PopButton>
      <PopButton onClick={() => void runQuickAction('translate')} icon={<Languages size={14} />}>
        翻译
      </PopButton>
      <PopButton onClick={() => void runQuickAction('summarize')} icon={<StickyNote size={14} />}>
        总结
      </PopButton>
      <PopButton onClick={handleCopy} icon={<Copy size={14} />}>
        复制
      </PopButton>
      <PopButton onClick={handleSendToChat} icon={<MessageSquarePlus size={14} />}>
        发送到对话
      </PopButton>
    </div>
  );
}

function PopButton({
  children,
  icon,
  onClick,
}: {
  children: React.ReactNode;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium hover:bg-ink-100"
    >
      <span className="text-accent">{icon}</span>
      {children}
    </button>
  );
}
