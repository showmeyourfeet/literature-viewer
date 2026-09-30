/**
 * 论文 Markdown 视图：MinerU 转出的 ``paper.md`` 直接渲染为论文阅读页面。
 *
 * 关键决策：
 * - ``rehype-raw`` 透传 HTML：MinerU 的表格往往是原生 ``<table><tr><td>...``，
 *   只有 raw 才能让它正确解析。
 * - ``rehype-slug`` 给所有 heading 加上稳定 id（GitHub 风格 slug），与
 *   ``markdownToc.ts`` 同源，TOC 跳转直接 ``getElementById`` 命中。
 * - ``mermaid`` 代码块单独识别 ``language-mermaid`` 并交给 ``MermaidBlock`` 渲染。
 * - 图片：MinerU markdown 里写 ``images/<hash>.jpg``，改写为 ``/api/.../images/...``
 *   的绝对 URL，由后端的图片端点提供。
 *
 * 公式（行内 / 块级）点击即就地展开原始 LaTeX 源（仿 Obsidian），由
 * ``rehypeMathSource`` 把 KaTeX annotation 贴到节点上、``MathBlock`` 实现交互。
 * 图片 hover 浮出「复制本机路径」按钮。
 *
 * 排版样式集中在 ``index.css`` 的 ``.paper-md`` 规则里。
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
import { toast } from 'sonner';
import { useDocumentStore } from '@/stores/useDocumentStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { isDarkTheme } from '@/lib/themes';
import { getMarkdown, getMarkdownImageUrl, getMarkdownImagePath, ApiError } from '@/lib/api';
import { readFencedCode } from '@/lib/mdFencedCode';
import { rehypeMathSource } from '@/lib/rehypeMathSource';
import { MathBlock } from './MathBlock';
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
      <div className="grid h-full place-items-center text-sm text-ink-500">尚未选择 PDF</div>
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
    <article className="paper-md mx-auto max-w-[820px] px-2">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        // 顺序很重要：rehype-raw 先把内嵌 HTML 解析进 hast，rehype-slug 再给 heading
        // 加 id，rehype-katex 渲染公式，最后 rehypeMathSource 把原始 LaTeX 贴回节点。
        rehypePlugins={[
          rehypeRaw,
          rehypeSlug,
          [rehypeKatex, { strict: 'ignore' }],
          rehypeMathSource,
        ]}
        components={{
          // 块级代码在 pre 这层接管：react-markdown v9 起不再给 code 传 inline，
          // 只按 code 判断会把行内代码也渲染成整块面板，而且面板还会被套进
          // react-markdown 默认的 <pre> 里（双层边框）。
          // 行内代码保持默认渲染，样式（paper 底 + 内描边 chip）走 index.css。
          pre({ children }) {
            const info = readFencedCode(children);
            // rehype-raw 透传进来的原生 <pre> 走这里，原样渲染
            if (!info) return <pre>{children}</pre>;
            if (info.lang === 'mermaid') return <MermaidBlock code={info.code} />;
            return <CodeBlock code={info.code} lang={info.lang} />;
          },
          // 公式（行内 .katex / 块级 .katex-display）：``rehypeMathSource`` 已把原始
          // LaTeX 贴到节点的 ``data-math-source`` 上。命中则包一层 ``MathBlock``
          // 提供「点击展开源码」；否则透传普通 span。
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          span({ node, className, children, ...rest }: any) {
            const props = node?.properties ?? {};
            const source: string | undefined = props.dataMathSource;
            if (source == null) {
              return (
                <span className={className} {...rest}>
                  {children}
                </span>
              );
            }
            return (
              <MathBlock source={source} display={props.dataMathDisplay === 'true'}>
                <span className={className} {...rest}>
                  {children}
                </span>
              </MathBlock>
            );
          },
          // 图片：用 SafeImg 容错 + hover 浮出「复制本机路径」按钮。
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          img({ src, alt, ...rest }: any) {
            const resolved = resolveImageSrc(docId, src);
            const filename = extractImgBasename(src);
            return (
              <ImageBlock docId={docId} filename={filename}>
                <SafeImg src={resolved ?? src} alt={alt ?? ''} {...rest} />
              </ImageBlock>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </article>
  );
}

function extractImgBasename(src: unknown): string | undefined {
  if (typeof src !== 'string' || !src) return undefined;
  if (/^https?:\/\//i.test(src) || src.startsWith('data:')) return undefined;
  const cleaned = src.replace(/^\.?\//, '');
  const lastSlash = cleaned.lastIndexOf('/');
  return lastSlash >= 0 ? cleaned.slice(lastSlash + 1) : cleaned;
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
 * 图片 hover 浮窗：提供「复制图片本机绝对路径」（用于丢给本地 AI 工具读图）。
 * 拿不到 docId / filename 时透明降级，仅渲染图片本身。
 */
function ImageBlock({
  docId,
  filename,
  children,
}: {
  docId: string | null;
  filename: string | undefined;
  children: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  if (!docId || !filename) {
    return <>{children}</>;
  }

  async function handleCopyPath() {
    if (!docId || !filename) return;
    try {
      const absPath = await getMarkdownImagePath(docId, filename);
      await navigator.clipboard.writeText(absPath);
      setCopied(true);
      toast.success('已复制图片本机路径');
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '复制路径失败');
    }
  }

  return (
    <span className="group relative inline-block">
      {children}
      <span
        className="pointer-events-none absolute right-1 top-1 z-20 flex items-center gap-1 rounded-md bg-paper px-1 py-0.5 text-[11px] text-ink-600 opacity-0 shadow-md ring-1 ring-ink-200 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100"
        onMouseEnter={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={handleCopyPath}
          title="复制图片在本机的绝对路径（用于丢给本地 AI 工具读图）"
          className="flex items-center gap-0.5 rounded px-1 hover:bg-ink-100 hover:text-ink-800"
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          路径
        </button>
      </span>
    </span>
  );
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
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} {...rest} />;
}

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  const dark = useSettingsStore((s) => isDarkTheme(s.themeId));
  return (
    <div className="lv-inset group relative my-3 overflow-hidden rounded-lg">
      <div
        className="flex h-5 items-center justify-between border-b px-2.5 text-[8px] leading-none uppercase tracking-[0.12em]"
        style={{
          borderColor: 'rgb(var(--ink-200) / 0.7)',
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
          className="flex h-4 items-center gap-0.5 rounded-sm px-1.5 opacity-0 transition hover:bg-ink-100 group-hover:opacity-100"
          style={{ color: 'rgb(var(--ink-500))' }}
        >
          {copied ? <Check size={9} /> : <Copy size={9} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <Highlight
        code={code}
        language={lang ?? 'text'}
        theme={dark ? prismThemes.vsDark : prismThemes.github}
      >
        {({ className, style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className={`${className} font-mono`}
            style={{
              ...style,
              // 背景交给外层的 .lv-inset，别让高亮主题自带的底色盖上来
              background: 'transparent',
              margin: 0,
              padding: '0.75rem',
              fontSize: 13,
              lineHeight: '1.5rem',
              overflowX: 'auto',
              boxShadow: 'none',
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
