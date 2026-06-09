/**
 * SSE 流式客户端：用 `fetch` + `ReadableStream` 自己解码 `text/event-stream`。
 * 不能用浏览器内建的 `EventSource`，因为它不支持 POST + JSON body 与自定义 header。
 *
 * 协议（与 backend `app/utils/sse.py` / `routers/chat.py` 对齐）：
 *
 *     event: delta\n
 *     data: {"content":"..."}\n
 *     \n
 *     event: done\n
 *     data: {"finish_reason":"stop","usage":{...}}\n
 *     \n
 *
 * 错误事件：`event: error\ndata: {"message":"..."}`。
 *
 * 错误流向：
 * - 用户主动 `AbortController.abort()` → 静默退出，不调 onError。
 * - 网络失败 / 非 2xx / SSE error 事件 → 调 onError。
 */

import type { ContextMode, LlmProfile, RepoSelection } from '@/types';
import { API_BASE } from './api';

// -------- 公共请求 / 回调类型 --------

export interface StreamChatRequest {
  profile: LlmProfile;
  messages: {
    role: 'system' | 'user' | 'assistant';
    content: string;
    images?: string[];
  }[];
  docId?: string | null;
  contextMode: ContextMode;
  currentPage?: number | null;
  selection?: string | null;
  /** 默认 1000000（DeepSeek-V4 等 1M 上下文模型）；本地小模型由调用方覆盖。 */
  maxContextTokens?: number;
  /** 可选：本地代码仓库上下文（与 contextMode 正交，叠加注入）。 */
  repo?: (RepoSelection & { includeContent?: boolean }) | null;
}

export interface QuickActionRequest {
  profile: LlmProfile;
  action: 'explain' | 'translate' | 'summarize' | 'rewrite';
  text: string;
  docId?: string | null;
  currentPage?: number | null;
  targetLang?: string | null;
}

export interface StreamHandlers {
  onDelta: (chunk: string) => void;
  /** 仅 codex profile 会触发：思考摘要增量。openai profile 永不调用。 */
  onReasoning?: (chunk: string) => void;
  onDone: (meta: Record<string, unknown>) => void;
  onError: (message: string) => void;
  signal?: AbortSignal;
}

// -------- 内部工具 --------

interface BackendLlmConfig {
  base_url: string;
  api_key: string;
  model: string;
  temperature: number;
  max_tokens: number | null;
  extra_headers: Record<string, string> | null;
  api_type?: 'openai' | 'codex';
  reasoning_effort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | null;
  reasoning_summary?: 'auto' | 'concise' | 'detailed' | 'none' | null;
  instructions?: string | null;
}

/** camelCase profile → 后端 snake_case `LlmConfig`（与 `api.ts` 一致）。 */
function profileToConfig(p: LlmProfile): BackendLlmConfig {
  return {
    base_url: p.baseUrl,
    api_key: p.apiKey,
    model: p.model,
    temperature: p.temperature,
    max_tokens: p.maxTokens ?? null,
    extra_headers: p.extraHeaders ?? null,
    api_type: p.apiType ?? 'openai',
    reasoning_effort: p.reasoningEffort ?? null,
    reasoning_summary: p.reasoningSummary ?? null,
    instructions: p.instructions ?? null,
  };
}

/** fetch / reader.read() 在 abort 时抛出的标记。 */
function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/**
 * 把 fetch / reader 的异常翻译成面向用户的简短描述。
 * 浏览器 fetch 网络层失败（DNS / 离线 / CORS / 连接超时）会抛 `TypeError`，
 * 它的原始 message（如 "Failed to fetch"）对中文用户不友好，统一替换。
 */
function describeStreamError(err: unknown): string {
  if (err instanceof TypeError) return '无法连接到后端服务器';
  if (err instanceof Error) return err.message;
  return String(err);
}

/** 解析单个事件块：抽取 event 名与拼接后的 data。注释行 / 空行忽略。 */
function parseEventBlock(block: string): { event: string | null; data: string | null } {
  let event: string | null = null;
  const dataLines: string[] = [];
  for (const rawLine of block.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      // SSE 规范：`data: foo` 与 `data:foo` 等价；多行 data 用 \n 拼接
      const v = line.slice(5);
      dataLines.push(v.startsWith(' ') ? v.slice(1) : v);
    }
  }
  return { event, data: dataLines.length ? dataLines.join('\n') : null };
}

/** 解析 SSE 流：按 `\n\n` 切事件块，逐块回调 dispatch。 */
async function parseSSEStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal | undefined,
  dispatch: (event: string, data: string) => void,
): Promise<void> {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    if (signal?.aborted) return;
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx: number;
    while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      const { event, data } = parseEventBlock(block);
      if (event && data !== null) dispatch(event, data);
    }
  }
}

/** 公共 POST → SSE 解码循环；所有 abort 静默，其它错误走 onError。 */
async function postAndStream(
  path: string,
  body: unknown,
  handlers: StreamHandlers,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(body),
      signal: handlers.signal,
    });
  } catch (err) {
    if (isAbortError(err)) return;
    handlers.onError(describeStreamError(err));
    return;
  }

  if (!res.ok || !res.body) {
    handlers.onError(res.statusText || `HTTP ${res.status}`);
    return;
  }

  const reader = res.body.getReader();
  try {
    await parseSSEStream(reader, handlers.signal, (event, data) => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return; // 单个事件 JSON 损坏：跳过，继续读下一个
      }
      if (event === 'delta') {
        handlers.onDelta(typeof parsed.content === 'string' ? parsed.content : '');
      } else if (event === 'reasoning') {
        // codex 路径的思考摘要增量；openai 路径不会收到此事件。
        handlers.onReasoning?.(typeof parsed.content === 'string' ? parsed.content : '');
      } else if (event === 'done') {
        handlers.onDone(parsed);
      } else if (event === 'error') {
        handlers.onError(
          typeof parsed.message === 'string' ? parsed.message : 'unknown error',
        );
      }
      // 其它 event 名忽略（向前兼容）
    });
  } catch (err) {
    if (isAbortError(err)) return;
    handlers.onError(describeStreamError(err));
  }
}

// -------- 公开 API --------

/** POST `/chat/stream`，按 SSE 解码并通过 handlers 回调上报。 */
export async function streamChat(
  req: StreamChatRequest,
  handlers: StreamHandlers,
): Promise<void> {
  await postAndStream(
    '/chat/stream',
    {
      llm: profileToConfig(req.profile),
      messages: req.messages,
      doc_id: req.docId ?? null,
      context_mode: req.contextMode,
      current_page: req.currentPage ?? null,
      selection: req.selection ?? null,
      max_context_tokens: req.maxContextTokens ?? 1000000,
      repo: req.repo
        ? {
            root: req.repo.root,
            files: req.repo.files,
            include_content: req.repo.includeContent ?? true,
          }
        : null,
    },
    handlers,
  );
}

/** POST `/chat/quick-action`（解释 / 翻译 / 总结 / 改写），同样为 SSE。 */
export async function streamQuickAction(
  req: QuickActionRequest,
  handlers: StreamHandlers,
): Promise<void> {
  await postAndStream(
    '/chat/quick-action',
    {
      llm: profileToConfig(req.profile),
      action: req.action,
      text: req.text,
      doc_id: req.docId ?? null,
      current_page: req.currentPage ?? null,
      target_lang: req.targetLang ?? null,
    },
    handlers,
  );
}
