import { useRef, type ChangeEvent } from 'react';
import { FileText, Trash2, Upload, X } from 'lucide-react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useChatStore } from '@/stores/useChatStore';
import { cn } from '@/lib/cn';
import { toast } from 'sonner';

export function HistoryDrawer() {
  const open = useSettingsStore((s) => s.historyOpen);
  const setOpen = useSettingsStore((s) => s.openHistory);
  const docs = useDocumentStore((s) => s.docs);
  const currentDocId = useDocumentStore((s) => s.currentDocId);
  const setCurrentDoc = useDocumentStore((s) => s.setCurrentDoc);
  const removeDoc = useDocumentStore((s) => s.removeDoc);

  // 与 TopHeader 同样的隐藏文件输入策略；保持组件级局部，不抽公共 hook。
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const meta = await useDocumentStore.getState().uploadDoc(file);
    if (meta) {
      toast.success(`已上传 ${meta.name}`);
      setOpen(false);
    } else {
      const err = useDocumentStore.getState().error ?? '上传失败';
      toast.error(err);
    }
  }

  async function handleRemove(id: string) {
    await removeDoc(id);
    // removeDoc 把错误写入 state.error，这里读取真值判定成功 / 失败。
    const err = useDocumentStore.getState().error;
    if (err) {
      toast.error(err);
    } else {
      toast.success('已删除');
    }
  }

  function handleSelectDoc(id: string) {
    setCurrentDoc(id);
    // 切换文档时清掉残留的 PDF 选区，避免 ContextToggle 沿用上一个文档的 selection。
    useChatStore.getState().setSelection(null);
    setOpen(false);
  }

  return (
    <div
      className={cn(
        'fixed inset-0 z-40 transition',
        open ? 'pointer-events-auto' : 'pointer-events-none',
      )}
    >
      <div
        onClick={() => setOpen(false)}
        className={cn(
          'absolute inset-0 bg-ink-900/30 backdrop-blur-sm transition-opacity',
          open ? 'opacity-100' : 'opacity-0',
        )}
      />
      <aside
        className={cn(
          'absolute left-0 top-0 flex h-full w-[360px] flex-col border-r border-ink-100 bg-paper shadow-popover transition-transform',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <header className="flex h-14 items-center justify-between border-b border-ink-100 px-4">
          <div>
            <h2 className="text-sm font-semibold text-ink-800">阅读历史</h2>
            <p className="text-[11px] text-ink-400">{docs.length} 篇文档</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="grid h-7 w-7 place-items-center rounded-md text-ink-500 hover:bg-ink-100"
          >
            <X size={15} />
          </button>
        </header>

        <div className="p-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={handleFileChange}
          />
          {/* TODO(task-19): 拖拽上传暂未实现，仅支持点击触发文件选择。 */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-ink-200 text-sm text-ink-600 hover:border-accent hover:text-accent"
          >
            <Upload size={14} />
            点击上传新 PDF
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3">
          <ul className="space-y-1">
            {docs.map((d) => (
              <li
                key={d.id}
                onClick={() => handleSelectDoc(d.id)}
                className={cn(
                  'group flex cursor-pointer items-start gap-3 rounded-lg p-2.5 text-sm',
                  d.id === currentDocId ? 'bg-accent/10' : 'hover:bg-ink-100/70',
                )}
              >
                <div className="grid h-9 w-7 shrink-0 place-items-center rounded bg-paper text-accent shadow-sm ring-1 ring-ink-100">
                  <FileText size={14} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-ink-800">{d.name}</div>
                  <div className="truncate text-[11px] text-ink-500">{d.title ?? '—'}</div>
                  <div className="mt-0.5 text-[11px] text-ink-400">
                    {d.pages} 页 · {formatSize(d.sizeBytes)}
                    {d.lastPage ? ` · 上次到第 ${d.lastPage} 页` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleRemove(d.id);
                  }}
                  className="hidden text-ink-400 hover:text-rose-500 group-hover:block"
                  title="移除"
                >
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

function formatSize(bytes: number) {
  const mb = bytes / 1024 / 1024;
  return `${mb.toFixed(1)} MB`;
}
