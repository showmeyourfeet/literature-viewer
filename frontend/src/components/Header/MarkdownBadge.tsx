/**
 * TopHeader 上的小徽章：显示当前文档的 MinerU markdown 转换状态。
 *
 * 行为：
 * - 文档切换时拉一次 status；之后若状态是 "进行中"，每 5s 轮询直到 done/failed/idle。
 * - 点击徽章可以「重新解析」（前提是已配置 token 且当前 state 不在 in-flight 列表）。
 * - 没配 token 时整个徽章不渲染，避免打扰未启用此功能的用户。
 */

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FileText, ImagePlus, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import {
  getMarkdownStatus,
  refetchMarkdownAssets,
  triggerMarkdown,
  type MinerUState,
} from '@/lib/api';
import { cn } from '@/lib/cn';

const IN_FLIGHT: ReadonlySet<MinerUState> = new Set([
  'pending',
  'uploading',
  'running',
  'converting',
]);

const POLL_INTERVAL_MS = 5_000;

export function MarkdownBadge() {
  const docId = useDocumentStore((s) => s.currentDocId);
  const token = useSettingsStore((s) => s.mineruToken);
  const [state, setState] = useState<MinerUState>('idle');
  const [error, setError] = useState<string | undefined>();
  const [hasImages, setHasImages] = useState(true);
  const timerRef = useRef<number | null>(null);
  /** 已自动补抽过的 (docId)：每篇文档每个会话只自动补一次，避免失败-重试-失败循环。 */
  const autoRefetchedRef = useRef<Set<string>>(new Set());

  // 切文档 / 切 token 时重置状态并重新拉一次。
  useEffect(() => {
    setState('idle');
    setError(undefined);
    setHasImages(true);
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (!docId || !token) return;

    let cancelled = false;
    async function tick() {
      if (!docId) return;
      try {
        const s = await getMarkdownStatus(docId);
        if (cancelled) return;
        setState(s.state);
        setError(s.error);
        setHasImages(s.has_images);
        // 终态：done / failed / idle 时停止轮询。
        if (!IN_FLIGHT.has(s.state) && timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        // 自动补抽：done 但缺图，且本会话未自动补过；后台静默执行，
        // 失败也不打扰用户，让手动按钮兜底。
        if (
          s.state === 'done' &&
          !s.has_images &&
          docId &&
          !autoRefetchedRef.current.has(docId)
        ) {
          autoRefetchedRef.current.add(docId);
          void refetchMarkdownAssets(docId, token)
            .then(() => {
              setHasImages(true);
              toast.success('已自动补抽 markdown 资源（图片）');
            })
            .catch(() => {
              // 静默：失败时不弹 toast，让用户在徽章旁的按钮手动重试。
            });
        }
      } catch {
        // 静默：状态接口偶发失败不弹 toast，避免打扰。
      }
    }
    void tick();
    timerRef.current = window.setInterval(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [docId, token]);

  if (!docId || !token) return null;

  async function handleRetrigger() {
    if (!docId) return;
    try {
      await triggerMarkdown(docId, token);
      setState('pending');
      setError(undefined);
      // 立即开启轮询；上面的 useEffect 不会因为 state 变化重新跑，所以手动建一次。
      if (timerRef.current === null) {
        timerRef.current = window.setInterval(async () => {
          try {
            const s = await getMarkdownStatus(docId);
            setState(s.state);
            setError(s.error);
            if (!IN_FLIGHT.has(s.state) && timerRef.current !== null) {
              window.clearInterval(timerRef.current);
              timerRef.current = null;
            }
          } catch {
            /* swallow */
          }
        }, POLL_INTERVAL_MS);
      }
      toast.success('已重新触发 markdown 转换');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '触发失败');
    }
  }

  const inFlight = IN_FLIGHT.has(state);
  const label = STATE_LABELS[state] ?? state;

  async function handleRefetchAssets() {
    if (!docId) return;
    try {
      await refetchMarkdownAssets(docId, token);
      setHasImages(true);
      toast.success('已补抽 markdown 资源（图片）');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '补抽失败：可能 batch 已过期，请直接重新触发解析');
    }
  }

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={inFlight ? undefined : handleRetrigger}
        disabled={inFlight}
        title={
          state === 'failed' && error
            ? `失败：${error}（点击重试）`
            : state === 'done'
              ? '已转换为 markdown，全文模式将使用结构化版本（点击重新解析）'
              : inFlight
                ? `${label}…（轮询中）`
                : '点击触发 markdown 转换'
        }
        className={cn(
          'flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] transition',
          state === 'done' && 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
          state === 'failed' && 'border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100',
          state === 'idle' && 'border-ink-200 bg-paper text-ink-500 hover:bg-ink-100',
          inFlight && 'border-accent/30 bg-accent/10 text-accent',
        )}
      >
        <Icon state={state} />
        <span>{label}</span>
      </button>
      {/* 仅在 done 状态且当前缺图时提供「补抽图片」入口。
          自动补抽通常会先把图片补回来，这个按钮只用于自动补抽失败的兜底。 */}
      {state === 'done' && !hasImages && (
        <button
          type="button"
          onClick={handleRefetchAssets}
          title="补抽图片资源（不重跑 vlm，命中 MinerU 缓存或本地缓存）"
          className="grid h-7 w-7 place-items-center rounded-md border border-ink-200 bg-paper text-ink-500 hover:bg-ink-100 hover:text-ink-800"
        >
          <ImagePlus size={12} />
        </button>
      )}
    </div>
  );
}

function Icon({ state }: { state: MinerUState }) {
  if (state === 'done') return <CheckCircle2 size={12} />;
  if (state === 'failed') return <XCircle size={12} />;
  if (state === 'idle') return <RefreshCw size={12} />;
  // 进行中三态共用 spinner
  if (IN_FLIGHT.has(state)) return <Loader2 size={12} className="animate-spin" />;
  return <FileText size={12} />;
}

const STATE_LABELS: Record<MinerUState, string> = {
  idle: 'MD 未生成',
  pending: '等待解析',
  uploading: '上传中',
  running: '解析中',
  converting: '导出中',
  done: 'MD 已就绪',
  failed: '解析失败',
};
