import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderSearch,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { fetchRepoTree, describeApiError } from '@/lib/api';
import { useChatStore } from '@/stores/useChatStore';
import { cn } from '@/lib/cn';
import type { RepoFileEntry, RepoSlot, RepoTree } from '@/types';

/** 估算 token：与后端 tokens.py 同源（4 字符 ≈ 1 token）。 */
function estTokens(bytes: number): number {
  return Math.floor(bytes / 4);
}

function fmtTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** 人类可读字节数。 */
function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

/** 目录树节点：目录聚合了其下所有文件路径（递归）与总字节数，便于整目录勾选与统计。 */
interface RepoDirNode {
  kind: 'dir';
  name: string;
  path: string;
  children: RepoNode[];
  filePaths: string[];
  size: number;
}
interface RepoFileNode {
  kind: 'file';
  name: string;
  path: string;
  size: number;
}
type RepoNode = RepoDirNode | RepoFileNode;

/** 把后端返回的扁平文件清单（相对 POSIX 路径）还原成目录树。 */
function buildTree(files: RepoFileEntry[]): RepoDirNode {
  const root: RepoDirNode = { kind: 'dir', name: '', path: '', children: [], filePaths: [], size: 0 };
  const dirMap = new Map<string, RepoDirNode>([['', root]]);

  for (const f of files) {
    const parts = f.path.split('/');
    let parent = root;
    let prefix = '';
    for (let i = 0; i < parts.length - 1; i++) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      let dir = dirMap.get(prefix);
      if (!dir) {
        dir = { kind: 'dir', name: parts[i], path: prefix, children: [], filePaths: [], size: 0 };
        dirMap.set(prefix, dir);
        parent.children.push(dir);
      }
      parent = dir;
    }
    parent.children.push({ kind: 'file', name: parts[parts.length - 1], path: f.path, size: f.size });
  }

  // 目录在前、文件在后，各自按名称排序；同时自底向上聚合文件路径与字节数。
  function finalize(dir: RepoDirNode) {
    dir.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const c of dir.children) {
      if (c.kind === 'dir') {
        finalize(c);
        dir.filePaths.push(...c.filePaths);
        dir.size += c.size;
      } else {
        dir.filePaths.push(c.path);
        dir.size += c.size;
      }
    }
  }
  finalize(root);
  return root;
}

/** 收集树中所有目录路径，用于「全部折叠」。 */
function collectDirPaths(dir: RepoDirNode, out: string[] = []): string[] {
  for (const c of dir.children) {
    if (c.kind === 'dir') {
      out.push(c.path);
      collectDirPaths(c, out);
    }
  }
  return out;
}

/** 支持半选（indeterminate）态的复选框。 */
function TriCheckbox({
  checked,
  indeterminate,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      className="shrink-0 accent-accent"
    />
  );
}

interface TreeNodeProps {
  node: RepoNode;
  depth: number;
  checked: Set<string>;
  collapsed: Set<string>;
  onToggleFile: (path: string) => void;
  onToggleDir: (node: RepoDirNode, on: boolean) => void;
  onToggleCollapse: (path: string) => void;
}

/** 递归渲染一个树节点：目录可折叠、整目录勾选；文件保持单独勾选。 */
function RepoTreeNode({
  node,
  depth,
  checked,
  collapsed,
  onToggleFile,
  onToggleDir,
  onToggleCollapse,
}: TreeNodeProps) {
  if (node.kind === 'file') {
    return (
      <label
        style={{ paddingLeft: depth * 16 + 12 }}
        className="flex cursor-pointer items-center gap-2 rounded-md py-1.5 pr-3 text-[13px] hover:bg-ink-50"
      >
        <input
          type="checkbox"
          checked={checked.has(node.path)}
          onChange={() => onToggleFile(node.path)}
          className="shrink-0 accent-accent"
        />
        <FileText size={13} className="shrink-0 text-ink-300" />
        <span className="min-w-0 flex-1 truncate text-ink-700">{node.name}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-ink-400">
          ~{fmtTokens(estTokens(node.size))} tok
        </span>
      </label>
    );
  }

  const total = node.filePaths.length;
  const sel = node.filePaths.reduce((n, p) => (checked.has(p) ? n + 1 : n), 0);
  const allChecked = total > 0 && sel === total;
  const indeterminate = sel > 0 && sel < total;
  const isCollapsed = collapsed.has(node.path);

  return (
    <div>
      <div
        style={{ paddingLeft: depth * 16 }}
        className="flex cursor-pointer items-center gap-1.5 rounded-md py-1.5 pr-3 text-[13px] hover:bg-ink-50"
        onClick={() => onToggleCollapse(node.path)}
      >
        <span className="grid h-4 w-4 shrink-0 place-items-center text-ink-400">
          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </span>
        <TriCheckbox
          checked={allChecked}
          indeterminate={indeterminate}
          onChange={() => onToggleDir(node, !allChecked)}
        />
        <Folder size={13} className="shrink-0 text-accent/70" />
        <span className="min-w-0 flex-1 truncate font-medium text-ink-700">{node.name}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-ink-400">
          {sel}/{total}
        </span>
      </div>
      {!isCollapsed &&
        node.children.map((child) => (
          <RepoTreeNode
            key={child.path}
            node={child}
            depth={depth + 1}
            checked={checked}
            collapsed={collapsed}
            onToggleFile={onToggleFile}
            onToggleDir={onToggleDir}
            onToggleCollapse={onToggleCollapse}
          />
        ))}
    </div>
  );
}

interface Props {
  onClose: () => void;
  /** 提供时为「编辑」模式：回填该来源并在确定时原地更新，而非新增。 */
  editSlot?: RepoSlot;
}

/**
 * 本地代码仓库上下文选择器：输入一个目录 / 文件的绝对路径，加载可读文件清单，
 * 勾选后作为一个来源写入 chatStore.repoSlots，随后每次发送都会注入这些文件。
 */
export function RepoPicker({ onClose, editSlot }: Props) {
  const addRepoSlots = useChatStore((s) => s.addRepoSlots);
  const updateRepoSlot = useChatStore((s) => s.updateRepoSlot);
  const removeRepoSlot = useChatStore((s) => s.removeRepoSlot);

  const [path, setPath] = useState(editSlot?.root ?? '');
  const [loading, setLoading] = useState(false);
  const [tree, setTree] = useState<RepoTree | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set(editSlot?.files ?? []));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const rootNode = useMemo(() => (tree ? buildTree(tree.files) : null), [tree]);

  async function load() {
    const p = path.trim();
    if (!p) return;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await fetchRepoTree(p);
      setTree(result);
      setCollapsed(new Set());
      // 默认全选（与既有勾选取交集，避免清掉用户之前的勾选）。
      const prev = new Set(checked);
      const next = new Set<string>();
      for (const f of result.files) {
        if (prev.size === 0 || prev.has(f.path)) next.add(f.path);
      }
      const finalChecked = next.size ? next : new Set(result.files.map((f) => f.path));
      setChecked(finalChecked);
      if (result.files.length === 0) toast.info('该路径下没有可读的文本/代码文件');
      if (result.truncated) toast.warning('文件过多，列表已截断');
    } catch (e) {
      const msg = describeApiError(e);
      setTree(null);
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }

  function toggle(p: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  }

  function setAll(on: boolean) {
    setChecked(on && tree ? new Set(tree.files.map((f) => f.path)) : new Set());
  }

  function toggleDir(node: RepoDirNode, on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      for (const p of node.filePaths) {
        if (on) next.add(p);
        else next.delete(p);
      }
      return next;
    });
  }

  function toggleCollapse(p: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  }

  function setAllCollapsed(on: boolean) {
    setCollapsed(on && rootNode ? new Set(collectDirPaths(rootNode)) : new Set());
  }

  function confirm() {
    if (!tree || checked.size === 0) {
      // 编辑模式下清空勾选 = 移除该来源；新增模式下直接关闭。
      if (editSlot) removeRepoSlot(editSlot.id);
      onClose();
      return;
    }
    const files = tree.files.filter((f) => checked.has(f.path)).map((f) => f.path);
    if (editSlot) {
      updateRepoSlot(editSlot.id, { root: tree.root, files });
    } else {
      addRepoSlots([{ id: crypto.randomUUID(), kind: 'repo', root: tree.root, files }]);
    }
    toast.success(`已附加 ${files.length} 个文件作为仓库上下文`);
    onClose();
  }

  function clearSelection() {
    if (editSlot) removeRepoSlot(editSlot.id);
    onClose();
  }

  const selectedTokens = tree
    ? tree.files
        .filter((f) => checked.has(f.path))
        .reduce((sum, f) => sum + estTokens(f.size), 0)
    : 0;
  const totalBytes = tree ? tree.files.reduce((sum, f) => sum + f.size, 0) : 0;

  return createPortal(
    <div
      role="dialog"
      aria-modal
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[85vh] max-h-[820px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-ink-100 bg-paper shadow-popover"
      >
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-100 px-5">
          <h2 className="flex shrink-0 items-center gap-2 text-sm font-semibold text-ink-800">
            <FolderSearch size={15} className="text-accent" />
            附加本地仓库上下文
          </h2>
          {/* 加载结果内联反馈：加载中 / 成功（绿勾 + 文件数 + 字节数）/ 失败（红叉）。 */}
          <div className="flex min-w-0 flex-1 items-center text-[12px]">
            {loading && (
              <span className="flex items-center gap-1 text-ink-400">
                <Loader2 size={13} className="animate-spin" />
                加载中…
              </span>
            )}
            {!loading && tree && (
              <span className="flex items-center gap-1.5 text-green-600">
                <CheckCircle2 size={14} />
                {tree.files.length} 个文件 · {fmtBytes(totalBytes)}
                {tree.truncated && <span className="text-amber-500">（已截断）</span>}
              </span>
            )}
            {!loading && loadError && (
              <span className="flex min-w-0 items-center gap-1.5 text-red-500" title={loadError}>
                <XCircle size={14} className="shrink-0" />
                <span className="truncate">加载失败：{loadError}</span>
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
              if (e.key === 'Enter') void load();
            }}
            placeholder="输入本地仓库目录或文件的绝对路径，如 /home/beta/projs/sws/lingbot-va"
            className="min-w-0 flex-1 rounded-lg border border-ink-200 bg-paper px-3 py-2 text-[13px] text-ink-800 outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || !path.trim()}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-[13px] text-paper transition hover:bg-accent-600 disabled:opacity-40"
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <FolderSearch size={14} />}
            加载
          </button>
        </div>

        {tree && (
          <div className="flex shrink-0 items-center justify-between border-b border-ink-100 bg-ink-50/50 px-5 py-2 text-[12px] text-ink-500">
            <span className="truncate" title={tree.root}>
              {tree.root}
            </span>
            <div className="flex shrink-0 items-center gap-3 pl-3">
              <button type="button" onClick={() => setAllCollapsed(false)} className="hover:text-accent">
                展开
              </button>
              <button type="button" onClick={() => setAllCollapsed(true)} className="hover:text-accent">
                折叠
              </button>
              <span className="text-ink-200">|</span>
              <button type="button" onClick={() => setAll(true)} className="hover:text-accent">
                全选
              </button>
              <button type="button" onClick={() => setAll(false)} className="hover:text-accent">
                全不选
              </button>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {!tree && (
            <div className="grid h-full place-items-center px-6 text-center text-[13px] text-ink-400">
              输入路径并加载，勾选要作为上下文的文件。
              <br />
              （仅放行 LV_REPO_ROOTS 白名单内的目录，默认你的 home 目录）
            </div>
          )}
          {rootNode?.children.map((child) => (
            <RepoTreeNode
              key={child.path}
              node={child}
              depth={0}
              checked={checked}
              collapsed={collapsed}
              onToggleFile={toggle}
              onToggleDir={toggleDir}
              onToggleCollapse={toggleCollapse}
            />
          ))}
        </div>

        <footer className="flex shrink-0 items-center justify-between border-t border-ink-100 px-5 py-3">
          <span className="text-[12px] text-ink-500">
            已选 {checked.size} 个文件 · 约 {fmtTokens(selectedTokens)} tokens
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={clearSelection}
              className="rounded-lg px-3 py-1.5 text-[13px] text-ink-500 transition hover:bg-ink-100"
            >
              清空
            </button>
            <button
              type="button"
              onClick={confirm}
              className={cn(
                'rounded-lg bg-accent px-4 py-1.5 text-[13px] text-paper transition hover:bg-accent-600',
              )}
            >
              确定
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
