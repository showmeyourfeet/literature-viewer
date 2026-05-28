/// <reference types="vite/client" />
/**
 * 注册 pdfjs-dist 的 Web Worker。
 *
 * 这是一个**纯副作用**模块——不导出任何符号，调用方通过 `import '@/lib/pdfWorker'`
 * 引入即可生效。必须在任何 `<Document>` 渲染之前完成 import，否则 react-pdf
 * 在加载首个 PDF 时会回退到主线程解码，性能会非常差。
 *
 * 用 `new URL(specifier, import.meta.url)` 拿到 worker 资源 URL：这是
 * react-pdf 官方推荐写法，dev 与 prod 行为一致；相比 `?url` 后缀更稳，
 * 不会在 Vite dev server 下因 ES module worker 触发 CORS / mime 错误。
 */
import { pdfjs } from 'react-pdf';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();
