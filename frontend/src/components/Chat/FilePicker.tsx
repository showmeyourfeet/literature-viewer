import { useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, FilePlus2, Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { fetchRepoTree, describeApiError } from '@/lib/api';
import { useChatStore } from '@/stores/useChatStore';

/** 估算 token：与后端 tokens.py 同源（4 字符 ≈ 1 token）。 */
function estTokens(bytes: number): number {
  return Math.floor(bytes / 4);
}

function fmtTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

interface PickedFile {
  /** 绝对路径。 */
  path: string;
  size: number;
}

/** 一组绝对文件路径的最长公共目录段（用作 RepoSelection.root）。 */
function commonDirSegments(paths: string[]): string[] {
  if (paths.length === 0) return [];
  const dirSegs = paths.map((p) => p.split('/').slice(0, -1));
  let common = dirSegs[0];
  for (const d of dirSegs.slice(1)) {
    let i = 0;
    while (i < common.length && i < d.length && common[i] === d[i]) i++;
    common = common.slice(0, i);
  }
  return common;
}

interface Props {
  onClose: () => void;
}

/**
 * 散落文件选择器：按绝对路径逐个加几个文件作为上下文，无需先加载整个仓库根目录再勾选。
 *
 * 提交时把这些文件折算成一个 {@link RepoSelection}（root = 最长公共目录，files = 相对该目录的路径），
 * 复用既有的「代码仓库」上下文通道——后端 read_selection 对相对/绝对路径都能解析并做白名单校验。
 */
export function FilePicker({ onClose }: Props) {
  const addRepoSlots = useChatStore((s) => s.addRepoSlots);

  const [path, setPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [files, setFiles] = useState<PickedFile[]>([]);

  async function add() {
    const p = path.trim();
    if (!p) return;
    setLoading(true);
    try {
      const result = await fetchRepoTree(p);
      if (!result.isFile) {
        toast.error('请输入单个文件的路径（整个目录请用「代码仓库」）');
        return;
      }
      const entry = result.files[0];
      const abs = `${result.root}/${entry.path}`;
      if (files.some((f) => f.path === abs)) {
        toast.info('该文件已在列表中');
        setPath('');
        return;
      }
      setFiles((prev) => [...prev, { path: abs, size: entry.size }]);
      setPath('');
    } catch (e) {
      toast.error(describeApiError(e));
    } finally {
      setLoading(false);
    }
  }

  function remove(p: string) {
    setFiles((prev) => prev.filter((f) => f.path !== p));
  }

  function confirm() {
    if (files.length === 0) {
      onClose();
      return;
    }
    const common = commonDirSegments(files.map((f) => f.path));
    const root = common.join('/') || '/';
    const rel = files.map((f) => f.path.split('/').slice(common.length).join('/'));
    addRepoSlots([{ id: crypto.randomUUID(), kind: 'file', root, files: rel }]);
    toast.success(`已附加 ${files.length} 个文件作为上下文`);
    onClose();
  }

  const totalTokens = files.reduce((sum, f) => sum + estTokens(f.size), 0);

  return createPortal(
    <div
      role="dialog"
      aria-modal
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[70vh] max-h-[640px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-ink-100 bg-paper shadow-popover"
      >
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-100 px-5">
          <h2 className="flex shrink-0 items-center gap-2 text-sm font-semibold text-ink-800">
            <FilePlus2 size={15} className="text-accent" />
            附加单个文件
          </h2>
          <div className="flex min-w-0 flex-1 items-center text-[12px]">
            {files.length > 0 && (
              <span className="flex items-center gap-1.5 text-green-600">
                <CheckCircle2 size={14} />
                {files.length} 个文件 · 约 {fmtTokens(totalTokens)} tokens
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex items-center gap-2 border-b border-ink-100 px-5 py-3">
          <input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void add();
            }}
            placeholder="输入单个文件的绝对路径，如 /home/beta/projs/foo/src/main.py"
            className="min-w-0 flex-1 rounded-lg border border-ink-200 bg-paper px-3 py-2 text-[13px] text-ink-800 outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={() => void add()}
            disabled={loading || !path.trim()}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-[13px] text-paper transition hover:bg-accent-600 disabled:opacity-40"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            添加
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {files.length === 0 && (
            <div className="grid h-full place-items-center px-6 text-center text-[13px] text-ink-400">
              逐个输入文件路径并添加，适合挑选散落在不同位置的少量文件。
              <br />
              （仅放行 LV_REPO_ROOTS 白名单内的文件，默认你的 home 目录）
            </div>
          )}
          {files.map((f) => (
            <div
              key={f.path}
              className="flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] hover:bg-ink-50"
            >
              <span className="min-w-0 flex-1 truncate text-ink-700" title={f.path}>
                {f.path}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-ink-400">
                ~{fmtTokens(estTokens(f.size))} tok
              </span>
              <button
                type="button"
                onClick={() => remove(f.path)}
                title="移除"
                className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-ink-900/10 hover:text-ink-700"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>

        <footer className="flex shrink-0 items-center justify-between border-t border-ink-100 px-5 py-3">
          <span className="text-[12px] text-ink-500">
            已选 {files.length} 个文件 · 约 {fmtTokens(totalTokens)} tokens
          </span>
          <button
            type="button"
            onClick={confirm}
            className="rounded-lg bg-accent px-4 py-1.5 text-[13px] text-paper transition hover:bg-accent-600"
          >
            确定
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
