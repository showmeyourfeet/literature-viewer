import { useEffect } from 'react';
import { Toaster } from 'sonner';
import { TopHeader } from '@/components/Header/TopHeader';
import { Workspace } from '@/components/Workspace/Workspace';
import { SettingsModal } from '@/components/Settings/SettingsModal';
import { HistoryDrawer } from '@/components/History/HistoryDrawer';
import { PopoutLayer } from '@/components/Chat/PopoutLayer';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { applyTheme } from '@/lib/themes';
import { install as installKeymap } from '@/lib/keymap';

export function App() {
  const themeId = useSettingsStore((s) => s.themeId);
  const syncDefaultProfile = useSettingsStore((s) => s.syncDefaultProfile);
  const fetchDocs = useDocumentStore((s) => s.fetchDocs);

  useEffect(() => {
    applyTheme(themeId);
  }, [themeId]);

  // 启动时从后端拉文档列表（磁盘上的 storage 是真值，前端不持久化 docs）。
  // 不依赖任何其它状态，只跑一次。
  useEffect(() => {
    void fetchDocs();
  }, [fetchDocs]);

  // 启动时把本地 .env 中的默认模型配置同步成一条 profile。
  useEffect(() => {
    void syncDefaultProfile();
  }, [syncDefaultProfile]);

  // 全局键盘快捷键集中注册；返回值即 cleanup。
  useEffect(() => installKeymap(), []);

  return (
    <div className="flex h-full flex-col bg-ink-50 text-ink-800">
      <TopHeader />
      <main className="flex-1 overflow-hidden p-3">
        <Workspace />
      </main>
      <SettingsModal />
      <HistoryDrawer />
      <PopoutLayer />
      <Toaster position="bottom-right" richColors closeButton />
    </div>
  );
}
