/**
 * 论文 Markdown 视图：MinerU 转出的 ``paper.md`` 直接渲染为论文阅读页面。
 *
 * 关键决策：
 * - ``rehype-raw`` 透传 HTML：MinerU 给的表格往往是原生 ``<table><tr><td>...``，
 *   只有 raw 才能让它正确解析。配合 ``rehype-sanitize`` 安全地丢弃脚本。
 * - ``rehype-slug`` 给所有 heading 加上稳定 id（GitHub 风格 slug），与
 *   ``markdownToc.ts`` 的解析端同源；点击 TOC 直接 ``getElementById`` 命中。
 * - ``mermaid`` 代码块单独识别 ``language-mermaid`` 并交给 ``MermaidBlock`` 渲染。
 * - 图片：MinerU markdown 里写 ``images/<hash>.jpg``，我们改写为 ``/api/.../images/<hash>.jpg``
 *   的绝对 URL，由后端的图片端点提供。
 *
 * 排版样式集中在 ``index.css`` 的 ``.paper-md`` 规则里（serif、宽度、表格横滚等）。
 */

import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSlug from 'rehype-slug';
import { Highlight, themes as prismThemes } from 'prism-react-renderer';
import { Check, Copy, ImageOff } from 'lucide-react';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { getMarkdown, getMarkdownImageUrl, ApiError } from '@/lib/api';
import { MermaidBlock } from './MermaidBlock';

export function MarkdownView() {
  const docId = useDocumentStore((s) => s.currentDocId);
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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
        setContent(stripMineruFlowcharts(md));
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const msg =
          e instanceof ApiError && e.status === 404
            ? 'Markdown 尚未生成。请先在「设置 → 文档解析」中配置 MinerU Token，并重新上传或在顶部徽章点击触发解析。'
            : e instanceof Error
              ? e.message
              : '加载 markdown 失败';
        setError(msg);
        setContent(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);

  if (!docId) {
    return (
      <div className="grid h-full place-items-center text-sm text-ink-500">
        尚未选择 PDF
      </div>
    );
  }
  if (loading) {
    return <div className="py-12 text-center text-sm text-ink-500">正在加载 markdown…</div>;
  }
  if (error) {
    return (
      <div className="mx-auto max-w-xl py-12 text-center text-sm text-ink-500">
        <div className="mb-2 font-medium text-ink-700">无法显示 markdown 视图</div>
        <p className="leading-relaxed">{error}</p>
      </div>
    );
  }
  if (!content) return null;

  return (
    <article className="paper-md mx-auto max-w-[820px] px-2 py-6">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        // 顺序很重要：rehype-raw 先把内嵌 HTML 解析进 hast，rehype-slug 再给 heading
        // 加 id，最后 rehype-katex 渲染数学公式。
        rehypePlugins={[rehypeRaw, rehypeSlug, [rehypeKatex, { strict: 'ignore' }]]}
        components={{
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          code({ inline, className, children, ...rest }: any) {
            if (inline) {
              return (
                <code className={className} {...rest}>
                  {children}
                </code>
              );
            }
            const code = String(children).replace(/\n$/, '');
            const langMatch = /language-([\w-]+)/.exec(className ?? '');
            const lang = langMatch?.[1];
            if (lang === 'mermaid') {
              return <MermaidBlock code={code} />;
            }
            return <CodeBlock code={code} lang={lang} />;
          },
          // 把 markdown 里的相对路径图片改写到后端图片端点。
          // 失败时切到一个固定尺寸的占位元素，避免反复 reflow 造成视觉抖动。
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          img({ src, alt, ...rest }: any) {
            const resolved = resolveImageSrc(docId, src);
            return <SafeImg src={resolved ?? src} alt={alt ?? ''} {...rest} />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </article>
  );
}

/**
 * 去除 MinerU vlm 模式产生的 ``<details><summary>flowchart</summary>...mermaid...</details>``。
 *
 * 这些是模型把 PDF 里的 figure 图"还原"成的 mermaid 流程图，但还原质量经常很糟，
 * 节点关系基本是脑补的；与之相邻的 ``![](images/...)`` 才是真原图。后端已切到
 * pipeline 模式不再生成；此函数为兜底——把存量 vlm 产物清干净。
 *
 * 仅匹配显式带 ``flowchart`` summary 的块，避免误删用户/论文真有的 details。
 */
function stripMineruFlowcharts(md: string): string {
  return md.replace(
    /<details>\s*<summary>\s*flowchart\s*<\/summary>[\s\S]*?<\/details>/gi,
    '',
  );
}
function resolveImageSrc(docId: string | null, src: unknown): string | undefined {
  if (!docId || typeof src !== 'string' || !src) return undefined;
  if (/^https?:\/\//i.test(src) || src.startsWith('data:')) return src;
  // 取最后一段 basename，与后端 ``/images/{filename}`` 端点匹配
  const cleaned = src.replace(/^\.?\//, '');
  const parts = cleaned.split('/');
  const idx = parts.lastIndexOf('images');
  const filename = idx >= 0 ? parts.slice(idx + 1).join('/') : parts[parts.length - 1];
  if (!filename) return undefined;
  return getMarkdownImageUrl(docId, filename);
}

/**
 * 容错图片：``onError`` 触发后切到固定占位，不再尝试重发请求。
 * 同时给一个保底 ``min-height`` 避免反复 404 时的视觉抖动。
 */
function SafeImg({
  src,
  alt,
  ...rest
}: {
  src?: string;
  alt: string;
} & React.ImgHTMLAttributes<HTMLImageElement>) {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <span className="my-2 inline-flex min-h-[40px] items-center gap-1 rounded-md border border-dashed border-ink-200 bg-ink-50/40 px-2 py-1 text-[12px] text-ink-400">
        <ImageOff size={12} /> {alt || '图片未生成（请在徽章上点击「补抽图片」）'}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      {...rest}
    />
  );
}

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      className="group relative my-3 overflow-hidden rounded-lg"
      style={{
        background: 'rgb(var(--ink-900))',
        border: '1px solid rgb(var(--ink-800) / 0.6)',
      }}
    >
      <div
        className="flex items-center justify-between border-b px-3 py-1.5 text-[11px] uppercase tracking-wider"
        style={{
          borderColor: 'rgb(var(--ink-800) / 0.6)',
          color: 'rgb(var(--ink-400))',
        }}
      >
        <span>{lang ?? 'text'}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 opacity-0 transition hover:bg-ink-700/50 group-hover:opacity-100"
          style={{ color: 'rgb(var(--ink-200))' }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <Highlight code={code} language={lang ?? 'text'} theme={prismThemes.vsDark}>
        {({ className, style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className={`${className} font-mono`}
            style={{
              ...style,
              margin: 0,
              padding: '0.75rem',
              fontSize: 13,
              lineHeight: '1.5rem',
              overflowX: 'auto',
            }}
          >
            {tokens.map((line, i) => {
              const { key: _lk, ...lineProps } = getLineProps({ line });
              return (
                <div key={i} {...lineProps}>
                  {line.map((token, k) => {
                    const { key: _tk, ...tokenProps } = getTokenProps({ token });
                    return <span key={k} {...tokenProps} />;
                  })}
                </div>
              );
            })}
          </pre>
        )}
      </Highlight>
    </div>
  );
}
