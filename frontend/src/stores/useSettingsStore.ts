/**
 * useSettingsStore：LLM profiles、主题、快捷键展示、以及临时 UI 浮层标志位。
 *
 * 持久化字段（写入 `localStorage["lv:settings"]`）：
 *   - profiles
 *   - activeProfileId
 *   - themeId
 *
 * 不持久化：
 *   - shortcuts（静态只读，源码即真相）
 *   - settingsOpen / historyOpen（每次打开页面应回到关闭态）
 *   - 任何 testConnection 的瞬时结果（由调用方组件自行缓存）
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as api from '@/lib/api';
import { ApiError, type TestResult } from '@/lib/api';
import type { LlmProfile } from '@/types';
import type { ThemeId } from '@/lib/themes';

export type ShortcutMap = Record<string, string>;

/** 设计文档锁定的快捷键展示，仅用于 SettingsModal 只读渲染。 */
export const defaultShortcuts: ShortcutMap = {
  '切换 orientation': 'Ctrl/Cmd+\\',
  '对调 swapped': 'Ctrl/Cmd+Shift+X',
  '打开设置': 'Ctrl/Cmd+,',
  '上传 PDF': 'Ctrl/Cmd+O',
  '发送消息': 'Ctrl/Cmd+Enter',
  '关闭浮层 / 抽屉 / Modal': 'Esc',
};

interface SettingsState {
  // 持久化字段
  profiles: LlmProfile[];
  activeProfileId: string | null;
  themeId: ThemeId;
  /** MinerU API Token（用于把 PDF 转成结构化 markdown）。 */
  mineruToken: string;

  // 静态只读
  shortcuts: ShortcutMap;

  // 瞬态 UI 标志位（不持久化）
  settingsOpen: boolean;
  historyOpen: boolean;

  // actions
  upsertProfile: (p: LlmProfile) => void;
  deleteProfile: (id: string) => void;
  setActiveProfile: (id: string | null) => void;
  setTheme: (t: ThemeId) => void;
  setMineruToken: (t: string) => void;
  testConnection: (profileId: string) => Promise<TestResult>;
  openSettings: (open: boolean) => void;
  openHistory: (open: boolean) => void;
}

/** 校验 profile 字段；不合法直接抛错，由表单层捕获并就地提示。 */
function validateProfile(p: LlmProfile): void {
  if (!/^https?:\/\//i.test(p.baseUrl)) {
    throw new Error('baseUrl 必须以 http:// 或 https:// 开头');
  }
  if (!p.model || p.model.trim() === '') {
    throw new Error('model 不能为空');
  }
  if (!(p.temperature >= 0 && p.temperature <= 2)) {
    throw new Error('temperature 需在 [0, 2] 之间');
  }
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      profiles: [],
      activeProfileId: null,
      themeId: 'paper',
      mineruToken: '',
      shortcuts: defaultShortcuts,
      settingsOpen: false,
      historyOpen: false,

      upsertProfile: (p) => {
        validateProfile(p);
        set((s) => {
          const idx = s.profiles.findIndex((x) => x.id === p.id);
          if (idx === -1) return { profiles: [...s.profiles, p] };
          const next = s.profiles.slice();
          next[idx] = p;
          return { profiles: next };
        });
      },

      deleteProfile: (id) =>
        set((s) => {
          const profiles = s.profiles.filter((p) => p.id !== id);
          const activeProfileId =
            s.activeProfileId === id ? profiles[0]?.id ?? null : s.activeProfileId;
          return { profiles, activeProfileId };
        }),

      setActiveProfile: (activeProfileId) => set({ activeProfileId }),

      // 主题切换为纯 setter；DOM 副作用由 App.tsx 的 useEffect(applyTheme) 负责。
      setTheme: (themeId) => set({ themeId }),

      setMineruToken: (mineruToken) => set({ mineruToken }),

      testConnection: async (profileId) => {
        const profile = get().profiles.find((p) => p.id === profileId);
        if (!profile) {
          return { ok: false, latencyMs: 0, model: '', message: 'Profile not found' };
        }
        try {
          return await api.testModel(profile);
        } catch (err) {
          if (err instanceof ApiError) {
            return {
              ok: false,
              latencyMs: 0,
              model: profile.model,
              message: err.message,
            };
          }
          throw err;
        }
      },

      openSettings: (settingsOpen) => set({ settingsOpen }),
      openHistory: (historyOpen) => set({ historyOpen }),
    }),
    {
      name: 'lv:settings',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        profiles: state.profiles,
        activeProfileId: state.activeProfileId,
        themeId: state.themeId,
        mineruToken: state.mineruToken,
      }),
    },
  ),
);
