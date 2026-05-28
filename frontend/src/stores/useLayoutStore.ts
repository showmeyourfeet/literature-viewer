/**
 * useLayoutStore：双栏布局的方向、对调与尺寸。
 *
 * 持久化字段（写入 `localStorage["lv:layout"]`）：
 *   - orientation
 *   - swapped
 *   - sizes
 *
 * actions（toggle/set/reset）不持久化。
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { Orientation } from '@/types';

/** 侧栏 tab：缩略图 / 章节目录。 */
export type SidebarTab = 'thumbnails' | 'toc';

interface LayoutState {
  orientation: Orientation;
  swapped: boolean;
  sizes: number[];
  /** PDF 缩略图侧栏是否展开。 */
  thumbnailsOpen: boolean;
  /** 侧栏内的子 tab：缩略图或章节目录。 */
  sidebarTab: SidebarTab;
  toggleOrientation: () => void;
  toggleSwap: () => void;
  setSizes: (sizes: number[]) => void;
  toggleThumbnails: () => void;
  setSidebarTab: (t: SidebarTab) => void;
  reset: () => void;
}

export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      orientation: 'horizontal',
      swapped: false,
      sizes: [560, 560],
      thumbnailsOpen: false,
      sidebarTab: 'thumbnails',
      toggleOrientation: () =>
        set((s) => ({ orientation: s.orientation === 'horizontal' ? 'vertical' : 'horizontal' })),
      toggleSwap: () => set((s) => ({ swapped: !s.swapped })),
      setSizes: (sizes) => set({ sizes }),
      toggleThumbnails: () => set((s) => ({ thumbnailsOpen: !s.thumbnailsOpen })),
      setSidebarTab: (sidebarTab) => set({ sidebarTab }),
      reset: () =>
        set({
          orientation: 'horizontal',
          swapped: false,
          sizes: [560, 560],
          thumbnailsOpen: false,
          sidebarTab: 'thumbnails',
        }),
    }),
    {
      name: 'lv:layout',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        orientation: s.orientation,
        swapped: s.swapped,
        sizes: s.sizes,
        thumbnailsOpen: s.thumbnailsOpen,
        sidebarTab: s.sidebarTab,
      }),
    },
  ),
);
