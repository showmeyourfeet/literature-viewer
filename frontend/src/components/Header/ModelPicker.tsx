import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Cpu, Plus, Settings2, X } from 'lucide-react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { LlmProfile } from '@/types';
import { cn } from '@/lib/cn';

/** 取一个 profile 的候选模型列表，保证当前 model 一定在内（去重保序）。 */
function candidateModels(p: LlmProfile): string[] {
  const out: string[] = [];
  for (const m of [p.model, ...(p.models ?? [])]) {
    const name = (m ?? '').trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * 顶栏模型选择器：可展开下拉，按 profile 分组列出候选模型；
 * 面板内的齿轮切换「管理模式」，可为每个 profile 增删候选模型。
 * 选择 / 增删都会通过 store 回写 .env 持久化。
 */
export function ModelPicker() {
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const setActiveModel = useSettingsStore((s) => s.setActiveModel);
  const setProfileModels = useSettingsStore((s) => s.setProfileModels);

  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const activeProfile = profiles.find((p) => p.id === activeProfileId);

  // 点击外部 / Esc 关闭。
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function pick(profileId: string, model: string) {
    setActiveModel(profileId, model);
    setOpen(false);
  }

  function addModel(profileId: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const p = profiles.find((x) => x.id === profileId);
    if (!p) return;
    setProfileModels(profileId, [...candidateModels(p), trimmed]);
  }

  function removeModel(profileId: string, model: string) {
    const p = profiles.find((x) => x.id === profileId);
    if (!p) return;
    // 不允许移除当前正在使用的 model。
    if (p.model === model) return;
    setProfileModels(
      profileId,
      candidateModels(p).filter((m) => m !== model),
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="选择模型"
        className={cn(
          'flex h-9 items-center gap-2 rounded-lg border border-ink-200 bg-paper px-3 text-sm transition',
          'text-ink-700 hover:border-ink-300 focus:outline-none focus:ring-2 focus:ring-accent/40',
          open && 'border-accent ring-2 ring-accent/30',
        )}
      >
        <Cpu size={14} className="text-accent" />
        <span className="max-w-[200px] truncate">
          {activeProfile ? (
            <>
              <span className="text-ink-500">{activeProfile.name}</span>
              <span className="mx-1 text-ink-300">·</span>
              <span className="font-medium text-ink-800">{activeProfile.model}</span>
            </>
          ) : (
            '未配置模型'
          )}
        </span>
        <ChevronDown
          size={14}
          className={cn('text-ink-400 transition', open && 'rotate-180 text-ink-600')}
        />
      </button>

      {open && (
        <div className="lv-pop-in absolute right-0 z-50 mt-2 w-80 origin-top-right overflow-hidden rounded-xl border border-ink-100 bg-paper shadow-popover">
          <div className="flex items-center justify-between border-b border-ink-100 px-3 py-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-ink-500">
              {manage ? '管理候选模型' : '选择模型'}
            </span>
            <button
              type="button"
              onClick={() => setManage((v) => !v)}
              title={manage ? '完成' : '管理候选模型'}
              className={cn(
                'grid h-6 w-6 place-items-center rounded-md transition',
                manage
                  ? 'bg-accent text-paper'
                  : 'text-ink-400 hover:bg-ink-100 hover:text-ink-700',
              )}
            >
              <Settings2 size={13} />
            </button>
          </div>

          <div className="max-h-[60vh] overflow-y-auto py-1">
            {profiles.length === 0 && (
              <div className="px-3 py-4 text-center text-xs text-ink-400">
                还没有模型 profile，去设置里新建一个。
              </div>
            )}
            {profiles.map((p) => (
              <ProfileGroup
                key={p.id}
                profile={p}
                isActiveProfile={p.id === activeProfileId}
                manage={manage}
                onPick={(model) => pick(p.id, model)}
                onAdd={(name) => addModel(p.id, name)}
                onRemove={(model) => removeModel(p.id, model)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ProfileGroup({
  profile,
  isActiveProfile,
  manage,
  onPick,
  onAdd,
  onRemove,
}: {
  profile: LlmProfile;
  isActiveProfile: boolean;
  manage: boolean;
  onPick: (model: string) => void;
  onAdd: (name: string) => void;
  onRemove: (model: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const models = candidateModels(profile);

  function commitAdd() {
    if (!draft.trim()) return;
    onAdd(draft);
    setDraft('');
  }

  // --- 选择模式（折叠）：每个 profile 一行 + 模型下拉框 ---
  if (!manage) {
    return (
      <div
        className={cn(
          'mx-1.5 my-0.5 flex items-center gap-2 rounded-md px-2 py-1.5 transition',
          isActiveProfile ? 'bg-accent/10' : 'hover:bg-ink-100',
        )}
      >
        <button
          type="button"
          onClick={() => onPick(profile.model)}
          title={isActiveProfile ? '当前模型' : `切换到 ${profile.name}`}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span
            className={cn(
              'grid h-4 w-4 shrink-0 place-items-center rounded-full border',
              isActiveProfile ? 'border-accent bg-accent text-paper' : 'border-ink-300',
            )}
          >
            {isActiveProfile && <Check size={11} />}
          </span>
          <span
            className={cn(
              'truncate text-sm font-medium',
              isActiveProfile ? 'text-accent' : 'text-ink-700',
            )}
          >
            {profile.name}
          </span>
        </button>
        <div className="relative shrink-0">
          <select
            value={profile.model}
            onChange={(e) => onPick(e.target.value)}
            // 阻止冒泡，避免触发外层关闭逻辑
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'h-7 max-w-[150px] appearance-none truncate rounded-md border bg-paper py-0 pl-2 pr-6 text-xs font-medium',
              'focus:outline-none focus:ring-2 focus:ring-accent/30',
              isActiveProfile
                ? 'border-accent/40 text-accent'
                : 'border-ink-200 text-ink-700',
            )}
          >
            {models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
          <ChevronDown
            size={13}
            className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-400"
          />
        </div>
      </div>
    );
  }

  // --- 管理模式（展开）：列出全部候选模型，可增删 ---
  return (
    <div className="px-1.5 py-1">
      <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-ink-400">
        <span className="truncate">{profile.name}</span>
        {isActiveProfile && (
          <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[9px] font-semibold normal-case tracking-normal text-accent">
            当前
          </span>
        )}
      </div>
      <div className="space-y-0.5">
        {models.map((model) => {
          const isCurrent = isActiveProfile && profile.model === model;
          return (
            <div
              key={model}
              className={cn(
                'group flex items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                isCurrent ? 'bg-accent/10 text-accent' : 'text-ink-700 hover:bg-ink-100',
              )}
            >
              <button
                type="button"
                onClick={() => onPick(model)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span
                  className={cn(
                    'grid h-4 w-4 shrink-0 place-items-center rounded-full border',
                    isCurrent ? 'border-accent bg-accent text-paper' : 'border-ink-300',
                  )}
                >
                  {isCurrent && <Check size={11} />}
                </span>
                <span className="truncate font-medium">{model}</span>
              </button>
              <button
                type="button"
                onClick={() => onRemove(model)}
                disabled={profile.model === model}
                title={profile.model === model ? '使用中，无法移除' : '移除'}
                className={cn(
                  'grid h-5 w-5 shrink-0 place-items-center rounded',
                  profile.model === model
                    ? 'cursor-not-allowed text-ink-300'
                    : 'text-ink-400 hover:bg-rose-50 hover:text-rose-500',
                )}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex items-center gap-1.5 px-2 pb-1">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitAdd();
            }
          }}
          placeholder="添加模型名…"
          className="h-7 min-w-0 flex-1 rounded-md border border-ink-200 bg-paper px-2 text-xs text-ink-800 placeholder:text-ink-400 focus:border-accent focus:outline-none"
        />
        <button
          type="button"
          onClick={commitAdd}
          disabled={!draft.trim()}
          className={cn(
            'grid h-7 w-7 shrink-0 place-items-center rounded-md',
            draft.trim()
              ? 'bg-accent text-paper hover:bg-accent-600'
              : 'cursor-not-allowed bg-ink-100 text-ink-400',
          )}
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
}
