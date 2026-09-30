/**
 * Mermaid 代码块渲染。
 *
 * 设计点：
 * - 全局只 ``mermaid.initialize`` 一次；渲染是异步的（mermaid 用 SVG 渲染器）。
 *   切换应用主题（亮/暗）时重新 init，图的配色跟着走。
 * - 渲染结果按 code hash 缓存到 module 级 Map：组件因父级状态变化而频繁
 *   unmount/remount 时也能瞬时显示，避免 SVG 反复消失—重画造成的抖动。
 * - 渲染前等一小段静默期：chat 里的 mermaid 是流式逐字长出来的，
 *   不等它写完会一直拿半截语法去渲染。
 * - 解析失败时退回展示原始代码，不让一处错误把整个 markdown 视图弄崩。
 */

import { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import { cn } from '@/lib/cn';
import { isDarkTheme } from '@/lib/themes';
import { useSettingsStore } from '@/stores/useSettingsStore';

/** 内容变化后等这么久没再变，才真正渲染。 */
const RENDER_DELAY_MS = 250;

type MermaidTheme = 'default' | 'dark';

let initializedTheme: MermaidTheme | null = null;
function ensureInit(theme: MermaidTheme) {
  if (initializedTheme === theme) return;
  mermaid.initialize({
    startOnLoad: false,
    theme,
    securityLevel: 'strict',
    fontFamily: 'inherit',
  });
  initializedTheme = theme;
}

// 简易稳定 hash：djb2，足以做缓存 key（不用考虑碰撞攻击）。
function hashCode(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const svgCache = new Map<string, string>();

let counter = 0;
const nextId = () => `mermaid-${++counter}`;

export function MermaidBlock({
  code,
  framed = true,
}: {
  code: string;
  /** false：去掉自带的外框和外边距，交给调用方套壳（chat 的代码块）。 */
  framed?: boolean;
}) {
  const mermaidTheme: MermaidTheme = useSettingsStore((s) =>
    isDarkTheme(s.themeId) ? 'dark' : 'default',
  );
  const cacheKey = `${mermaidTheme}:${hashCode(code)}`;
  const [svg, setSvg] = useState<string | null>(() => svgCache.get(cacheKey) ?? null);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(nextId());

  useEffect(() => {
    // 内容变了先清错误：流式写到一半的语法错误不该闪红，旧图先留着。
    setError(null);
    const cached = svgCache.get(cacheKey);
    if (cached) {
      setSvg(cached);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      ensureInit(mermaidTheme);
      mermaid
        .render(idRef.current, code)
        .then((res) => {
          if (cancelled) return;
          svgCache.set(cacheKey, res.svg);
          setSvg(res.svg);
          setError(null);
        })
        .catch((e: unknown) => {
          // 渲染失败会在 body 上留个临时容器，顺手清掉，免得流式期间越积越多。
          document.getElementById(`d${idRef.current}`)?.remove();
          if (cancelled) return;
          setError(e instanceof Error ? e.message : 'mermaid render failed');
        });
    }, RENDER_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code, cacheKey, mermaidTheme]);

  if (error) {
    return (
      <div
        className={cn(
          'overflow-x-auto border border-rose-200 bg-rose-50 p-3',
          framed && 'my-3 rounded-md',
        )}
      >
        <div className="mb-1 text-[11px] font-medium text-rose-600">mermaid 渲染失败：{error}</div>
        <pre className="text-[12px] leading-5 text-ink-700">{code}</pre>
      </div>
    );
  }
  if (!svg) {
    // 首次渲染：保留固定占位高度，避免渲染完成后造成大幅 reflow。
    return (
      <div className={cn('min-h-[120px] text-xs text-ink-400', framed ? 'my-3' : 'p-3')}>
        渲染中…
      </div>
    );
  }
  return (
    <div
      className={cn(
        'flex justify-center overflow-x-auto bg-paper p-4',
        framed && 'my-4 rounded-md border border-ink-100',
      )}
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
