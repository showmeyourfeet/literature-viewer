/**
 * 全局键盘快捷键集中注册。
 *
 * - `SHORTCUTS` 同时被运行时分发器与 SettingsModal「快捷键」tab 消费，保证表格与
 *   实际行为同源。
 * - `install()` 仅安装一次（在 `App.tsx` 的 `useEffect` 中调用），返回 cleanup 函数。
 * - `Ctrl/Cmd+Enter`（发送）与 `Shift+Enter`（换行）属于 ChatInput 内 textarea 的
 *   局部行为，这里仅用于文档展示，不在 install() 中拦截。
 */

import { useLayoutStore } from '@/stores/useLayoutStore';
import { useSettingsStore } from '@/stores/useSettingsStore';

export interface ShortcutEntry {
  id: string;
  keys: string[];
  label: string;
}

/** 设计文档锁定的快捷键展示顺序。 */
export const SHORTCUTS: ShortcutEntry[] = [
  { id: 'orientation', keys: ['Ctrl', '\\'], label: '切换 左右 / 上下 分屏' },
  { id: 'swap', keys: ['Ctrl', 'Shift', 'X'], label: '对调 PDF / Chat 位置' },
  { id: 'settings', keys: ['Ctrl', ','], label: '打开设置' },
  { id: 'upload', keys: ['Ctrl', 'O'], label: '上传 PDF' },
  { id: 'send', keys: ['Ctrl', 'Enter'], label: '发送消息' },
  { id: 'newline', keys: ['Shift', 'Enter'], label: '插入换行' },
  { id: 'esc', keys: ['Esc'], label: '关闭浮层 / 抽屉 / Modal' },
];

// 上传触发器：TopHeader 持有真正的隐藏 <input>，通过此回调把 click() 暴露给 keymap。
let uploadTrigger: (() => void) | null = null;
export function registerUploadTrigger(fn: (() => void) | null): void {
  uploadTrigger = fn;
}

export function install(): () => void {
  function onKey(e: KeyboardEvent) {
    const meta = e.metaKey || e.ctrlKey;

    // Ctrl/Cmd+\ —— 切换 orientation
    if (meta && !e.shiftKey && e.key === '\\') {
      e.preventDefault();
      useLayoutStore.getState().toggleOrientation();
      return;
    }

    // Ctrl/Cmd+Shift+X —— 对调 swapped
    if (meta && e.shiftKey && (e.key === 'X' || e.key === 'x')) {
      e.preventDefault();
      useLayoutStore.getState().toggleSwap();
      return;
    }

    // Ctrl/Cmd+, —— 打开设置
    if (meta && !e.shiftKey && e.key === ',') {
      e.preventDefault();
      useSettingsStore.getState().openSettings(true);
      return;
    }

    // Ctrl/Cmd+O —— 触发 PDF 上传
    if (meta && !e.shiftKey && (e.key === 'o' || e.key === 'O')) {
      e.preventDefault();
      uploadTrigger?.();
      return;
    }

    // Esc —— 关闭最上层浮层（SettingsModal > HistoryDrawer；
    // SelectionPopover 自己监听 mousedown，故此处不处理）
    if (e.key === 'Escape') {
      const s = useSettingsStore.getState();
      if (s.settingsOpen) {
        s.openSettings(false);
        return;
      }
      if (s.historyOpen) {
        s.openHistory(false);
        return;
      }
    }
  }

  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
