import { useEffect, useRef, type ChangeEvent } from 'react';
import { BookOpenText, ChevronDown, Settings2, Upload } from 'lucide-react';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { LayoutControls } from './LayoutControls';
import { MarkdownBadge } from './MarkdownBadge';
import { cn } from '@/lib/cn';
import { registerUploadTrigger } from '@/lib/keymap';
import { toast } from 'sonner';

export function TopHeader() {
  const docs = useDocumentStore((s) => s.docs);
  const currentDocId = useDocumentStore((s) => s.currentDocId);
  const currentDoc = docs.find((d) => d.id === currentDocId);

  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const setActiveProfile = useSettingsStore((s) => s.setActiveProfile);
  const openSettings = useSettingsStore((s) => s.openSettings);
  const openHistory = useSettingsStore((s) => s.openHistory);

  const activeProfile = profiles.find((p) => p.id === activeProfileId);

  // 隐藏的文件输入：点击 Upload PDF 按钮触发；通过 ref 控制以便复用同一 input。
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 把上传入口暴露给全局 keymap，供 Ctrl/Cmd+O 触发。
  useEffect(() => {
    registerUploadTrigger(() => fileInputRef.current?.click());
    return () => registerUploadTrigger(null);
  }, []);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // 重置 value，确保下一次选择同名文件仍能触发 onChange。
    e.target.value = '';
    if (!file) return;
    const meta = await useDocumentStore.getState().uploadDoc(file);
    if (meta) {
      toast.success(`已上传 ${meta.name}`);
    } else {
      const err = useDocumentStore.getState().error ?? '上传失败';
      toast.error(err);
    }
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-ink-100 bg-paper px-4">
      <button
        type="button"
        onClick={() => openHistory(true)}
        className="group flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-ink-100"
      >
        <span className="grid h-7 w-7 place-items-center rounded-md bg-accent text-paper">
          <BookOpenText size={16} />
        </span>
        <span className="flex items-center gap-1.5">
          <span className="font-medium text-ink-800">
            {currentDoc?.name ?? 'Literature Viewer'}
          </span>
          <ChevronDown
            size={14}
            className="text-ink-400 transition group-hover:text-ink-600"
          />
        </span>
      </button>

      <div className="mx-2 h-6 w-px bg-ink-100" />

      <LayoutControls />

      <div className="mx-2 h-6 w-px bg-ink-100" />

      <MarkdownBadge />

      <div className="ml-auto flex items-center gap-2">
        <div className="relative">
          <select
            aria-label="Active model"
            value={activeProfileId ?? ''}
            onChange={(e) => setActiveProfile(e.target.value)}
            className={cn(
              'h-9 appearance-none rounded-lg border border-ink-200 bg-paper px-3 pr-8 text-sm',
              'text-ink-700 hover:border-ink-300 focus:outline-none focus:ring-2 focus:ring-accent/40',
            )}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
          </select>
          <ChevronDown
            size={14}
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400"
          />
        </div>

        <button
          type="button"
          onClick={() => openSettings(true)}
          className="grid h-9 w-9 place-items-center rounded-lg text-ink-500 hover:bg-ink-100 hover:text-ink-800"
          aria-label="Settings"
          title="Settings (Ctrl/Cmd+,)"
        >
          <Settings2 size={18} />
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={handleFileChange}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Upload PDF (Ctrl/Cmd+O)"
          className="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-medium text-paper shadow-sm hover:bg-accent-600"
        >
          <Upload size={15} />
          Upload PDF
        </button>
      </div>
      <span className="hidden text-xs text-ink-400 md:inline">
        ({activeProfile?.baseUrl ?? 'no model'})
      </span>
    </header>
  );
}
