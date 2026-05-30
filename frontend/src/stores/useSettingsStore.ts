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
  upsertProfile: (p: LlmProfile) => Promise<void>;
  deleteProfile: (id: string) => void;
  setActiveProfile: (id: string | null) => void;
  /** 切换活跃 profile 并把其当前 model 设为指定候选模型，回写 .env。 */
  setActiveModel: (profileId: string, model: string) => void;
  /** 覆写某 profile 的候选模型列表（管理模式增删用），回写 .env。 */
  setProfileModels: (profileId: string, models: string[]) => void;
  /** 设置某 profile 的推理强度（仅 codex 生效），实时回写 .env。 */
  setReasoningEffort: (profileId: string, effort: LlmProfile['reasoningEffort']) => void;
  setTheme: (t: ThemeId) => void;
  setMineruToken: (t: string) => void;
  syncDefaultProfile: () => Promise<void>;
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

function sameProfileSlot(a: LlmProfile, b: LlmProfile): boolean {
  return a.id === b.id || a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

function mergeProfiles(current: LlmProfile[], incoming: LlmProfile[]): LlmProfile[] {
  const next = current.slice();
  for (const profile of incoming) {
    const idx = next.findIndex((existing) => sameProfileSlot(existing, profile));
    if (idx === -1) {
      next.unshift(profile);
    } else {
      next[idx] = profile;
    }
  }
  return next;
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

      upsertProfile: async (p) => {
        validateProfile(p);
        const persisted = await api.saveLlmProfile(p);
        set((s) => {
          const profiles = mergeProfiles(
            s.profiles,
            persisted.profiles.length > 0 ? persisted.profiles : [p],
          );
          const activeProfileId =
            s.activeProfileId && profiles.some((profile) => profile.id === s.activeProfileId)
              ? s.activeProfileId
              : persisted.activeProfileId ?? p.id;
          return { profiles, activeProfileId };
        });
      },

      deleteProfile: (id) => {
        set((s) => {
          const profiles = s.profiles.filter((p) => p.id !== id);
          const activeProfileId =
            s.activeProfileId === id ? profiles[0]?.id ?? null : s.activeProfileId;
          return { profiles, activeProfileId };
        });
        void api.deleteLlmProfile(id).catch((err) => {
          console.warn('Failed to delete LLM profile from .env', err);
        });
      },

      setActiveProfile: (activeProfileId) => {
        set({ activeProfileId });
        void api.saveActiveLlmProfile(activeProfileId).catch((err) => {
          console.warn('Failed to sync active LLM profile to .env', err);
        });
      },

      setActiveModel: (profileId, model) => {
        const target = get().profiles.find((p) => p.id === profileId);
        if (!target) return;
        // 确保选中的 model 进入候选列表（去重保序）。
        const models = target.models?.includes(model)
          ? target.models
          : [...(target.models ?? []), model];
        const updated: LlmProfile = { ...target, model, models };
        set((s) => ({
          profiles: s.profiles.map((p) => (p.id === profileId ? updated : p)),
          activeProfileId: profileId,
        }));
        // 回写 .env：profile（带新 model + models）+ active id。
        void api.saveLlmProfile(updated).catch((err) => {
          console.warn('Failed to sync profile model to .env', err);
        });
        void api.saveActiveLlmProfile(profileId).catch(() => undefined);
      },

      setProfileModels: (profileId, models) => {
        const target = get().profiles.find((p) => p.id === profileId);
        if (!target) return;
        // 去重保序；当前 model 必须保留在列表内。
        const seen = new Set<string>();
        const cleaned: string[] = [];
        for (const m of [target.model, ...models]) {
          const name = m.trim();
          if (name && !seen.has(name)) {
            seen.add(name);
            cleaned.push(name);
          }
        }
        const updated: LlmProfile = { ...target, models: cleaned };
        set((s) => ({
          profiles: s.profiles.map((p) => (p.id === profileId ? updated : p)),
        }));
        void api.saveLlmProfile(updated).catch((err) => {
          console.warn('Failed to sync profile models to .env', err);
        });
      },

      setReasoningEffort: (profileId, effort) => {
        const target = get().profiles.find((p) => p.id === profileId);
        if (!target) return;
        const updated: LlmProfile = { ...target, reasoningEffort: effort };
        set((s) => ({
          profiles: s.profiles.map((p) => (p.id === profileId ? updated : p)),
        }));
        void api.saveLlmProfile(updated).catch((err) => {
          console.warn('Failed to sync reasoning effort to .env', err);
        });
      },

      // 主题切换为纯 setter；DOM 副作用由 App.tsx 的 useEffect(applyTheme) 负责。
      setTheme: (themeId) => set({ themeId }),

      setMineruToken: (mineruToken) => set({ mineruToken }),

      syncDefaultProfile: async () => {
        try {
          const defaults = await api.getDefaultLlmProfiles();
          if (defaults.profiles.length === 0) return;

          defaults.profiles.forEach(validateProfile);
          set((s) => {
            const profiles = mergeProfiles(s.profiles, defaults.profiles);
            const activeProfileId =
              s.activeProfileId && profiles.some((p) => p.id === s.activeProfileId)
                ? s.activeProfileId
                : defaults.activeProfileId ?? defaults.profiles[0]?.id ?? null;

            return { profiles, activeProfileId };
          });
        } catch (err) {
          console.warn('Failed to sync default LLM profile from .env', err);
        }
      },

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
