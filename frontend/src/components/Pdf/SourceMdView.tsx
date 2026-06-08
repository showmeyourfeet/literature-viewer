/**
 * Markdown 源码视图：直接展示 MinerU 转出的 ``paper.md`` 原文。
 *
 * - 不做 markdown / KaTeX / mermaid 解析；等宽字体 + 自动换行 + 全文复制按钮。
 * - 纯阅读 / 复制用途；公式源码的就地查看已在「Markdown 视图」里点击公式实现。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { getMarkdown, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';

export function SourceMdView() {
  const docId = useDocumentStore((s) => s.currentDocId);

  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!docId) {
      setContent(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    getMarkdown(docId)
      .then((md) => {
        if (cancelled) return;
        setContent(md);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(
          e instanceof ApiError && e.status === 404
            ? 'Markdown 尚未生成。请先在「设置 → 文档解析」中配置 MinerU Token。'
            : e instanceof Error
              ? e.message
              : '加载源码失败',
        );
        setContent(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  const lines = useMemo(() => (content ? content.split('\n') : []), [content]);

  function handleCopyAll() {
    if (!content) return;
    navigator.clipboard.writeText(content).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      },
      () => undefined,
    );
  }

  if (!docId) {
    return (
      <div className="grid h-full place-items-center text-sm text-ink-500">尚未选择 PDF</div>
    );
  }
  if (loading) {
    return <div className="py-12 text-center text-sm text-ink-500">正在加载源码…</div>;
  }
  if (error) {
    return (
      <div className="mx-auto max-w-xl py-12 text-center text-sm text-ink-500">
        <div className="mb-2 font-medium text-ink-700">无法显示源码</div>
        <p className="leading-relaxed">{error}</p>
      </div>
    );
  }
  if (!content) return null;

  return (
    <div ref={containerRef} className="relative mx-auto max-w-[860px]">
      <div className="sticky top-0 z-10 mb-2 flex justify-end">
        <button
          type="button"
          onClick={handleCopyAll}
          className={cn(
            'flex h-7 items-center gap-1 rounded-md border border-ink-200 bg-paper px-2 text-[11px]',
            'text-ink-600 shadow-sm hover:bg-ink-100 hover:text-ink-800',
          )}
          title="复制全文"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? '已复制' : '复制全文'}
        </button>
      </div>
      <div
        className={cn(
          'rounded-md border border-ink-100 bg-paper p-4 font-mono text-[13px] leading-6 text-ink-800',
        )}
      >
        {lines.map((text, idx) => (
          <div key={idx} className="whitespace-pre-wrap break-words">
            {text || '\u200b'}
          </div>
        ))}
      </div>
    </div>
  );
}
