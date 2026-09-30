import { isValidElement, type ReactNode } from 'react';

/**
 * 从 react-markdown 生成的 ``<pre>`` 子节点里取出代码文本与语言。
 *
 * react-markdown v9 起不再给 ``code`` 组件传 ``inline``，因此块级代码必须在
 * ``pre`` 这层接管：只按 ``code`` 判断的话行内代码也会被当成代码块渲染。
 * ``<pre>`` 的唯一子节点就是 ``<code class="language-xxx">``，代码文本即其 children。
 *
 * 返回 ``null`` 表示这不是 markdown 围栏代码块（例如 ``rehype-raw`` 透传进来的
 * 原生 ``<pre>``），调用方原样渲染即可。
 */
export function readFencedCode(children: ReactNode): { code: string; lang?: string } | null {
  const child = Array.isArray(children) ? children[0] : children;
  if (!isValidElement<{ className?: string; children?: ReactNode }>(child)) return null;
  const { className, children: text } = child.props;
  if (text == null) return null;
  return {
    code: String(text).replace(/\n$/, ''),
    lang: /language-([\w-]+)/.exec(className ?? '')?.[1],
  };
}
