import { useEffect, useRef, useState } from 'react';
import { Brain, Check, ChevronDown } from 'lucide-react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { LlmProfile } from '@/types';
import { cn } from '@/lib/cn';

type Effort = NonNullable<LlmProfile['reasoningEffort']>;

const EFFORTS: Effort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
const DEFAULT_EFFORT: Effort = 'medium';

/**
 * 顶栏「推理强度」快捷设置：仅在活跃 profile 为 codex 时显示。
 * 每个 profile（即每个模型）单独保存，选择后实时回写 .env。
 */
export function ReasoningEffortControl() {
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const setReasoningEffort = useSettingsStore((s) => s.setReasoningEffort);

  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const activeProfile = profiles.find((p) => p.id === activeProfileId);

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

  // 仅 codex profile 提供该快捷设置。
  if (!activeProfile || (activeProfile.apiType ?? 'openai') !== 'codex') return null;

  const current = activeProfile.reasoningEffort ?? DEFAULT_EFFORT;

  function pick(effort: Effort) {
    if (activeProfile) setReasoningEffort(activeProfile.id, effort);
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="推理强度（仅 Codex）"
        aria-label="推理强度"
        className={cn(
          'flex h-9 items-center gap-1.5 rounded-lg border border-ink-200 bg-paper px-2.5 text-sm transition',
          'text-ink-700 hover:border-ink-300 focus:outline-none focus:ring-2 focus:ring-accent/40',
          open && 'border-accent ring-2 ring-accent/30',
        )}
      >
        <Brain size={14} className="text-accent" />
        <span className="font-medium text-ink-800">{current}</span>
        <ChevronDown
          size={14}
          className={cn('text-ink-400 transition', open && 'rotate-180 text-ink-600')}
        />
      </button>

      {open && (
        <div className="lv-pop-in absolute right-0 z-50 mt-2 w-44 origin-top-right overflow-hidden rounded-xl border border-ink-100 bg-paper shadow-popover">
          <div className="border-b border-ink-100 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
            推理强度
          </div>
          <div className="py-1">
            {EFFORTS.map((effort) => {
              const isCurrent = current === effort;
              return (
                <button
                  key={effort}
                  type="button"
                  onClick={() => pick(effort)}
                  className={cn(
                    'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm',
                    isCurrent ? 'bg-accent/10 text-accent' : 'text-ink-700 hover:bg-ink-100',
                  )}
                >
                  <span
                    className={cn(
                      'grid h-4 w-4 shrink-0 place-items-center rounded-full border',
                      isCurrent ? 'border-accent bg-accent text-paper' : 'border-ink-300',
                    )}
                  >
                    {isCurrent && <Check size={11} />}
                  </span>
                  <span className="font-medium">{effort}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
