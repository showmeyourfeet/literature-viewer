/**
 * usePopoutStore：把对话里的某条消息「弹出」为一个可拖拽的悬浮卡片，
 * 方便多轮对话时把旧回答与当前回答并排对照，免去来回滚动。
 *
 * - 卡片只持有对消息的引用（docId + threadId + messageId）与悬浮坐标；
 *   正文实时从 useChatStore 读取，因此流式更新会同步反映、消息被删则自动关闭。
 * - 不持久化：悬浮窗是临时对照工具，刷新后归零符合直觉。
 * - 数组顺序即层叠顺序（后者覆盖前者）；focus 把卡片移到末尾以「置顶」。
 */

import { create } from 'zustand';

export interface PopoutCard {
  /** 卡片自身 id（与 messageId 区分，便于将来同一消息多开）。 */
  id: string;
  docId: string;
  threadId: string;
  messageId: string;
  /** 悬浮坐标（相对视口，position: fixed）。 */
  x: number;
  y: number;
}

interface MsgRef {
  docId: string;
  threadId: string;
  messageId: string;
}

interface PopoutState {
  cards: PopoutCard[];
  /** 已弹出则关闭、未弹出则新建（用于气泡按钮的开关语义）。 */
  toggle: (ref: MsgRef) => void;
  close: (id: string) => void;
  move: (id: string, x: number, y: number) => void;
  /** 置顶：把卡片移到数组末尾（绘制顺序最后 = 最上层）。 */
  focus: (id: string) => void;
}

const CARD_W = 420;

/** 新卡片的初始位置：靠右、按已有数量阶梯式错开，避免完全重叠。 */
function initialPos(n: number): { x: number; y: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const baseX = Math.max(24, vw - CARD_W - 48);
  const off = (n % 6) * 30;
  return { x: Math.max(24, baseX - off), y: 88 + off };
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `pop_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export const usePopoutStore = create<PopoutState>((set) => ({
  cards: [],
  toggle: (ref) =>
    set((s) => {
      const existing = s.cards.find((c) => c.messageId === ref.messageId);
      if (existing) return { cards: s.cards.filter((c) => c.id !== existing.id) };
      const pos = initialPos(s.cards.length);
      return { cards: [...s.cards, { id: newId(), ...ref, ...pos }] };
    }),
  close: (id) => set((s) => ({ cards: s.cards.filter((c) => c.id !== id) })),
  move: (id, x, y) =>
    set((s) => ({ cards: s.cards.map((c) => (c.id === id ? { ...c, x, y } : c)) })),
  focus: (id) =>
    set((s) => {
      if (s.cards[s.cards.length - 1]?.id === id) return {};
      const c = s.cards.find((x) => x.id === id);
      if (!c) return {};
      return { cards: [...s.cards.filter((x) => x.id !== id), c] };
    }),
}));
