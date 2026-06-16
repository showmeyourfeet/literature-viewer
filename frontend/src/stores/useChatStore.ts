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
import type { ChatMessage, ChatThread, ContextMode, LlmProfile, RepoSelection, RepoSlot } from '@/types';
import { streamChat } from '@/lib/sseClient';
import { useSettingsStore } from './useSettingsStore';
import { useDocumentStore } from './useDocumentStore';

export const MAX_HISTORY_PER_THREAD = 200;
const NO_DOC_KEY = '__no_doc__';
const TITLE_MAX_CHARS = 24;
const IMAGE_PLACEHOLDER = '[图片已省略：超出图片保留轮数]';

/** 发往 LLM 的单条消息（与 sseClient `StreamChatRequest.messages` 对齐）。 */
type LlmMessage = { role: ChatMessage['role']; content: string; images?: string[] };

/**
 * 把一段对话历史（以待回答的 user 轮结尾）组装成发往 LLM 的 messages。
 * - 丢弃 error / system / excludeFromContext 的消息。
 * - 图片轮数裁剪：以最后一个 user 轮为第 1 轮往前数，超过 maxTurns 的历史
 *   图片替换为文字占位（保留文字）。maxTurns=0 表示不限。
 */
function buildLlmMessages(history: ChatMessage[], maxTurns: number): LlmMessage[] {
  const filtered = history.filter(
    (m) => m.status !== 'error' && m.role !== 'system' && !m.excludeFromContext,
  );
  const totalUserTurns = filtered.filter((m) => m.role === 'user').length;
  let userTurnSeen = 0;
  return filtered.map((m) => {
    if (m.role === 'user') userTurnSeen += 1;
    const base: LlmMessage = { role: m.role, content: m.content };
    if (!m.images?.length) return base;
    const keep = maxTurns === 0 || totalUserTurns - userTurnSeen + 1 <= maxTurns;
    if (keep) return { ...base, images: m.images };
    return {
      ...base,
      content: m.content ? `${m.content}\n\n${IMAGE_PLACEHOLDER}` : IMAGE_PLACEHOLDER,
    };
  });
}

/** 取历史中最后一条 user 消息携带的上下文（重新生成 / 编辑重发时复用）。 */
function contextFromLastUser(history: ChatMessage[], fallbackMode: ContextMode) {
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  return {
    contextMode: lastUser?.contextMode ?? fallbackMode,
    currentPage: lastUser?.pageRef ?? null,
    selection: lastUser?.selectionRef ?? null,
  };
}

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
   * 本地代码仓库 / 文件上下文来源（与 contextMode 正交）：支持多个并存，
   * 选中后随每次发送一并注入，直到用户逐个移除。空数组 = 未附加任何来源。
   */
  repoSlots: RepoSlot[];
  /**
   * 「代码仓库」开关是否启用。仅在 repoSlots 非空时有意义：
   * true = 发送完整文件内容；false = 只发占位说明、不发内容。
   * 新增来源时自动置 true。
   */
  repoContextEnabled: boolean;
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
  /**
   * 新增来源槽位（仓库或文件）。仓库按 root 去重（同 root 覆盖更新），
   * 文件按 root+files 去重。新增后自动启用「代码仓库」开关。
   */
  addRepoSlots: (slots: RepoSlot[]) => void;
  /** 更新指定 id 的来源（用于「编辑仓库选区」）。 */
  updateRepoSlot: (id: string, patch: { root: string; files: string[] }) => void;
  /** 移除指定 id 的来源。 */
  removeRepoSlot: (id: string) => void;
  /** 清空所有来源。 */
  clearRepoSlots: () => void;
  /** 切换「代码仓库」开关（启用 / 占位）。 */
  setRepoContextEnabled: (on: boolean) => void;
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
  /**
   * 重新生成某条 assistant 回复：删除它（及其之后的所有消息），用它前面的
   * 对话历史重新发起流式请求。网络抖动 / 回复不满意时使用。
   */
  regenerate: (docId: string, threadId: string, assistantId: string) => Promise<void>;
  /**
   * 原地修改某条 user 消息并重发：把该消息内容替换为 newText，删除其后的所有
   * 消息，然后重新发起流式请求。发送失败 / 想改问法时使用。
   */
  editAndResend: (
    docId: string,
    threadId: string,
    userMsgId: string,
    newText: string,
  ) => Promise<void>;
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
    (set, get) => {
      /**
       * 流式核心：假设目标 assistant 消息已存在于 thread 中且为 streaming 态，
       * 这里负责建立 AbortController、推进流、写回 delta/reasoning/done/error，
       * 最后复位 isStreaming。被 send / regenerate / editAndResend 共用。
       */
      const runStream = async (params: {
        profile: LlmProfile;
        docKey: string;
        threadId: string;
        llmMessages: LlmMessage[];
        contextMode: ContextMode;
        currentPage: number | null;
        selection: string | null;
        repos?: Array<RepoSelection & { includeContent?: boolean }>;
        assistantId: string;
        /** send 路径专用：发送后把 'selection' 上下文回落到 'page'。 */
        resetSelectionContext?: boolean;
      }) => {
        const { profile, docKey, threadId, llmMessages, contextMode, currentPage, selection, assistantId } =
          params;
        const ac = new AbortController();
        set({
          isStreaming: true,
          abortController: ac,
          currentStreamRef: { docId: docKey, threadId, assistantId },
        });

        // 闭包捕获 (docKey, threadId, assistantId)：流式过程中即使用户切了
        // tab / 切了文档，delta 也精准写回原 thread，不会污染新 tab。
        const writeAssistant = (mut: (m: ChatMessage) => ChatMessage) =>
          get().mutateMessage(docKey, threadId, assistantId, mut);

        let settled: 'done' | 'error' | null = null;
        await streamChat(
          {
            profile,
            messages: llmMessages,
            docId: docKey === NO_DOC_KEY ? null : docKey,
            contextMode,
            currentPage,
            selection,
            repos: params.repos ?? [],
          },
          {
            signal: ac.signal,
            onDelta: (chunk) => writeAssistant((m) => ({ ...m, content: m.content + chunk })),
            onReasoning: (chunk) =>
              writeAssistant((m) => ({ ...m, reasoning: (m.reasoning ?? '') + chunk })),
            onDone: (meta) => {
              settled = 'done';
              const u = meta?.usage as
                | {
                    prompt_tokens?: number;
                    completion_tokens?: number;
                    total_tokens?: number;
                    cached_tokens?: number | null;
                  }
                | undefined;
              const usage = u
                ? {
                    promptTokens: u.prompt_tokens ?? 0,
                    completionTokens: u.completion_tokens ?? 0,
                    totalTokens: u.total_tokens ?? 0,
                    cachedTokens: u.cached_tokens ?? null,
                  }
                : undefined;
              writeAssistant((m) => ({ ...m, status: 'done', ...(usage ? { usage } : {}) }));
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
        const fallback =
          params.resetSelectionContext && contextMode === 'selection'
            ? { contextMode: 'page' as ContextMode }
            : {};
        set({
          isStreaming: false,
          abortController: null,
          currentStreamRef: null,
          ...fallback,
        });
      };

      return {
      threadsByDoc: {},
      activeThreadByDoc: {},
      contextMode: 'full',
      imageInfoMaxTurns: 1,
      selection: null,
      repoSlots: [],
      repoContextEnabled: true,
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
      addRepoSlots: (incoming) =>
        set((s) => {
          const slots = [...s.repoSlots];
          for (const slot of incoming) {
            if (slot.kind === 'repo') {
              // 同 root 的仓库视为重新加载 → 覆盖更新，避免重复 chip。
              const i = slots.findIndex((x) => x.kind === 'repo' && x.root === slot.root);
              if (i >= 0) slots[i] = slot;
              else slots.push(slot);
            } else {
              const sig = `${slot.root}|${slot.files.join('|')}`;
              const dup = slots.some(
                (x) => x.kind === 'file' && `${x.root}|${x.files.join('|')}` === sig,
              );
              if (!dup) slots.push(slot);
            }
          }
          return { repoSlots: slots, repoContextEnabled: true };
        }),
      updateRepoSlot: (id, patch) =>
        set((s) => ({
          repoSlots: s.repoSlots.map((x) => (x.id === id ? { ...x, ...patch } : x)),
        })),
      removeRepoSlot: (id) =>
        set((s) => ({ repoSlots: s.repoSlots.filter((x) => x.id !== id) })),
      clearRepoSlots: () => set({ repoSlots: [] }),
      setRepoContextEnabled: (repoContextEnabled) => set({ repoContextEnabled }),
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

        // 图片轮数裁剪：以图片所在 user 轮为第 1 轮，超过 imageInfoMaxTurns 后
        // 历史图片替换为占位文本（保留文字），避免多轮重复传图浪费 token。
        // maxTurns=0 表示不限；新发出的这条消息永远带图。
        const maxTurns = get().imageInfoMaxTurns;
        const messages = buildLlmMessages(priorMessages, maxTurns).concat({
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

        set((s) =>
          updateThread(s, docKey, threadId, (t) => ({
            ...t,
            messages: fifoAppend(t.messages, userMsg, assistantMsg),
            updatedAt: Date.now(),
            title: t.title === '新对话' ? deriveTitle(userMsg.content) : t.title,
          })),
        );

        await runStream({
          profile,
          docKey,
          threadId,
          llmMessages: messages,
          contextMode,
          currentPage,
          selection: selection?.text ?? null,
          repos: get().repoSlots.map((slot) => ({
            root: slot.root,
            files: slot.files,
            includeContent: get().repoContextEnabled,
          })),
          assistantId: assistantMsg.id,
          resetSelectionContext: true,
        });
      },

      async regenerate(docId, threadId, assistantId) {
        if (get().isStreaming) return;

        const thread = (get().threadsByDoc[docId] ?? []).find((t) => t.id === threadId);
        if (!thread) return;
        const idx = thread.messages.findIndex((m) => m.id === assistantId);
        if (idx === -1 || thread.messages[idx].role !== 'assistant') return;

        const settings = useSettingsStore.getState();
        const profile = settings.profiles.find((p) => p.id === settings.activeProfileId);

        // 取该 assistant 之前的历史（不含它自身及其后的消息）。
        const history = thread.messages.slice(0, idx);
        if (!history.some((m) => m.role === 'user')) return; // 没有可重发的 user 轮

        if (!profile) {
          // 没有 profile：把该条原地标记为错误。
          get().mutateMessage(docId, threadId, assistantId, (m) => ({
            ...m,
            status: 'error',
            content: '未配置活跃 LLM Profile，请先在设置中选择一个。',
          }));
          return;
        }

        const maxTurns = get().imageInfoMaxTurns;
        const llmMessages = buildLlmMessages(history, maxTurns);
        const ctx = contextFromLastUser(history, get().contextMode);

        // 删掉该 assistant 及其后的所有消息，重建一条空 streaming assistant。
        const assistantMsg: ChatMessage = {
          id: newId(),
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          status: 'streaming',
        };
        set((s) =>
          updateThread(s, docId, threadId, (t) => ({
            ...t,
            messages: [...t.messages.slice(0, idx), assistantMsg],
            updatedAt: Date.now(),
          })),
        );

        await runStream({
          profile,
          docKey: docId,
          threadId,
          llmMessages,
          contextMode: ctx.contextMode,
          currentPage: ctx.currentPage,
          selection: ctx.selection,
          repos: get().repoSlots.map((slot) => ({
            root: slot.root,
            files: slot.files,
            includeContent: get().repoContextEnabled,
          })),
          assistantId: assistantMsg.id,
        });
      },

      async editAndResend(docId, threadId, userMsgId, newText) {
        if (get().isStreaming) return;
        const trimmed = newText.trim();

        const thread = (get().threadsByDoc[docId] ?? []).find((t) => t.id === threadId);
        if (!thread) return;
        const idx = thread.messages.findIndex((m) => m.id === userMsgId);
        if (idx === -1 || thread.messages[idx].role !== 'user') return;

        const original = thread.messages[idx];
        const keptImages = original.images;
        // 纯文本被清空且无图片：拒绝，避免发出空消息。
        if (!trimmed && !keptImages?.length) return;

        const settings = useSettingsStore.getState();
        const profile = settings.profiles.find((p) => p.id === settings.activeProfileId);

        const editedUser: ChatMessage = {
          ...original,
          content: trimmed,
          createdAt: Date.now(),
          status: 'done',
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
            updateThread(s, docId, threadId, (t) => ({
              ...t,
              messages: [...t.messages.slice(0, idx), editedUser, errMsg],
              updatedAt: Date.now(),
            })),
          );
          return;
        }

        // 上下文沿用被编辑消息自身记录的 mode/page/selection。
        const history = thread.messages.slice(0, idx);
        const maxTurns = get().imageInfoMaxTurns;
        const llmMessages = buildLlmMessages(history, maxTurns).concat({
          role: 'user',
          content: trimmed,
          ...(keptImages?.length ? { images: keptImages } : {}),
        });

        const assistantMsg: ChatMessage = {
          id: newId(),
          role: 'assistant',
          content: '',
          createdAt: Date.now(),
          status: 'streaming',
        };
        // 用编辑后的 user 消息替换原消息，删除其后所有消息，追加新 assistant。
        set((s) =>
          updateThread(s, docId, threadId, (t) => ({
            ...t,
            messages: [...t.messages.slice(0, idx), editedUser, assistantMsg],
            updatedAt: Date.now(),
          })),
        );

        await runStream({
          profile,
          docKey: docId,
          threadId,
          llmMessages,
          contextMode: editedUser.contextMode ?? get().contextMode,
          currentPage: editedUser.pageRef ?? null,
          selection: editedUser.selectionRef ?? null,
          repos: get().repoSlots.map((slot) => ({
            root: slot.root,
            files: slot.files,
            includeContent: get().repoContextEnabled,
          })),
          assistantId: assistantMsg.id,
        });
      },
    };
    },
    {
      name: 'lv:chat',
      version: 3,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        // 持久化前剔除消息里的 base64 data URL：它们体积大，会撑爆
        // localStorage 配额。远程 http(s) 图片 URL 体积小，予以保留。
        threadsByDoc: stripInlineImages(s.threadsByDoc),
        activeThreadByDoc: s.activeThreadByDoc,
        contextMode: s.contextMode,
        repoSlots: s.repoSlots,
        repoContextEnabled: s.repoContextEnabled,
        imageInfoMaxTurns: s.imageInfoMaxTurns,
      }),
      // v1 → v2：chatsByDoc[docId]: ChatMessage[] → 单 thread 列表；
      // v2 → v3：单个 repoSelection → 多来源 repoSlots 数组。
      migrate: (persisted: unknown, version: number) => {
        let data = (persisted ?? {}) as Record<string, unknown>;
        if (version < 2) {
          const old = data as {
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
          data = { threadsByDoc, activeThreadByDoc, contextMode: old.contextMode ?? 'full' };
        }
        if (!('repoSlots' in data)) {
          const sel = (data as { repoSelection?: RepoSelection | null }).repoSelection;
          data = {
            ...data,
            repoSlots: sel
              ? [{ id: newId(), kind: 'repo' as const, root: sel.root, files: sel.files }]
              : [],
          };
          delete data.repoSelection;
        }
        return data as Partial<ChatState>;
      },
    },
  ),
);
