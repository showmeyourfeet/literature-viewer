export type Orientation = 'horizontal' | 'vertical';

export type ContextMode = 'page' | 'selection' | 'full' | 'none';

/** 本地代码仓库上下文选区：根目录 + 选中的相对文件路径。 */
export interface RepoSelection {
  /** 后端解析后的绝对根目录。 */
  root: string;
  /** 相对 root 的 POSIX 风格文件路径列表。 */
  files: string[];
}

export type RepoSlotKind = 'repo' | 'file';

/**
 * 一个上下文来源槽位（支持多个并存）：
 * - `repo`：一个本地仓库目录 + 勾选的相对文件；
 * - `file`：单个文件（root 为其父目录，files 为 `[文件名]`）。
 */
export interface RepoSlot {
  id: string;
  kind: RepoSlotKind;
  /** 解析后的绝对根目录。 */
  root: string;
  /** 相对 root 的 POSIX 风格文件路径列表。 */
  files: string[];
}

/** 仓库文件树中的一个文件项。 */
export interface RepoFileEntry {
  path: string;
  size: number;
}

/** GET /api/repo/tree 的响应（camelCase）。 */
export interface RepoTree {
  root: string;
  isFile: boolean;
  files: RepoFileEntry[];
  truncated: boolean;
}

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
   * 本轮 LLM 返回的 token 用量（仅 assistant 消息、且上游回报时才有）。
   * 字段与 OpenAI Chat Completions `usage` 对齐；Codex（Responses API）的
   * input/output tokens 已在后端归一化为同名字段。
   * `cachedTokens` 为命中前缀缓存的输入 token（OpenAI 的
   * prompt_tokens_details.cached_tokens / DeepSeek 的 prompt_cache_hit_tokens /
   * Codex 的 input_tokens_details.cached_tokens）；上游不回报时为 null。
   */
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens: number | null;
  };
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
  /**
   * 模型上下文窗口大小（tokens）。仅用于聊天界面的「上下文用量」估算条；
   * 不参与请求体。未设置时前端按一个保守默认值（128K）展示。
   */
  contextWindow?: number | null;
  /** 接口类型：'openai' = Chat Completions 兼容（默认）；'codex' = Responses API。 */
  apiType?: 'openai' | 'codex';
  /** 仅 codex：推理强度；null = 不指定。 */
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | null;
  /** 仅 codex：思考摘要粒度；null = 不指定。 */
  reasoningSummary?: 'auto' | 'concise' | 'detailed' | 'none' | null;
  /** 仅 codex：system-level instructions；null = 不指定。 */
  instructions?: string | null;
}

