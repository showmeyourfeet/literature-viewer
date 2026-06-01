export type Orientation = 'horizontal' | 'vertical';

export type ContextMode = 'page' | 'selection' | 'full' | 'none';

export interface DocumentMeta {
  id: string;
  name: string;
  title?: string;
  authors?: string;
  pages: number;
  sizeBytes: number;
  createdAt: string;
  lastPage?: number;
}

export interface ChatMessage {
  id: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  createdAt: number;
  contextMode?: ContextMode;
  pageRef?: number;
  selectionRef?: string;
  status?: 'pending' | 'streaming' | 'done' | 'error';
  /** Codex（Responses API）profile 流式输出的思考摘要，逐段累积；openai profile 恒为空。 */
  reasoning?: string;
  /** user 消息附带的图片（data URL / http(s) URL）。多模态模型会消费。 */
  images?: string[];
  /**
   * 仅作前端展示、不参与后续对话上下文的消息。
   * 划词「翻译」这类一次性问答：结果留在界面给用户看，但下一轮普通对话
   * 组装 LLM 历史时会跳过它，避免无谓地反复发给模型。
   */
  excludeFromContext?: boolean;
}

/**
 * 同一篇文档下的一条独立对话。
 *
 * 设计目的：让用户在不污染上下文的情况下问几条不同方向的问题——比如
 * 一个 tab 问 method、另一个 tab 问 limitations、再另一个 tab 让 AI 翻译
 * abstract，互相不会基于对方的历史揣测意图。
 */
export interface ChatThread {
  id: string;
  /** 默认 "新对话"；首条 user message 发出后会自动派生为前 24 字 */
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface LlmProfile {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens?: number | null;
  extraHeaders?: Record<string, string>;
  /** 该 profile 下可快速切换的候选模型名（应包含当前 model）。 */
  models?: string[];
  /** 接口类型：'openai' = Chat Completions 兼容（默认）；'codex' = Responses API。 */
  apiType?: 'openai' | 'codex';
  /** 仅 codex：推理强度；null = 不指定。 */
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | null;
  /** 仅 codex：思考摘要粒度；null = 不指定。 */
  reasoningSummary?: 'auto' | 'concise' | 'detailed' | 'none' | null;
  /** 仅 codex：system-level instructions；null = 不指定。 */
  instructions?: string | null;
}

