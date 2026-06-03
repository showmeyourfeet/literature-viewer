import { useMemo } from 'react';
import { Gauge, Zap } from 'lucide-react';
import { useChatStore } from '@/stores/useChatStore';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { cn } from '@/lib/cn';

/**
 * profile 未配置 contextWindow 时的默认窗口（tokens）。
 * 与后端 `max_context_tokens` 的默认值一致（1M：DeepSeek-V4 / Gemini 等）。
 */
const DEFAULT_CONTEXT_WINDOW = 1_000_000;
const NO_DOC_KEY = '__no_doc__';
const CELLS = 10;

/** 把 token 数格式化为紧凑可读形式：1234 → 1.2k，1_000_000 → 1.0M。 */
function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/**
 * 上下文第 i 格（0..9）点亮色：1–5 绿色由浅到深，6–10 红色由浅到深，
 * 像油表一样越往右越告警。
 */
function contextCellColor(index: number): string {
  const palette = [
    'bg-emerald-300',
    'bg-emerald-400',
    'bg-emerald-500',
    'bg-emerald-600',
    'bg-emerald-700',
    'bg-rose-300',
    'bg-rose-400',
    'bg-rose-500',
    'bg-rose-600',
    'bg-rose-700',
  ];
  return palette[index] ?? 'bg-rose-700';
}

/** 一条 10 格窄油表。`lit` 为点亮格数，`color(i)` 给出第 i 格颜色。 */
function Cells({ lit, color }: { lit: number; color: (i: number) => string }) {
  return (
    <div className="flex items-center gap-[2px]">
      {Array.from({ length: CELLS }, (_, i) => (
        <div
          key={i}
          className={cn(
            'h-2 w-1.5 rounded-[1px] transition-colors duration-300',
            i < lit ? color(i) : 'bg-ink-100',
          )}
        />
      ))}
    </div>
  );
}

/**
 * 上下文用量估算（右下角双行油表）：读取当前对话最近一轮 assistant 回复回报的
 * token 用量（后端在 SSE `done` 事件里带回，覆盖 OpenAI 兼容 / Codex 两条路径）。
 *
 * - 第一行：上下文占比（10 格，前 5 绿后 5 红逐格加深）+ used/window·%；
 * - 第二行：缓存命中（amber 油表）+ cached/% 占输入比例，取不到则 nan/nan。
 *
 * 三列网格（图标 / 油表 / 数值）让两行严格对齐。没有任何 usage 回报时不渲染。
 */
export function ContextMeter() {
  const docId = useDocumentStore((s) => s.currentDocId);
  const threadsByDoc = useChatStore((s) => s.threadsByDoc);
  const activeThreadByDoc = useChatStore((s) => s.activeThreadByDoc);

  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);

  const docKey = docId ?? NO_DOC_KEY;
  const activeId = activeThreadByDoc[docKey];

  const usage = useMemo(() => {
    const threads = threadsByDoc[docKey] ?? [];
    const thread = threads.find((t) => t.id === activeId);
    if (!thread) return null;
    // 取最近一条带 usage 的 assistant 消息（最新一轮即整段上下文规模）。
    for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
      const m = thread.messages[i];
      if (m.role === 'assistant' && m.usage) return m.usage;
    }
    return null;
  }, [threadsByDoc, docKey, activeId]);

  if (!usage) return null;

  const used = usage.totalTokens;
  const profile = profiles.find((p) => p.id === activeProfileId);
  const windowSize =
    profile?.contextWindow && profile.contextWindow > 0
      ? profile.contextWindow
      : DEFAULT_CONTEXT_WINDOW;

  const ratio = Math.min(used / windowSize, 1);
  const pct = Math.round(ratio * 100);
  const litCells = Math.max(1, Math.min(CELLS, Math.ceil(ratio * CELLS)));

  // 缓存命中：与上下文行同格式 cached/total · %（占本轮 total_tokens 比例）。
  // 取不到缓存数据则 nan/nan，且油表全灭。
  const cached = usage.cachedTokens;
  const hasCache = cached !== null && cached !== undefined && used > 0;
  const cacheRatio = hasCache ? Math.min(cached / used, 1) : 0;
  const cacheLit = hasCache ? Math.max(1, Math.min(CELLS, Math.ceil(cacheRatio * CELLS))) : 0;
  const cacheLabel = hasCache
    ? `${fmtTokens(cached)}/${fmtTokens(used)} · ${Math.round(cacheRatio * 100)}%`
    : 'nan/nan';

  return (
    <div className="mt-2 flex w-full items-center justify-end text-[11px]">
      {/* 上下文用量 */}
      <Gauge
        size={12}
        className={cn('mr-1.5 shrink-0', litCells > 5 ? 'text-rose-600' : 'text-emerald-600')}
      />
      <div className="shrink-0" title={`上下文用量 ${used} / ${windowSize} tokens`}>
        <Cells lit={litCells} color={contextCellColor} />
      </div>
      <span
        className={cn(
          'ml-1.5 shrink-0 tabular-nums',
          litCells > 5 ? 'text-rose-600' : 'text-ink-500',
        )}
      >
        {fmtTokens(used)}/{fmtTokens(windowSize)} · {pct}%
      </span>

      {/* 间隔：约 4 个油表格的宽度，把两组分开 */}
      <div className="w-8 shrink-0" />

      {/* 缓存命中 */}
      <Zap size={12} className="mr-1.5 shrink-0 text-amber-500" />
      <div className="shrink-0" title="本轮命中前缀缓存的 token / 占本轮总 token 比例（取不到则 nan/nan）">
        <Cells lit={cacheLit} color={() => 'bg-amber-400'} />
      </div>
      <span className="ml-1.5 shrink-0 tabular-nums text-ink-400">{cacheLabel}</span>
    </div>
  );
}
