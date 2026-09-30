/**
 * REST 客户端：封装后端 `/api/...` 端点。
 * 仅负责 fetch + JSON 序列化 + snake_case ↔ camelCase 适配；
 * toast / 错误展示由 store 层在捕获 {@link ApiError} 后处理。
 * SSE / 流式接口不属于本模块，参见 `lib/sseClient.ts`。
 */

import type { DocumentMeta, LlmProfile, RepoTree } from '@/types';

const electronApiBase = window.literatureViewer?.apiBase;
const configuredApiBase = (import.meta as unknown as { env?: { VITE_API_BASE?: string } }).env
  ?.VITE_API_BASE;

export const API_BASE = (electronApiBase || configuredApiBase || 'http://127.0.0.1:8000/api')
  .replace(/\/+$/, '');

/** 后端非流式接口失败时统一抛出的错误。 */
export class ApiError extends Error {
  status: number;
  detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

/**
 * 把任意 thrown value 翻译为面向用户的简短描述。
 * 调用方（store / 组件）拿来直接喂 `toast.error(...)`。
 */
export function describeApiError(e: unknown): string {
  if (e instanceof ApiError) return e.detail || e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

// -------- 后端原始响应类型（snake_case） --------

/** 后端返回的 DocumentMeta；与 `backend/app/models/schemas.py` 对齐。 */
export interface BackendDocumentMeta {
  id: string;
  name: string;
  pages: number;
  size_bytes: number;
  created_at: string;
  title: string | null;
  authors: string | null;
}

interface BackendLlmConfig {
  base_url: string;
  api_key: string;
  model: string;
  temperature: number;
  max_tokens: number | null;
  extra_headers: Record<string, string> | null;
  models?: string[] | null;
  context_window?: number | null;
  api_type?: 'openai' | 'codex';
  reasoning_effort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | null;
  reasoning_summary?: 'auto' | 'concise' | 'detailed' | 'none' | null;
  instructions?: string | null;
}

interface BackendLlmProfile extends BackendLlmConfig {
  id: string;
  name: string;
}

interface BackendDefaultLlmProfileResponse {
  profile: BackendLlmProfile | null;
  profiles: BackendLlmProfile[];
  active_profile_id: string | null;
}

interface BackendTestResult {
  ok: boolean;
  latency_ms: number;
  model: string;
  message: string | null;
}

/** 模型连通性测试结果（前端 camelCase）。 */
export interface TestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  message: string | null;
}

export interface DefaultLlmProfiles {
  profile: LlmProfile | null;
  profiles: LlmProfile[];
  activeProfileId: string | null;
}

// -------- 内部工具 --------

/**
 * 通用 fetch 包装：拼 {@link API_BASE}、默认 `Accept: application/json`、
 * 把非 2xx 翻译为 {@link ApiError}（解析 `{detail}`），204 返回 `undefined`。
 * 上传时传 `FormData`，浏览器会自动设置正确的 multipart Content-Type。
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const url = path.startsWith('/') ? `${API_BASE}${path}` : path;
  const headers = new Headers(init?.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');

  const res = await fetch(url, { ...init, headers });

  if (!res.ok) {
    let detail: string | undefined;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await res.json();
      if (data && typeof data.detail === 'string') detail = data.detail;
    } catch {
      // 非 JSON 错误响应：保留 statusText 即可
    }
    throw new ApiError(res.status, detail || res.statusText, detail);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** snake_case → camelCase 适配（仅 DocumentMeta 字段不齐，其它接口已对齐）。 */
function adaptDoc(m: BackendDocumentMeta): DocumentMeta {
  return {
    id: m.id,
    name: m.name,
    pages: m.pages,
    sizeBytes: m.size_bytes,
    createdAt: m.created_at,
    title: m.title ?? undefined,
    authors: m.authors ?? undefined,
  };
}

/** camelCase 前端 profile → 后端扁平 `LlmConfig`。 */
function toBackendLlmConfig(profile: LlmProfile): BackendLlmConfig {
  return {
    base_url: profile.baseUrl,
    api_key: profile.apiKey,
    model: profile.model,
    temperature: profile.temperature,
    max_tokens: profile.maxTokens ?? null,
    extra_headers: profile.extraHeaders ?? null,
    models: profile.models ?? null,
    context_window: profile.contextWindow ?? null,
    api_type: profile.apiType ?? 'openai',
    reasoning_effort: profile.reasoningEffort ?? null,
    reasoning_summary: profile.reasoningSummary ?? null,
    instructions: profile.instructions ?? null,
  };
}

/** camelCase 前端 profile → 后端 profile。 */
function toBackendLlmConfigWithProfile(profile: LlmProfile): BackendLlmProfile {
  return {
    ...toBackendLlmConfig(profile),
    id: profile.id,
    name: profile.name,
  };
}

/** 后端默认 profile → 前端 camelCase profile。 */
function adaptLlmProfile(profile: BackendLlmProfile): LlmProfile {
  return {
    id: profile.id,
    name: profile.name,
    baseUrl: profile.base_url,
    apiKey: profile.api_key,
    model: profile.model,
    temperature: profile.temperature,
    maxTokens: profile.max_tokens,
    extraHeaders: profile.extra_headers ?? undefined,
    models: profile.models ?? undefined,
    contextWindow: profile.context_window ?? null,
    apiType: profile.api_type ?? 'openai',
    reasoningEffort: profile.reasoning_effort ?? null,
    reasoningSummary: profile.reasoning_summary ?? null,
    instructions: profile.instructions ?? null,
  };
}

// -------- 文档接口 --------

/** GET /documents */
export async function listDocuments(): Promise<DocumentMeta[]> {
  const data = await request<BackendDocumentMeta[]>('/documents');
  return data.map(adaptDoc);
}

/** GET /documents/{id} */
export async function getDocument(id: string): Promise<DocumentMeta> {
  const data = await request<BackendDocumentMeta>(`/documents/${encodeURIComponent(id)}`);
  return adaptDoc(data);
}

/** GET /repo/tree?path=... — 列出本地仓库可读文本文件清单。 */
export async function fetchRepoTree(path: string): Promise<RepoTree> {
  const data = await request<{
    root: string;
    is_file: boolean;
    files: { path: string; size: number }[];
    truncated: boolean;
  }>(`/repo/tree?path=${encodeURIComponent(path)}`);
  return {
    root: data.root,
    isFile: data.is_file,
    files: data.files,
    truncated: data.truncated,
  };
}

/** POST /documents/upload */
export async function uploadDocument(file: File): Promise<DocumentMeta> {
  const form = new FormData();
  form.append('file', file);
  const data = await request<BackendDocumentMeta>('/documents/upload', {
    method: 'POST',
    body: form,
  });
  return adaptDoc(data);
}

/** DELETE /documents/{id} */
export async function deleteDocument(id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(`/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** GET /documents/{id}/pages/{page}/text */
export async function getPageText(
  id: string,
  page: number,
): Promise<{ page: number; text: string }> {
  return request<{ page: number; text: string }>(
    `/documents/${encodeURIComponent(id)}/pages/${page}/text`,
  );
}

/** GET /documents/{id}/text?from=&to= ；空参数省略。 */
export async function getFullText(
  id: string,
  opts?: { from?: number; to?: number },
): Promise<{ pages: { page: number; text: string }[] }> {
  const qs = new URLSearchParams();
  if (opts?.from !== undefined) qs.set('from', String(opts.from));
  if (opts?.to !== undefined) qs.set('to', String(opts.to));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return request<{ pages: { page: number; text: string }[] }>(
    `/documents/${encodeURIComponent(id)}/text${suffix}`,
  );
}

// -------- MinerU markdown 接口 --------

/**
 * MinerU 转换状态。``idle`` = 从未触发；其它见后端 ``mineru_service.MinerUState``。
 */
export type MinerUState =
  | 'idle'
  | 'pending'
  | 'uploading'
  | 'running'
  | 'converting'
  | 'done'
  | 'failed';

export interface MinerUStatus {
  state: MinerUState;
  batch_id?: string;
  error?: string;
  has_markdown: boolean;
  has_images: boolean;
}

/** POST /documents/{id}/markdown — 触发 MinerU 转换（异步）。 */
export async function triggerMarkdown(id: string, token: string): Promise<{ state: string }> {
  return request(`/documents/${encodeURIComponent(id)}/markdown`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

/** POST /documents/{id}/markdown/refetch — 不重跑 vlm，仅补抽 paper.md / images。 */
export async function refetchMarkdownAssets(id: string, token: string): Promise<{ ok: true }> {
  return request(`/documents/${encodeURIComponent(id)}/markdown/refetch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

/** GET /documents/{id}/markdown/status — 查询当前转换状态。 */
export async function getMarkdownStatus(id: string): Promise<MinerUStatus> {
  return request(`/documents/${encodeURIComponent(id)}/markdown/status`);
}

/** GET /documents/{id}/markdown — 取最终 markdown 内容（成功后才有）。 */
export async function getMarkdown(id: string): Promise<string> {
  const url = `${API_BASE}/documents/${encodeURIComponent(id)}/markdown`;
  const res = await fetch(url, { headers: { Accept: 'text/plain' } });
  if (!res.ok) {
    throw new ApiError(res.status, res.statusText);
  }
  return res.text();
}

/**
 * 给 markdown 图片用的绝对 URL。MinerU 的 markdown 引用形如
 * ``images/<hash>.jpg``，渲染前我们把它改写成这个端点。
 */
export function getMarkdownImageUrl(id: string, filename: string): string {
  return `${API_BASE}/documents/${encodeURIComponent(id)}/markdown/images/${encodeURIComponent(
    filename,
  )}`;
}

/** GET /documents/{id}/markdown/images/{filename}/path —— 返回图片在本机的绝对路径。 */
export async function getMarkdownImagePath(id: string, filename: string): Promise<string> {
  const data = await request<{ path: string }>(
    `/documents/${encodeURIComponent(id)}/markdown/images/${encodeURIComponent(filename)}/path`,
  );
  return data.path;
}

/**
 * 给 react-pdf 用的 PDF 文件 URL（不走 fetch 包装，调用方直接当作 `file` prop 用）。
 * 在 task 20 的 `<Document file={fileUrl}>` 中使用。
 */
export function getDocumentFileUrl(id: string): string {
  return `${API_BASE}/documents/${encodeURIComponent(id)}/file`;
}

// -------- 模型接口 --------

/** GET /models/default */
export async function getDefaultLlmProfiles(): Promise<DefaultLlmProfiles> {
  const data = await request<BackendDefaultLlmProfileResponse>('/models/default');
  return {
    profile: data.profile ? adaptLlmProfile(data.profile) : null,
    profiles: data.profiles.map(adaptLlmProfile),
    activeProfileId: data.active_profile_id,
  };
}

/** POST /models/profiles */
export async function saveLlmProfile(profile: LlmProfile): Promise<DefaultLlmProfiles> {
  const data = await request<BackendDefaultLlmProfileResponse>('/models/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(toBackendLlmConfigWithProfile(profile)),
  });
  return {
    profile: data.profile ? adaptLlmProfile(data.profile) : null,
    profiles: data.profiles.map(adaptLlmProfile),
    activeProfileId: data.active_profile_id,
  };
}

/** POST /models/active-profile */
export async function saveActiveLlmProfile(profileId: string | null): Promise<void> {
  await request<BackendDefaultLlmProfileResponse>('/models/active-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile_id: profileId }),
  });
}

/** DELETE /models/profiles/{id} */
export async function deleteLlmProfile(profileId: string): Promise<void> {
  await request<BackendDefaultLlmProfileResponse>(
    `/models/profiles/${encodeURIComponent(profileId)}`,
    { method: 'DELETE' },
  );
}

/** POST /models/test */
export async function testModel(profile: LlmProfile): Promise<TestResult> {
  const body = toBackendLlmConfig(profile);
  const data = await request<BackendTestResult>('/models/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return {
    ok: data.ok,
    latencyMs: data.latency_ms,
    model: data.model,
    message: data.message,
  };
}

// -------- 归档接口 --------

/** 发往后端的单条归档消息（仅取归档需要的字段）。 */
interface ArchiveMessagePayload {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** POST /archive/conversation 的响应。 */
export interface ArchiveResult {
  path: string;
  filename: string;
}

/**
 * POST /archive/conversation —— 把当前对话交给 LLM 整理成复盘笔记并落盘。
 *
 * 后端会调用 LLM 生成总结，可能耗时较久（无流式）；调用方应展示 loading 态。
 */
export async function archiveConversation(params: {
  profile: LlmProfile;
  messages: ArchiveMessagePayload[];
  docTitle?: string | null;
  threadTitle?: string | null;
}): Promise<ArchiveResult> {
  return request<ArchiveResult>('/archive/conversation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      llm: toBackendLlmConfig(params.profile),
      messages: params.messages,
      doc_title: params.docTitle ?? null,
      thread_title: params.threadTitle ?? null,
    }),
  });
}
