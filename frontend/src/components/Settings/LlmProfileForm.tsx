import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, Loader2, Plug, Plus, Save, Star, X } from 'lucide-react';
import type { LlmProfile } from '@/types';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { cn } from '@/lib/cn';
import { toast } from 'sonner';

/**
 * 预设按钮：顺序锁定为 OpenAI → DeepSeek → Ollama → SiliconFlow → Together（Requirement 7.2）。
 * 内置在组件文件，避免再次依赖 mockData。
 */
type LlmPreset = { name: string; baseUrl?: string; model?: string; apiKey?: string };

const LLM_PRESETS: LlmPreset[] = [
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b', apiKey: 'ollama' },
  { name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  {
    name: 'Together',
    baseUrl: 'https://api.together.xyz/v1',
    model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  },
];

/** 「测试连接」四态：idle / loading / ok+latency / fail+message。 */
type TestStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; latencyMs: number; model: string }
  | { kind: 'fail'; message: string };

interface Props {
  /** 当前编辑的 profile（来自 store 或 SettingsModal 维护的 pending 草稿）。 */
  profile: LlmProfile;
  /** 点击保存时由父组件落库；其内部可能因校验失败而抛错，由本组件就地展示。 */
  onChange: (p: LlmProfile) => void | Promise<void>;
}

export function LlmProfileForm({ profile, onChange }: Props) {
  const [draft, setDraft] = useState<LlmProfile>(profile);
  const [showKey, setShowKey] = useState(false);
  const [status, setStatus] = useState<TestStatus>({ kind: 'idle' });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [newModel, setNewModel] = useState('');

  // 父组件切换到另一条 profile 时，重置本地草稿与瞬态状态。
  // codex profile 若缺 reasoning summary，按下拉框显示的默认值回填。
  // reasoning effort 已移交顶栏「推理强度」快捷设置，表单不再拥有该字段
  //（draft 仍通过展开保留其值，保存时原样回写，不会被清空）。
  useEffect(() => {
    const isCodexProfile = (profile.apiType ?? 'openai') === 'codex';
    setDraft(
      isCodexProfile
        ? {
            ...profile,
            reasoningSummary: profile.reasoningSummary ?? 'auto',
          }
        : profile,
    );
    setStatus({ kind: 'idle' });
    setSaveError(null);
    setSaving(false);
    setShowKey(false);
    setNewModel('');
  }, [profile.id]);

  const dirty =
    draft.name !== profile.name ||
    draft.baseUrl !== profile.baseUrl ||
    draft.apiKey !== profile.apiKey ||
    draft.model !== profile.model ||
    !sameModels(draft, profile) ||
    draft.temperature !== profile.temperature ||
    (draft.maxTokens ?? null) !== (profile.maxTokens ?? null) ||
    (draft.contextWindow ?? null) !== (profile.contextWindow ?? null) ||
    (draft.apiType ?? 'openai') !== (profile.apiType ?? 'openai') ||
    (draft.reasoningSummary ?? null) !== (profile.reasoningSummary ?? null) ||
    (draft.instructions ?? null) !== (profile.instructions ?? null);

  const isCodex = (draft.apiType ?? 'openai') === 'codex';
  const models = modelList(draft);

  function patch<K extends keyof LlmProfile>(k: K, v: LlmProfile[K]) {
    setDraft((d) => ({ ...d, [k]: v }));
  }

  /** 追加一个候选模型（去重）；首个模型自动设为当前 model。 */
  function addModel() {
    const name = newModel.trim();
    if (!name) return;
    setDraft((d) => {
      const list = modelList(d);
      if (list.includes(name)) return d;
      const next = [...list, name];
      return { ...d, models: next, model: d.model?.trim() ? d.model : name };
    });
    setNewModel('');
  }

  /** 移除一个候选模型；若移除的是当前 model，则回退到列表第一个。 */
  function removeModel(name: string) {
    setDraft((d) => {
      const next = modelList(d).filter((m) => m !== name);
      const model = d.model === name ? next[0] ?? '' : d.model;
      return { ...d, models: next, model };
    });
  }

  /** 把某个候选模型设为当前 model（保存后即生效 / 顶栏默认选中）。 */
  function setCurrentModel(name: string) {
    setDraft((d) => ({ ...d, model: name }));
  }

  /**
   * 切换 API 类型。切到 codex 时补上 reasoning 默认值：summary 供表单下拉显示，
   * effort 供顶栏「推理强度」快捷设置显示（否则新建 codex profile 的 effort 为 null）。
   */
  function selectApiType(next: NonNullable<LlmProfile['apiType']>) {
    setDraft((d) =>
      next === 'codex'
        ? {
            ...d,
            apiType: 'codex',
            reasoningEffort: d.reasoningEffort ?? 'medium',
            reasoningSummary: d.reasoningSummary ?? 'auto',
          }
        : { ...d, apiType: next },
    );
  }

  function applyPreset(p: LlmPreset) {
    setDraft((d) => {
      const model = p.model ?? d.model;
      const list = modelList(d);
      const models = model && !list.includes(model) ? [...list, model] : list;
      return {
        ...d,
        name: d.name?.trim() ? d.name : p.name,
        baseUrl: p.baseUrl ?? d.baseUrl,
        model,
        models,
        apiKey: p.apiKey ?? d.apiKey,
      };
    });
  }

  /** 本地预校验（与 store.validateProfile / 后端 _normalize_profile 同步）。 */
  function localValidate(p: LlmProfile): string | null {
    if (!p.name || !p.name.trim()) {
      return 'Profile 名称不能为空';
    }
    if (!/^https?:\/\//i.test(p.baseUrl)) {
      return 'Base URL 需以 http:// 或 https:// 开头';
    }
    if (!p.apiKey || !p.apiKey.trim()) {
      return 'API Key 不能为空';
    }
    if (!p.model || !p.model.trim()) {
      return '至少需要一个模型';
    }
    if (!(p.temperature >= 0 && p.temperature <= 2)) {
      return 'Temperature 需在 [0, 2] 之间';
    }
    return null;
  }

  async function save() {
    // 客户端预校验：在发请求前就给出明确的字段级提示，避免后端
    // 「Incomplete LLM profile」这类含糊错误（最常见的是漏填 API Key）。
    const localErr = localValidate(draft);
    if (localErr) {
      setSaveError(localErr);
      return;
    }
    try {
      setSaving(true);
      await onChange(draft);
      setSaveError(null);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    // 草稿尚未保存：testConnection 走的是 store 中的持久化版本，提示用户先保存。
    if (dirty) {
      setStatus({ kind: 'fail', message: '请先保存后再测试连接' });
      return;
    }

    const localErr = localValidate(draft);
    if (localErr) {
      setStatus({ kind: 'fail', message: `本地校验失败：${localErr}` });
      return;
    }

    setStatus({ kind: 'loading' });
    const result = await useSettingsStore.getState().testConnection(profile.id);
    if (result.ok) {
      setStatus({ kind: 'ok', latencyMs: result.latencyMs, model: result.model });
      toast.success(`已连通 · ${result.latencyMs}ms · ${result.model}`);
    } else {
      const message = result.message ?? '连接失败';
      setStatus({ kind: 'fail', message });
      toast.error(`失败：${message}`);
    }
  }

  return (
    <div className="space-y-4">
      {/* API 类型：openai 兼容 / Codex Responses API。codex 多出 reasoning 字段。 */}
      <Row label="API 类型">
        <div className="flex gap-1 rounded-md border border-ink-200 p-0.5">
          <ApiTypeBtn
            active={!isCodex}
            onClick={() => selectApiType('openai')}
          >
            OpenAI 兼容
          </ApiTypeBtn>
          <ApiTypeBtn
            active={isCodex}
            onClick={() => selectApiType('codex')}
          >
            Codex (Responses API)
          </ApiTypeBtn>
        </div>
      </Row>

      {!isCodex && (
        <div className="flex flex-wrap gap-2">
          {LLM_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => applyPreset(p)}
              className="rounded-md border border-ink-200 bg-paper px-2 py-1 text-xs text-ink-700 hover:border-accent hover:text-accent"
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      <Row label="Profile name">
        <input
          value={draft.name}
          onChange={(e) => patch('name', e.target.value)}
          className={inputCls}
        />
      </Row>

      <Row label="Base URL">
        <input
          value={draft.baseUrl}
          onChange={(e) => patch('baseUrl', e.target.value)}
          placeholder="https://api.openai.com/v1"
          className={inputCls}
        />
      </Row>

      <Row label="API Key">
        <div className="flex items-center gap-2">
          <input
            type={showKey ? 'text' : 'password'}
            value={draft.apiKey}
            onChange={(e) => patch('apiKey', e.target.value)}
            placeholder="sk-..."
            className={cn(inputCls, 'flex-1')}
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
            className="grid h-9 w-9 place-items-center rounded-md border border-ink-200 text-ink-500 hover:bg-ink-100"
          >
            {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
      </Row>

      <Row label="Models（同一 base_url / api_key 可挂多个模型）">
        <div className="space-y-1.5">
          {models.length === 0 && (
            <p className="text-[12px] text-ink-400">还没有模型，在下面添加一个。</p>
          )}
          {models.map((m) => {
            const isCurrent = draft.model === m;
            return (
              <div
                key={m}
                className={cn(
                  'flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm',
                  isCurrent
                    ? 'border-accent/40 bg-accent/5 text-ink-800'
                    : 'border-ink-200 text-ink-700',
                )}
              >
                <button
                  type="button"
                  onClick={() => setCurrentModel(m)}
                  title={isCurrent ? '当前默认模型' : '设为默认模型'}
                  className={cn(
                    'grid h-5 w-5 shrink-0 place-items-center rounded',
                    isCurrent ? 'text-accent' : 'text-ink-300 hover:text-ink-500',
                  )}
                >
                  <Star size={14} className={isCurrent ? 'fill-current' : ''} />
                </button>
                <span className="min-w-0 flex-1 truncate font-medium">{m}</span>
                {isCurrent && (
                  <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                    默认
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => removeModel(m)}
                  title="移除"
                  className="grid h-5 w-5 shrink-0 place-items-center rounded text-ink-400 hover:bg-rose-50 hover:text-rose-500"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          <div className="flex items-center gap-2 pt-0.5">
            <input
              value={newModel}
              onChange={(e) => setNewModel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addModel();
                }
              }}
              placeholder="添加模型名，如 gpt-4o / deepseek-chat / qwen3.7-max"
              className={cn(inputCls, 'flex-1')}
            />
            <button
              type="button"
              onClick={addModel}
              disabled={!newModel.trim()}
              className={cn(
                'grid h-9 w-9 shrink-0 place-items-center rounded-md',
                newModel.trim()
                  ? 'bg-accent text-paper hover:bg-accent-600'
                  : 'cursor-not-allowed bg-ink-100 text-ink-400',
              )}
            >
              <Plus size={16} />
            </button>
          </div>
        </div>
      </Row>

      <div className="grid grid-cols-2 gap-3">
        <Row label="Temperature">
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={Number.isFinite(draft.temperature) ? draft.temperature : ''}
            onChange={(e) => patch('temperature', Number(e.target.value))}
            className={inputCls}
          />
        </Row>
        <Row label="Max tokens">
          <input
            type="number"
            min={0}
            value={draft.maxTokens ?? ''}
            onChange={(e) =>
              patch('maxTokens', e.target.value === '' ? null : Number(e.target.value))
            }
            placeholder="auto"
            className={inputCls}
          />
        </Row>
      </div>

      <Row label="Context window（上下文窗口，用于聊天用量估算条）">
        <input
          type="number"
          min={0}
          value={draft.contextWindow ?? ''}
          onChange={(e) =>
            patch('contextWindow', e.target.value === '' ? null : Number(e.target.value))
          }
          placeholder="如 128000 / 1000000；留空按 128k 估算"
          className={inputCls}
        />
      </Row>

      {isCodex && (
        <>
          <Row label="Reasoning Summary">
            <select
              value={draft.reasoningSummary ?? 'auto'}
              onChange={(e) =>
                patch('reasoningSummary', e.target.value as LlmProfile['reasoningSummary'])
              }
              className={inputCls}
            >
              {(['auto', 'concise', 'detailed', 'none'] as const).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Instructions（可选）">
            <textarea
              value={draft.instructions ?? ''}
              onChange={(e) => patch('instructions', e.target.value || null)}
              placeholder="system 级人格/基础指令；留空则用通用默认提示"
              rows={2}
              className={cn(inputCls, 'h-auto resize-y py-1.5')}
            />
          </Row>
        </>
      )}

      <div className="flex items-center gap-2 pt-2">
        <button
          type="button"
          onClick={save}
          disabled={!dirty || saving}
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium',
            dirty && !saving
              ? 'bg-accent text-paper hover:bg-accent-600'
              : 'cursor-not-allowed bg-ink-100 text-ink-400',
          )}
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} 保存
        </button>

        <button
          type="button"
          onClick={test}
          disabled={status.kind === 'loading'}
          className={cn(
            'inline-flex h-9 items-center gap-1.5 rounded-md border border-ink-200 px-3 text-sm font-medium',
            'text-ink-700 hover:border-accent hover:text-accent',
            status.kind === 'loading' && 'opacity-60',
          )}
        >
          {status.kind === 'loading' ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Plug size={14} />
          )}
          测试连接
        </button>

        <TestStatusView status={status} />
      </div>

      {saveError && (
        <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-600">
          保存失败：{saveError}
        </div>
      )}
    </div>
  );
}

function TestStatusView({ status }: { status: TestStatus }) {
  if (status.kind === 'idle') return null;
  if (status.kind === 'loading') {
    return <span className="text-xs text-ink-500">测试中…</span>;
  }
  if (status.kind === 'ok') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
        <Check size={14} /> 已连通 · {status.latencyMs}ms · {status.model}
      </span>
    );
  }
  return <span className="text-xs text-rose-500">失败：{status.message}</span>;
}

const inputCls =
  'h-9 w-full rounded-md border border-ink-200 bg-paper px-2.5 text-sm text-ink-800 placeholder:text-ink-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20';

/** 取 profile 的候选模型列表，保证当前 model 一定在内（去重保序）。 */
function modelList(p: LlmProfile): string[] {
  const out: string[] = [];
  for (const m of [p.model, ...(p.models ?? [])]) {
    const name = (m ?? '').trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** 两个 profile 的候选模型列表是否一致（顺序敏感）。 */
function sameModels(a: LlmProfile, b: LlmProfile): boolean {
  const la = modelList(a);
  const lb = modelList(b);
  return la.length === lb.length && la.every((m, i) => m === lb[i]);
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-ink-500">
        {label}
      </span>
      {children}
    </label>
  );
}

function ApiTypeBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex-1 rounded px-2 py-1 text-xs font-medium transition',
        active ? 'bg-accent text-paper shadow-sm' : 'text-ink-600 hover:bg-ink-100',
      )}
    >
      {children}
    </button>
  );
}
