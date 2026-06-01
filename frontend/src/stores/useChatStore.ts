/**
 * useChatStore：每文档**多条独立对话**（threads）+ 流式发送状态机。
 *
 * 数据模型
 *   threadsByDoc[docId]      : ChatThread[]  （tab 顺序 = 数组顺序）
 *   activeThreadByDoc[docId] : string        （当前激活的 thread.id）
 *   每条 thread 独立持有 messages 数组，互不污染上下文。
 *
 * 持久化
 *   localStorage["lv:chat"]，version=2；
 *   v1 数据 (chatsByDoc: Record<docId, ChatMessage[]>) 自动迁移为
 *   每文档一条 thread，不丢历史。
 *
 * 流式安全
 *   `send` 内部捕获 (docId, threadId, assistantId)，所有 delta / done / error
 *   都精准定位到原 thread——即使流式途中用户切 tab 或切文档，旧消息仍正确累积。
 *
 * 历史长度
 *   每条 thread 上限 MAX_HISTORY_PER_THREAD = 200，FIFO 截断。
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { ChatMessage, ChatThread, ContextMode } from '@/types';
import { streamChat } from '@/lib/sseClient';
import { useSettingsStore } from './useSettingsStore';
import { useDocumentStore } from './useDocumentStore';

export const MAX_HISTORY_PER_THREAD = 200;
const NO_DOC_KEY = '__no_doc__';
const TITLE_MAX_CHARS = 24;

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `m_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function fifoAppend(list: ChatMessage[], ...msgs: ChatMessage[]): ChatMessage[] {
  const next = list.concat(msgs);
  return next.length > MAX_HISTORY_PER_THREAD
    ? next.slice(next.length - MAX_HISTORY_PER_THREAD)
    : next;
}

function makeThread(title = '新对话'): ChatThread {
  const now = Date.now();
  return { id: newId(), title, messages: [], createdAt: now, updatedAt: now };
}

/**
 * 持久化前清洗：把消息 images 里的 base64 data URL 丢弃（体积太大会撑爆
 * localStorage 配额），仅保留远程 http(s) URL。不改动运行时 state，只作用
 * 于 persist 的快照。
 */
function stripInlineImages(
  threadsByDoc: Record<string, ChatThread[]>,
): Record<string, ChatThread[]> {
  const out: Record<string, ChatThread[]> = {};
  for (const [docId, threads] of Object.entries(threadsByDoc)) {
    out[docId] = threads.map((t) => ({
      ...t,
      messages: t.messages.map((m) => {
        if (!m.images || m.images.length === 0) return m;
        const kept = m.images.filter((src) => !src.startsWith('data:'));
        return kept.length === m.images.length
          ? m
          : { ...m, images: kept.length ? kept : undefined };
      }),
    }));
  }
  return out;
}

/** 取首条 user 消息的前 24 字作为 thread 标题；过长省略号收尾。 */
function deriveTitle(text: string): string {
  const s = text.trim().replace(/\s+/g, ' ');
  if (!s) return '新对话';
  return s.length > TITLE_MAX_CHARS ? s.slice(0, TITLE_MAX_CHARS) + '…' : s;
}

interface SendOptions {
  docId?: string | null;
  threadId?: string | null;
  contextMode?: ContextMode;
  currentPage?: number | null;
  selection?: { text: string; page: number } | null;
  /** user 消息附带的图片（data URL）。多模态模型会消费。 */
  images?: string[];
}

interface ChatState {
  /** 每文档持有一条 thread 列表（保持顺序 = tab strip 顺序）。 */
  threadsByDoc: Record<string, ChatThread[]>;
  /** 每文档当前激活的 thread.id（切文档自动恢复上次激活）。 */
  activeThreadByDoc: Record<string, string>;

  contextMode: ContextMode;
  selection: { text: string; page: number } | null;
  /**
   * 图片在多轮对话中的存活轮数（以该图所在的 user 轮为第 1 轮）。
   * 1 = 仅贴图当轮发送图片，之后用占位文本；N = 贴图轮 + 之后 N-1 轮；
   * 0 = 不限，始终重发。默认 1。
   */
  imageInfoMaxTurns: number;
  isStreaming: boolean;
  abortController: AbortController | null;
  /** 标识当前流正在写入哪条 (docId, threadId, assistantMsgId)，用于 abort 收尾。 */
  currentStreamRef: { docId: string; threadId: string; assistantId: string } | null;
  /**
   * 「发送到对话」等便捷操作请求把一段文本注入输入框（而非直接发送）。
   * ChatInput 监听此字段，消费后调用 consumeInputDraft 清空。
   * 用 token 字段区分每次注入，确保相同文本也能再次触发。
   */
  inputDraft: { text: string; token: number } | null;

  // -- thread 管理
  ensureThread: (docId: string) => string;
  getActiveThreadId: (docId: string) => string | null;
  setActiveThread: (docId: string, threadId: string) => void;
  newThread: (docId: string) => string;
  closeThread: (docId: string, threadId: string) => void;
  renameThread: (docId: string, threadId: string, title: string) => void;

  // -- 消息 / 流
  setContextMode: (mode: ContextMode) => void;
  setImageInfoMaxTurns: (n: number) => void;
  /** 请求把文本注入聊天输入框（追加到已有内容后）。 */
  requestInputDraft: (text: string) => void;
  /** ChatInput 消费 inputDraft 后调用以清空。 */
  consumeInputDraft: () => void;
  setSelection: (sel: { text: string; page: number } | null) => void;
  /** 给非 send 路径用（比如 SelectionPopover quick-action）；写入当前激活 thread。 */
  appendMessage: (docId: string, msg: ChatMessage) => void;
  /** 同上，按 (docId, threadId, msgId) 精准更新单条消息。 */
  mutateMessage: (
    docId: string,
    threadId: string,
    msgId: string,
    mut: (m: ChatMessage) => ChatMessage,
  ) => void;
  clear: (docId: string, threadId?: string) => void;
  send: (text: string, opts?: SendOptions) => Promise<void>;
  abort: () => void;
  /** 文档切换时由调用方触发：清 selection，contextMode 不变。 */
  onDocChanged: (docId: string | null) => void;
}

// --- 内部 helper：以纯函数形式更新 threads，便于在 set 内复用 ----------------

function updateThreadList(
  state: { threadsByDoc: Record<string, ChatThread[]> },
  docId: string,
  fn: (list: ChatThread[]) => ChatThread[],
): { threadsByDoc: Record<string, ChatThread[]> } {
  const list = state.threadsByDoc[docId] ?? [];
  return { threadsByDoc: { ...state.threadsByDoc, [docId]: fn(list) } };
}

function updateThread(
  state: { threadsByDoc: Record<string, ChatThread[]> },
  docId: string,
  threadId: string,
  mut: (t: ChatThread) => ChatThread,
): { threadsByDoc: Record<string, ChatThread[]> } {
  return updateThreadList(state, docId, (list) => {
    const idx = list.findIndex((t) => t.id === threadId);
    if (idx === -1) return list;
    const next = list.slice();
    next[idx] = mut(next[idx]);
    return next;
  });
}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      threadsByDoc: {},
      activeThreadByDoc: {},
      contextMode: 'full',
      imageInfoMaxTurns: 1,
      selection: null,
      isStreaming: false,
      abortController: null,
      currentStreamRef: null,
      inputDraft: null,

      ensureThread: (docId) => {
        const existing = get().threadsByDoc[docId];
        if (existing && existing.length > 0) {
          const active = get().activeThreadByDoc[docId];
          // active 指向已删的 thread → 回退到第一条
          if (active && existing.some((t) => t.id === active)) return active;
          const first = existing[0].id;
          set((s) => ({ activeThreadByDoc: { ...s.activeThreadByDoc, [docId]: first } }));
          return first;
        }
        const t = makeThread();
        set((s) => ({
          threadsByDoc: { ...s.threadsByDoc, [docId]: [t] },
          activeThreadByDoc: { ...s.activeThreadByDoc, [docId]: t.id },
        }));
        return t.id;
      },

      getActiveThreadId: (docId) => get().activeThreadByDoc[docId] ?? null,

      setActiveThread: (docId, threadId) =>
        set((s) => ({ activeThreadByDoc: { ...s.activeThreadByDoc, [docId]: threadId } })),

      newThread: (docId) => {
        const t = makeThread();
        set((s) => ({
          threadsByDoc: { ...s.threadsByDoc, [docId]: [...(s.threadsByDoc[docId] ?? []), t] },
          activeThreadByDoc: { ...s.activeThreadByDoc, [docId]: t.id },
        }));
        return t.id;
      },

      closeThread: (docId, threadId) =>
        set((s) => {
          const list = s.threadsByDoc[docId] ?? [];
          const idx = list.findIndex((t) => t.id === threadId);
          if (idx === -1) return {};
          const next = list.filter((t) => t.id !== threadId);
          // 不允许 0 条 thread：删完最后一条会自动重建一条空的
          const ensured = next.length > 0 ? next : [makeThread()];
          let activeId = s.activeThreadByDoc[docId];
          if (activeId === threadId) {
            // 删的是激活 tab：定位到右邻 / 否则左邻 / 否则新生成的那条
            const fallbackIdx = Math.min(idx, ensured.length - 1);
            activeId = ensured[fallbackIdx].id;
          }
          return {
            threadsByDoc: { ...s.threadsByDoc, [docId]: ensured },
            activeThreadByDoc: { ...s.activeThreadByDoc, [docId]: activeId },
          };
        }),

      renameThread: (docId, threadId, title) =>
        set((s) =>
          updateThread(s, docId, threadId, (t) => ({
            ...t,
            title: title || '新对话',
            updatedAt: Date.now(),
          })),
        ),

      setContextMode: (contextMode) => set({ contextMode }),
      setImageInfoMaxTurns: (n) =>
        set({ imageInfoMaxTurns: Number.isFinite(n) && n >= 0 ? Math.floor(n) : 1 }),
      requestInputDraft: (text) => set({ inputDraft: { text, token: Date.now() } }),
      consumeInputDraft: () => set({ inputDraft: null }),
      setSelection: (selection) => set({ selection }),

      appendMessage: (docId, msg) => {
        // 写入当前激活 thread；若未初始化则先建一条。
        const tid = get().ensureThread(docId);
        set((s) =>
          updateThread(s, docId, tid, (t) => ({
            ...t,
            messages: fifoAppend(t.messages, msg),
            updatedAt: Date.now(),
            // 若当前 thread 仍是默认标题，且追加的是 user 消息，则用消息派生标题。
            title:
              t.title === '新对话' && msg.role === 'user'
                ? deriveTitle(msg.content)
                : t.title,
          })),
        );
      },

      mutateMessage: (docId, threadId, msgId, mut) =>
        set((s) =>
          updateThread(s, docId, threadId, (t) => {
            const idx = t.messages.findIndex((m) => m.id === msgId);
            if (idx === -1) return t;
            const next = t.messages.slice();
            next[idx] = mut(next[idx]);
            return { ...t, messages: next, updatedAt: Date.now() };
          }),
        ),

      clear: (docId, threadId) =>
        set((s) => {
          const tid = threadId ?? s.activeThreadByDoc[docId];
          if (!tid) return {};
          return updateThread(s, docId, tid, (t) => ({ ...t, messages: [], title: '新对话' }));
        }),

      onDocChanged: (_docId) => set({ selection: null }),
      abort: () => get().abortController?.abort(),

      async send(text, opts) {
        if (get().isStreaming) return;
        const trimmed = text.trim();
        const images = opts?.images ?? [];
        // 允许「纯图片」消息：有文字或有图片即可发送。
        if (!trimmed && images.length === 0) return;

        const docKey =
          opts?.docId ?? useDocumentStore.getState().currentDocId ?? NO_DOC_KEY;
        // 确保当前文档至少有一条 thread；优先 opts.threadId，否则用 active。
        const threadId = opts?.threadId ?? get().ensureThread(docKey);

        const contextMode = opts?.contextMode ?? get().contextMode;
        const currentPage =
          opts?.currentPage ?? useDocumentStore.getState().currentPage ?? null;
        const selection = opts?.selection ?? get().selection;

        const settings = useSettingsStore.getState();
        const profile = settings.profiles.find((p) => p.id === settings.activeProfileId);

        const userMsg: ChatMessage = {
          id: newId(),
          role: 'user',
          content: trimmed,
          createdAt: Date.now(),
          contextMode,
          pageRef: currentPage ?? undefined,
          selectionRef: selection?.text,
          status: 'done',
          images: images.length ? images : undefined,
        };

        if (!profile) {
          const errMsg: ChatMessage = {
            id: newId(),
            role: 'assistant',
            content: '未配置活跃 LLM Profile，请先在设置中选择一个。',
            createdAt: Date.now(),
            status: 'error',
          };
          set((s) =>
            updateThread(s, docKey, threadId, (t) => ({
              ...t,
              messages: fifoAppend(t.messages, userMsg, errMsg),
              updatedAt: Date.now(),
              title: t.title === '新对话' ? deriveTitle(userMsg.content) : t.title,
            })),
          );
          return;
        }

        // 历史从 *this thread* 取，不会跨 thread。
        const priorThread = (get().threadsByDoc[docKey] ?? []).find((t) => t.id === threadId);
        const priorMessages = priorThread?.messages ?? [];
        const filteredPrior = priorMessages.filter(
          (m) => m.status !== 'error' && m.role !== 'system' && !m.excludeFromContext,
        );

        // 图片轮数裁剪：以图片所在 user 轮为第 1 轮，超过 imageInfoMaxTurns 后
        // 历史图片替换为占位文本（保留文字），避免多轮重复传图浪费 token。
        // maxTurns=0 表示不限；新发出的这条消息永远带图。
        const maxTurns = get().imageInfoMaxTurns;
        const IMAGE_PLACEHOLDER = '[图片已省略：超出图片保留轮数]';
        const historicUserTurns = filteredPrior.filter((m) => m.role === 'user').length;
        const currentTurn = historicUserTurns + 1;
        let userTurnSeen = 0;

        const messages = filteredPrior
          .map((m) => {
            if (m.role === 'user') userTurnSeen += 1;
            const base = { role: m.role, content: m.content };
            if (!m.images?.length) return base;
            const keep = maxTurns === 0 || currentTurn - userTurnSeen + 1 <= maxTurns;
            if (keep) return { ...base, images: m.images };
            return {
              ...base,
              content: m.content ? `${m.content}\n\n${IMAGE_PLACEHOLDER}` : IMAGE_PLACEHOLDER,
            };
          })
          .concat({
            role: 'user',
            content: trimmed,
            ...(images.length ? { images } : {}),
          });

        const assistantMsg: ChatMessage = {
          id: newId(),
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          status: 'streaming',
        };

        const ac = new AbortController();
        set((s) => ({
          ...updateThread(s, docKey, threadId, (t) => ({
            ...t,
            messages: fifoAppend(t.messages, userMsg, assistantMsg),
            updatedAt: Date.now(),
            title: t.title === '新对话' ? deriveTitle(userMsg.content) : t.title,
          })),
          isStreaming: true,
          abortController: ac,
          currentStreamRef: { docId: docKey, threadId, assistantId: assistantMsg.id },
        }));

        // 闭包里捕获 (docKey, threadId, assistantMsg.id)：流式过程中即使
        // 用户切了 tab / 切了文档，delta 也精准写回原 thread，不会污染新 tab。
        const writeAssistant = (mut: (m: ChatMessage) => ChatMessage) =>
          get().mutateMessage(docKey, threadId, assistantMsg.id, mut);

        let settled: 'done' | 'error' | null = null;
        await streamChat(
          {
            profile,
            messages,
            docId: docKey === NO_DOC_KEY ? null : docKey,
            contextMode,
            currentPage,
            selection: selection?.text ?? null,
          },
          {
            signal: ac.signal,
            onDelta: (chunk) =>
              writeAssistant((m) => ({ ...m, content: m.content + chunk })),
            onReasoning: (chunk) =>
              writeAssistant((m) => ({ ...m, reasoning: (m.reasoning ?? '') + chunk })),
            onDone: () => {
              settled = 'done';
              writeAssistant((m) => ({ ...m, status: 'done' }));
            },
            onError: (errText) => {
              settled = 'error';
              writeAssistant((m) => ({
                ...m,
                status: 'error',
                content: m.content + (m.content ? '\n\n' : '') + `[error] ${errText}`,
              }));
            },
          },
        );

        if (settled === null) {
          const tail = ac.signal.aborted ? '（已停止）' : '';
          writeAssistant((m) => ({ ...m, status: 'done', content: m.content + tail }));
        }
        const fallback = contextMode === 'selection' ? { contextMode: 'page' as ContextMode } : {};
        set({
          isStreaming: false,
          abortController: null,
          currentStreamRef: null,
          ...fallback,
        });
      },
    }),
    {
      name: 'lv:chat',
      version: 2,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        // 持久化前剔除消息里的 base64 data URL：它们体积大，会撑爆
        // localStorage 配额。远程 http(s) 图片 URL 体积小，予以保留。
        threadsByDoc: stripInlineImages(s.threadsByDoc),
        activeThreadByDoc: s.activeThreadByDoc,
        contextMode: s.contextMode,
        imageInfoMaxTurns: s.imageInfoMaxTurns,
      }),
      // v1 → v2 迁移：旧版 chatsByDoc[docId]: ChatMessage[] → 单 thread 列表
      migrate: (persisted: unknown, version: number) => {
        if (version >= 2) return persisted as Partial<ChatState>;
        const old = (persisted ?? {}) as {
          chatsByDoc?: Record<string, ChatMessage[]>;
          contextMode?: ContextMode;
        };
        const threadsByDoc: Record<string, ChatThread[]> = {};
        const activeThreadByDoc: Record<string, string> = {};
        const now = Date.now();
        for (const [docId, msgs] of Object.entries(old.chatsByDoc ?? {})) {
          const firstUser = msgs.find((m) => m.role === 'user');
          const title = firstUser ? deriveTitle(firstUser.content) : '新对话';
          const t: ChatThread = {
            id: newId(),
            title,
            messages: msgs,
            createdAt: now,
            updatedAt: now,
          };
          threadsByDoc[docId] = [t];
          activeThreadByDoc[docId] = t.id;
        }
        return { threadsByDoc, activeThreadByDoc, contextMode: old.contextMode ?? 'full' };
      },
    },
  ),
);
