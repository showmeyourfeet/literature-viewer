import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { useState, type ReactNode } from 'react';
import { Check, Code, Copy, Workflow } from 'lucide-react';
import { Highlight, themes as prismThemes } from 'prism-react-renderer';
import { MermaidBlock } from '@/components/Pdf/MermaidBlock';
import { cn } from '@/lib/cn';
import { readFencedCode } from '@/lib/mdFencedCode';
import { isDarkTheme } from '@/lib/themes';
import { useSettingsStore } from '@/stores/useSettingsStore';

/**
 * Markdown 渲染器：GFM + LaTeX（KaTeX）+ 代码高亮（prism-react-renderer）
 * + ```mermaid 代码块渲染成图（可切回源码复制）。
 * KaTeX CSS 由 `styles/index.css` 全局引入，这里不再重复 import。
 */
export function MarkdownRenderer({ content }: { content: string }) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: 'ignore' }]]}
        components={{
          // 块级代码在 pre 这层接管：react-markdown v9 起不再给 code 传 inline，
          // 只按 code 判断会把行内代码也渲染成整块面板，而且面板还会被套进
          // react-markdown 默认的 <pre> 里（双层边框）。
          // 行内代码保持默认渲染，样式（paper 底 + 内描边 chip）走 index.css。
          pre({ children }) {
            const info = readFencedCode(children);
            if (!info) return <pre>{children}</pre>;
            if (info.lang === 'mermaid') return <MermaidCodeBlock code={info.code} />;
            return <CodeBlock code={info.code} lang={info.lang} />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function CodeBlock({
  code,
  lang,
  actions,
  children,
}: {
  code: string;
  lang?: string;
  /** 头部额外按钮，放在 Copy 左边 */
  actions?: ReactNode;
  /** 自定义正文；不传时显示高亮源码 */
  children?: ReactNode;
}) {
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
        <div className="flex items-center gap-1">
          {actions}
          <HeaderButton
            onClick={() => {
              navigator.clipboard.writeText(code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? <Check size={9} /> : <Copy size={9} />}
            {copied ? 'Copied' : 'Copy'}
          </HeaderButton>
        </div>
      </div>
      {children != null ? (
        children
      ) : (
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
      )}
    </div>
  );
}

function HeaderButton({
  children,
  onClick,
  title,
  dimmed = true,
}: {
  children: ReactNode;
  onClick: () => void;
  title?: string;
  /** 默认只在悬停代码块时显形；false 表示常驻（弱化）显示 */
  dimmed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'flex h-4 items-center gap-0.5 rounded-sm px-1.5 transition hover:bg-ink-100 group-hover:opacity-100',
        dimmed ? 'opacity-0' : 'opacity-70',
      )}
      style={{ color: 'rgb(var(--ink-500))' }}
    >
      {children}
    </button>
  );
}

/**
 * mermaid 代码块：默认渲染成图，点头部的 Code / Diagram 在图与源码之间切换；
 * Copy 始终复制 mermaid 源码，方便粘贴到别处。
 */
function MermaidCodeBlock({ code }: { code: string }) {
  const [showSource, setShowSource] = useState(false);
  return (
    <CodeBlock
      code={code}
      lang="mermaid"
      actions={
        <HeaderButton
          dimmed={false}
          onClick={() => setShowSource((v) => !v)}
          title={showSource ? '渲染成图' : '显示 mermaid 源码'}
        >
          {showSource ? <Workflow size={9} /> : <Code size={9} />}
          {showSource ? 'Diagram' : 'Code'}
        </HeaderButton>
      }
    >
      {showSource ? null : <MermaidBlock code={code} framed={false} />}
    </CodeBlock>
  );
}
