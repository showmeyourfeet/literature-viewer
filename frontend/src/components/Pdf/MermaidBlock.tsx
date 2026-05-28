/**
 * Mermaid 代码块渲染。
 *
 * 设计点：
 * - 全局只 ``mermaid.initialize`` 一次；渲染是异步的（mermaid 用 SVG 渲染器）。
 * - 渲染结果按 code hash 缓存到 module 级 Map：组件因父级状态变化而频繁
 *   unmount/remount 时也能瞬时显示，避免 SVG 反复消失—重画造成的抖动。
 * - 解析失败时退回展示原始代码，不让一处错误把整个 markdown 视图弄崩。
 */

import { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';

let initialized = false;
function ensureInit() {
  if (initialized) return;
  mermaid.initialize({
    startOnLoad: false,
    theme: 'default',
    securityLevel: 'strict',
    fontFamily: 'inherit',
  });
  initialized = true;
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

export function MermaidBlock({ code }: { code: string }) {
  const cacheKey = hashCode(code);
  const cached = svgCache.get(cacheKey);
  const [svg, setSvg] = useState<string | null>(cached ?? null);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(nextId());

  useEffect(() => {
    if (svgCache.has(cacheKey)) {
      // 命中缓存，跳过渲染。
      const v = svgCache.get(cacheKey)!;
      setSvg(v);
      setError(null);
      return;
    }
    let cancelled = false;
    ensureInit();
    mermaid
      .render(idRef.current, code)
      .then((res) => {
        if (cancelled) return;
        svgCache.set(cacheKey, res.svg);
        setSvg(res.svg);
        setError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'mermaid render failed');
      });
    return () => {
      cancelled = true;
    };
  }, [code, cacheKey]);

  if (error) {
    return (
      <div className="my-3 overflow-x-auto rounded-md border border-rose-200 bg-rose-50 p-3">
        <div className="mb-1 text-[11px] font-medium text-rose-600">mermaid 渲染失败：{error}</div>
        <pre className="text-[12px] leading-5 text-ink-700">{code}</pre>
      </div>
    );
  }
  if (!svg) {
    // 首次渲染：保留固定占位高度，避免渲染完成后造成大幅 reflow。
    return <div className="my-3 min-h-[120px] text-xs text-ink-400">渲染中…</div>;
  }
  return (
    <div
      className="my-4 flex justify-center overflow-x-auto rounded-md border border-ink-100 bg-paper p-4"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
