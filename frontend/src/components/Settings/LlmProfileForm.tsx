import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, Loader2, Plug, Save } from 'lucide-react';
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

  // 父组件切换到另一条 profile 时，重置本地草稿与瞬态状态。
  // codex profile 若缺 reasoning 字段，按下拉框显示的默认值回填，避免保存后 effort 为 null。
  useEffect(() => {
    const isCodexProfile = (profile.apiType ?? 'openai') === 'codex';
    setDraft(
      isCodexProfile
        ? {
            ...profile,
            reasoningEffort: profile.reasoningEffort ?? 'medium',
            reasoningSummary: profile.reasoningSummary ?? 'auto',
          }
        : profile,
    );
    setStatus({ kind: 'idle' });
    setSaveError(null);
    setSaving(false);
    setShowKey(false);
  }, [profile.id]);

  const dirty =
    draft.name !== profile.name ||
    draft.baseUrl !== profile.baseUrl ||
    draft.apiKey !== profile.apiKey ||
    draft.model !== profile.model ||
    draft.temperature !== profile.temperature ||
    (draft.maxTokens ?? null) !== (profile.maxTokens ?? null) ||
    (draft.apiType ?? 'openai') !== (profile.apiType ?? 'openai') ||
    (draft.reasoningEffort ?? null) !== (profile.reasoningEffort ?? null) ||
    (draft.reasoningSummary ?? null) !== (profile.reasoningSummary ?? null) ||
    (draft.instructions ?? null) !== (profile.instructions ?? null);

  const isCodex = (draft.apiType ?? 'openai') === 'codex';

  function patch<K extends keyof LlmProfile>(k: K, v: LlmProfile[K]) {
    setDraft((d) => ({ ...d, [k]: v }));
  }

  /**
   * 切换 API 类型。切到 codex 时把 reasoning 字段补成与下拉框显示一致的具体默认值，
   * 否则用户未手动改动下拉框时这些字段仍为 null，保存后 effort 不生效。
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
    setDraft((d) => ({
      ...d,
      name: d.name?.trim() ? d.name : p.name,
      baseUrl: p.baseUrl ?? d.baseUrl,
      model: p.model ?? d.model,
      apiKey: p.apiKey ?? d.apiKey,
    }));
  }

  /** 本地预校验（与 store.validateProfile 同步），用于「测试连接」前的快速失败。 */
  function localValidate(p: LlmProfile): string | null {
    if (!/^https?:\/\//i.test(p.baseUrl)) {
      return 'baseUrl 需以 http:// 或 https:// 开头';
    }
    if (!p.model || !p.model.trim()) {
      return 'model 不能为空';
    }
    if (!(p.temperature >= 0 && p.temperature <= 2)) {
      return 'temperature 需在 [0, 2] 之间';
    }
    return null;
  }

  async function save() {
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

      <Row label="Model">
        <input
          value={draft.model}
          onChange={(e) => patch('model', e.target.value)}
          placeholder="gpt-4o / deepseek-chat / qwen2.5:14b ..."
          className={inputCls}
        />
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

      {isCodex && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Row label="Reasoning Effort">
              <select
                value={draft.reasoningEffort ?? 'medium'}
                onChange={(e) =>
                  patch('reasoningEffort', e.target.value as LlmProfile['reasoningEffort'])
                }
                className={inputCls}
              >
                {(['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const).map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </Row>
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
          </div>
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
