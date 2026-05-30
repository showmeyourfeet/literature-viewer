import { useEffect, useState } from 'react';
import { Check, Cpu, FileText, Keyboard, Palette, Plus, Trash2, X } from 'lucide-react';
import { useSettingsStore } from '@/stores/useSettingsStore';
import type { LlmProfile } from '@/types';
import { LlmProfileForm } from './LlmProfileForm';
import { cn } from '@/lib/cn';
import { THEMES } from '@/lib/themes';
import { SHORTCUTS } from '@/lib/keymap';

type Tab = 'models' | 'mineru' | 'appearance' | 'shortcuts';

export function SettingsModal() {
  const open = useSettingsStore((s) => s.settingsOpen);
  const setOpen = useSettingsStore((s) => s.openSettings);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const setActiveProfile = useSettingsStore((s) => s.setActiveProfile);
  const upsertProfile = useSettingsStore((s) => s.upsertProfile);
  const deleteProfile = useSettingsStore((s) => s.deleteProfile);
  const themeId = useSettingsStore((s) => s.themeId);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const mineruToken = useSettingsStore((s) => s.mineruToken);
  const setMineruToken = useSettingsStore((s) => s.setMineruToken);

  const [tab, setTab] = useState<Tab>('models');
  const [selectedId, setSelectedId] = useState<string | null>(activeProfileId);
  // 「新建 profile」前的本地草稿；保存后才进入 store，避免侧栏出现半成品。
  const [pendingNewProfile, setPendingNewProfile] = useState<LlmProfile | null>(null);

  useEffect(() => {
    if (open && selectedId === null) setSelectedId(activeProfileId);
  }, [open, activeProfileId, selectedId]);

  if (!open) return null;
  const isPendingSelected = pendingNewProfile !== null && selectedId === pendingNewProfile.id;
  const selected: LlmProfile | undefined = isPendingSelected
    ? pendingNewProfile!
    : profiles.find((p) => p.id === selectedId) ?? profiles[0];

  function selectExisting(id: string) {
    setSelectedId(id);
    setPendingNewProfile(null);
  }

  function startNewProfile() {
    const draft: LlmProfile = {
      id: crypto.randomUUID(),
      name: 'New profile',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o',
      models: ['gpt-4o'],
      temperature: 0.3,
    };
    setPendingNewProfile(draft);
    setSelectedId(draft.id);
  }

  async function persistDraft(p: LlmProfile) {
    await upsertProfile(p); // 校验/API 失败会抛错；由 LlmProfileForm 捕获显示
    if (pendingNewProfile && p.id === pendingNewProfile.id) {
      setPendingNewProfile(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="grid h-[640px] max-h-full w-full max-w-4xl grid-cols-[200px_1fr] overflow-hidden rounded-2xl border border-ink-100 bg-paper shadow-popover"
      >
        <aside className="flex flex-col gap-1 border-r border-ink-100 bg-ink-50/60 p-3">
          <div className="mb-2 px-2 text-xs font-semibold uppercase tracking-wide text-ink-400">
            Settings
          </div>
          <NavItem icon={<Cpu size={14} />} active={tab === 'models'} onClick={() => setTab('models')}>
            模型 Profiles
          </NavItem>
          <NavItem icon={<FileText size={14} />} active={tab === 'mineru'} onClick={() => setTab('mineru')}>
            文档解析
          </NavItem>
          <NavItem
            icon={<Palette size={14} />}
            active={tab === 'appearance'}
            onClick={() => setTab('appearance')}
          >
            外观
          </NavItem>
          <NavItem
            icon={<Keyboard size={14} />}
            active={tab === 'shortcuts'}
            onClick={() => setTab('shortcuts')}
          >
            快捷键
          </NavItem>
        </aside>

        <section className="flex min-h-0 flex-col">
          <header className="flex h-12 items-center justify-between border-b border-ink-100 px-5">
            <h2 className="text-sm font-semibold text-ink-800">
              {tab === 'models' && '模型 Profiles'}
              {tab === 'mineru' && '文档解析'}
              {tab === 'appearance' && '外观'}
              {tab === 'shortcuts' && '快捷键'}
            </h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="grid h-7 w-7 place-items-center rounded-md text-ink-500 hover:bg-ink-100"
            >
              <X size={15} />
            </button>
          </header>

          <div className="flex-1 overflow-hidden">
            {tab === 'models' && (
              <div className="grid h-full grid-cols-[220px_1fr]">
                <div className="flex flex-col border-r border-ink-100">
                  <div className="flex items-center justify-between px-3 py-2.5">
                    <span className="text-xs font-medium uppercase tracking-wide text-ink-500">
                      Profiles
                    </span>
                    <button
                      type="button"
                      onClick={startNewProfile}
                      className="grid h-6 w-6 place-items-center rounded text-ink-500 hover:bg-ink-100"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  <div className="flex-1 space-y-0.5 overflow-y-auto px-2">
                    {profiles.map((p) => (
                      <div
                        key={p.id}
                        onClick={() => selectExisting(p.id)}
                        className={cn(
                          'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm',
                          selectedId === p.id && !isPendingSelected
                            ? 'bg-accent/10 text-accent'
                            : 'text-ink-700 hover:bg-ink-100',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{p.name}</div>
                          <div className="truncate text-[11px] text-ink-400">
                            {p.model}
                            {p.models && p.models.length > 1 ? ` · ${p.models.length} 模型` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteProfile(p.id);
                          }}
                          className="hidden text-ink-400 hover:text-rose-500 group-hover:block"
                          aria-label="Delete profile"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                    {pendingNewProfile && (
                      <div
                        key={pendingNewProfile.id}
                        onClick={() => setSelectedId(pendingNewProfile.id)}
                        className={cn(
                          'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm',
                          isPendingSelected
                            ? 'bg-accent/10 text-accent'
                            : 'text-ink-700 hover:bg-ink-100',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{pendingNewProfile.name}</div>
                          <div className="truncate text-[11px] text-ink-400">未保存草稿</div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingNewProfile(null);
                            setSelectedId(activeProfileId);
                          }}
                          className="hidden text-ink-400 hover:text-rose-500 group-hover:block"
                          aria-label="Discard draft"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="border-t border-ink-100 p-3">
                    <button
                      type="button"
                      disabled={
                        !selected || isPendingSelected || selected.id === activeProfileId
                      }
                      onClick={() =>
                        selected && !isPendingSelected && setActiveProfile(selected.id)
                      }
                      className={cn(
                        'h-8 w-full rounded-md text-xs font-medium',
                        selected && !isPendingSelected && selected.id !== activeProfileId
                          ? 'bg-accent text-paper hover:bg-accent-600'
                          : 'cursor-not-allowed bg-ink-100 text-ink-400',
                      )}
                    >
                      设为当前模型
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto p-6">
                  {selected ? (
                    <LlmProfileForm profile={selected} onChange={persistDraft} />
                  ) : (
                    <div className="text-sm text-ink-500">先创建一个 profile。</div>
                  )}
                </div>
              </div>
            )}

            {tab === 'mineru' && (
              <div className="h-full space-y-6 overflow-y-auto p-6">
                <Section
                  title="MinerU API Token"
                  hint="用于把 PDF 转成结构化 markdown（保留 LaTeX 公式与标题层级）"
                >
                  <input
                    type="password"
                    value={mineruToken}
                    onChange={(e) => setMineruToken(e.target.value)}
                    placeholder="粘贴 MinerU 的 API token"
                    className={cn(
                      'h-9 w-full rounded-md border border-ink-200 bg-paper px-2.5 text-sm text-ink-800',
                      'placeholder:text-ink-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20',
                    )}
                  />
                  <p className="mt-2 text-[12px] leading-5 text-ink-500">
                    在{' '}
                    <a
                      href="https://mineru.net/apiManage/docs"
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent underline"
                    >
                      mineru.net
                    </a>{' '}
                    申请。Token 仅保存在本地浏览器 localStorage，每次请求随包发送给本地后端，
                    后端用完即弃。配置后，新上传的 PDF 会自动转换；已上传的文档可在顶栏徽章上点「重新解析」。
                  </p>
                </Section>
                <Section title="说明">
                  <ul className="list-disc space-y-1 pl-4 text-[12px] leading-5 text-ink-600">
                    <li>未配置 token 时，「全文」上下文走 PyMuPDF 抽取的纯文本（公式可能乱码）。</li>
                    <li>配置后，「全文」优先使用 MinerU markdown，公式以 LaTeX 形式保留。</li>
                    <li>转换是异步的，30s–2min/篇；不影响其它对话操作。</li>
                  </ul>
                </Section>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="h-full space-y-6 overflow-y-auto p-6">
                <Section title="主题" hint="任意切换不刷新页面；深/浅模式由主题自身决定。">
                  <div className="grid grid-cols-2 gap-3">
                    {THEMES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTheme(t.id)}
                        className={cn(
                          'group relative overflow-hidden rounded-xl border p-3 text-left transition',
                          themeId === t.id
                            ? 'border-accent ring-2 ring-accent/30'
                            : 'border-ink-200 hover:border-accent/60',
                        )}
                      >
                        <ThemePreview swatches={t.swatches} />
                        <div className="mt-3 flex items-center gap-2">
                          <span className="text-sm font-medium text-ink-800">{t.name}</span>
                          <span
                            className={cn(
                              'rounded-full px-1.5 py-0.5 text-[10px] uppercase tracking-wide',
                              t.mode === 'dark'
                                ? 'bg-ink-800 text-paper'
                                : 'bg-ink-100 text-ink-600',
                            )}
                          >
                            {t.mode === 'dark' ? 'Dark' : 'Light'}
                          </span>
                          {themeId === t.id && (
                            <span className="ml-auto flex items-center gap-0.5 text-[11px] font-medium text-accent">
                              <Check size={12} /> 当前
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[12px] leading-5 text-ink-500">{t.description}</p>
                      </button>
                    ))}
                  </div>
                </Section>
                <Section title="字号">
                  <input type="range" min={13} max={17} defaultValue={15} className="w-full" />
                </Section>
              </div>
            )}

            {tab === 'shortcuts' && (
              <div className="p-6">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-ink-100">
                    {SHORTCUTS.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 pr-4 text-ink-600">{s.label}</td>
                        <td className="py-2.5 text-right">
                          {s.keys.map((k) => (
                            <kbd
                              key={k}
                              className="ml-1 rounded border border-ink-200 bg-ink-50 px-1.5 py-0.5 text-[11px]"
                            >
                              {k}
                            </kbd>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function NavItem({
  icon,
  active,
  onClick,
  children,
}: {
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex items-center gap-2 rounded-md px-2.5 py-2 text-sm',
        active
          ? 'bg-paper text-ink-800 shadow-sm'
          : 'text-ink-600 hover:bg-paper/60',
      )}
    >
      <span className="text-ink-500">{icon}</span>
      {children}
    </button>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">{title}</h3>
        {hint && <span className="text-[11px] text-ink-400">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function ThemePreview({ swatches }: { swatches: [string, string, string, string] }) {
  const [bg, surface, text, accent] = swatches;
  return (
    <div
      className="relative h-16 w-full overflow-hidden rounded-lg ring-1 ring-ink-200/60"
      style={{ background: bg }}
    >
      <div
        className="absolute inset-x-2 top-2 flex h-4 items-center gap-1 rounded-md px-1.5"
        style={{ background: surface }}
      >
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: accent }} />
        <span className="h-1 flex-1 rounded" style={{ background: text, opacity: 0.4 }} />
      </div>
      <div className="absolute bottom-2 left-2 right-8 space-y-1">
        <span className="block h-1 w-3/4 rounded" style={{ background: text, opacity: 0.55 }} />
        <span className="block h-1 w-1/2 rounded" style={{ background: text, opacity: 0.3 }} />
      </div>
      <div
        className="absolute bottom-2 right-2 h-3 w-5 rounded-sm"
        style={{ background: accent }}
      />
    </div>
  );
}
