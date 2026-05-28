import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Highlight, themes as prismThemes } from 'prism-react-renderer';

/**
 * Markdown 渲染器：GFM + LaTeX（KaTeX）+ 代码高亮（prism-react-renderer）。
 * KaTeX CSS 由 `styles/index.css` 全局引入，这里不再重复 import。
 */
export function MarkdownRenderer({ content }: { content: string }) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: 'ignore' }]]}
        components={{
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
            return <CodeBlock code={code} lang={lang} />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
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
