import { useState } from 'react';
import {
  BookOpen,
  Clock,
  Compass,
  FolderArchive,
  FolderPlus,
  History,
  Loader2,
  Map as MapIcon,
  Play,
  Radio,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type { PublicLlmConfigView, PublicModuleSummary, SessionSummary } from '@coc-kp/shared';
import type { ThemeMode } from '../hooks/useTheme';
import { ThemeToggleButton } from './ThemeToggleButton';

interface ModuleSelectorProps {
  modules: PublicModuleSummary[];
  sessions: SessionSummary[];
  llmConfig: PublicLlmConfigView | null;
  loading: boolean;
  error: string | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  onSelectModule: (mod: PublicModuleSummary) => void;
  onResumeSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
}

export function ModuleSelector({
  modules,
  sessions,
  llmConfig,
  loading,
  error,
  theme,
  onToggleTheme,
  onRefresh,
  onOpenSettings,
  onSelectModule,
  onResumeSession,
  onDeleteSession,
}: ModuleSelectorProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleConfirmDelete = async (sessionId: string) => {
    setDeletingId(sessionId);
    try {
      await onDeleteSession(sessionId);
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  };

  return (
    <div className="archive-backdrop min-h-screen text-[#e4dfd3]">
      {/* Top Archival Masthead */}
      <header className="sticky top-0 z-20 border-b border-[#22303a] bg-[#090d10]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded border border-[#c9a66b]/45 bg-[#c9a66b]/10 text-[#c9a66b] shadow-[0_0_20px_rgba(201,166,107,0.12)]">
              <FolderArchive className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="font-narrative text-xl font-bold tracking-wider text-[#f3ead6]">
                  异闻档案局 · CoC 7th AI-KP 桌面引擎
                </h1>
                <span className="hidden rounded border border-[#c9a66b]/35 bg-[#c9a66b]/10 px-2 py-0.5 font-mono-dossier text-[10px] uppercase tracking-widest text-[#d7ba84] sm:inline-block">
                  CASE DESK
                </span>
              </div>
              <p className="text-xs text-[#83929c]">
                盲盒级物理防剧透 · 真随机 CoC 7th 规则内核 · 独立视野队友联络 · 分支时间线回档
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <ThemeToggleButton theme={theme} onToggle={onToggleTheme} />

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded border border-[#24343f] bg-[#0f161b] px-3 py-2 text-xs text-[#a5b3bc] transition hover:border-[#3c5464] hover:text-[#efe6d2] disabled:opacity-50"
              title="刷新模组与存档列表"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className={`inline-flex items-center gap-2 rounded border px-3.5 py-2 text-xs font-medium transition ${
                llmConfig?.configured
                  ? 'border-[#38e08e]/40 bg-[#0b1c15] text-[#a7f0ca] hover:border-[#38e08e]/70'
                  : 'border-[#c9a66b]/70 bg-[#c9a66b]/15 text-[#f4dfba] hover:bg-[#c9a66b]/25'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  llmConfig?.configured
                    ? 'bg-[#38e08e] shadow-[0_0_8px_#38e08e]'
                    : 'bg-[#c9a66b] animate-pulse'
                }`}
              />
              <Settings className="h-3.5 w-3.5" />
              {llmConfig?.configured ? `API 已就绪 · ${llmConfig.kpModel}` : '配置 LLM API'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-5 py-8">
        {/* Warning if LLM API not yet configured */}
        {llmConfig && !llmConfig.configured && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#c9a66b]/45 bg-[#1a160f]/90 px-5 py-3.5">
            <div className="flex items-start gap-3">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#c9a66b]" />
              <div className="text-xs leading-relaxed text-[#dfd3bc]">
                <span className="font-semibold text-[#f4dfba]">尚未接入大语言模型通讯链路：</span>
                请先点击右上角或此处按钮填入任意 OpenAI 兼容接口（支持官方、DeepSeek、OpenRouter、中转站与本地端）即可由 AI 守秘人主持跑团。
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded border border-[#c9a66b]/75 bg-[#c9a66b]/20 px-3.5 py-1.5 text-xs font-semibold text-[#f8e7c5] transition hover:bg-[#c9a66b]/30"
            >
              立即配置 API
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-[#c43b47]/50 bg-[#230e12]/90 px-5 py-3.5 text-xs text-[#f4b6bc]">
            无法连接本地引擎服务：{error}
          </div>
        )}

        {/* Saved Sessions Section */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#c9a66b]" />
              <h2 className="font-narrative text-base font-semibold tracking-wide text-[#efe6d2]">
                封存中的调查档案
              </h2>
              <span className="font-mono-dossier text-xs text-[#73848f]">
                ({sessions.length})
              </span>
            </div>
          </div>

          {sessions.length === 0 ? (
            <div className="dossier-card rounded-lg px-5 py-6 text-center text-xs text-[#7b8b96]">
              暂无进行中的本地存档。请从下方模组库选择一部卷宗并建立调查员档案。
            </div>
          ) : (
            <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
              {sessions.map((s) => (
                <div
                  key={s.sessionId}
                  className="archive-panel group flex flex-col justify-between rounded-lg p-4 transition hover:border-[#c9a66b]/50"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-medium uppercase tracking-wider text-[#c9a66b]">
                          {s.moduleTitle}
                        </div>
                        <h3 className="mt-0.5 font-narrative text-base font-semibold text-[#f2ead8]">
                          {s.investigatorName}
                          <span className="ml-2 text-xs font-normal text-[#94a3ad]">
                            · {s.occupationName}
                          </span>
                        </h3>
                      </div>
                      <span className="rounded border border-[#283a47] bg-[#0b1116] px-2 py-0.5 font-mono-dossier text-[11px] text-[#8eb7c2]">
                        T{s.turnIndex}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#8d9ca6]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-[#c9a66b]/75" />
                        {s.clockLabel}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Compass className="h-3.5 w-3.5 text-[#55b2c2]/80" />
                        {s.locationLabel}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#1e2a33] pt-3">
                    <span className="font-mono-dossier text-[10px] text-[#667782]">
                      更新于 {formatRelativeTime(s.updatedAt)}
                    </span>

                    <div className="flex items-center gap-2">
                      {confirmDeleteId === s.sessionId ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleConfirmDelete(s.sessionId)}
                            disabled={deletingId === s.sessionId}
                            className="rounded border border-[#c43b47]/70 bg-[#c43b47]/20 px-2.5 py-1 text-[11px] font-medium text-[#ff9aa3] hover:bg-[#c43b47]/35"
                          >
                            {deletingId === s.sessionId ? '销毁中...' : '销毁存档和便签'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-[#2a3944] px-2 py-1 text-[11px] text-[#8f9ea8] hover:text-white"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(s.sessionId)}
                          className="rounded p-1.5 text-[#6f7f8a] transition hover:bg-[#2a1216] hover:text-[#e46c77]"
                          title="删除此存档"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onResumeSession(s.sessionId)}
                        className="inline-flex items-center gap-1.5 rounded border border-[#c9a66b]/65 bg-[#c9a66b]/15 px-3 py-1.5 text-xs font-medium text-[#f5e3be] transition hover:bg-[#c9a66b]/28"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        继续调查
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Installed Module Catalog */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#c9a66b]" />
              <h2 className="font-narrative text-base font-semibold tracking-wide text-[#efe6d2]">
                已装载模组卷宗库
              </h2>
              <span className="font-mono-dossier text-xs text-[#73848f]">
                ({modules.length})
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-[11px] text-[#7a8b96]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#38e08e]" />
              以下仅展示 L0 公开档案简介 · 所有黑幕与核心机制物理隔离
            </div>
          </div>

          {loading && modules.length === 0 ? (
            <div className="archive-panel flex items-center justify-center gap-2.5 rounded-lg py-16 text-sm text-[#8d9ca6]">
              <Loader2 className="h-4 w-4 animate-spin text-[#c9a66b]" />
              正在扫描本地模组库...
            </div>
          ) : modules.length === 0 ? (
            <div className="archive-panel rounded-lg p-10 text-center">
              <FolderPlus className="mx-auto h-8 w-8 text-[#63747f]" />
              <p className="mt-3 text-sm text-[#c8d1d7]">尚未检测到已安装的模组包</p>
              <p className="mt-1 text-xs text-[#7b8b96]">
                请将符合通用规范的模组包放入项目根目录下的{' '}
                <code className="font-mono-dossier text-[#c9a66b]">modules/</code> 目录后刷新。
              </p>
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              {modules.map((mod) => (
                <article
                  key={mod.id}
                  className="archive-panel relative flex flex-col justify-between overflow-hidden rounded-lg p-6 transition hover:border-[#c9a66b]/55"
                >
                  {/* Subtle top archival gold rule */}
                  <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#c9a66b]/50 to-transparent" />

                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded border border-[#c9a66b]/45 bg-[#c9a66b]/12 px-2 py-0.5 font-mono-dossier text-[10px] font-medium text-[#e4c68b]">
                            {mod.ruleset}
                          </span>
                          <span className="rounded border border-[#283a47] bg-[#0b1217] px-2 py-0.5 text-[11px] text-[#98b4be]">
                            {mod.era}
                          </span>
                          <span className="font-mono-dossier text-[11px] text-[#70808b]">
                            v{mod.version}
                          </span>
                        </div>

                        <h3 className="mt-2 font-narrative text-xl font-bold tracking-wide text-[#f5ecd9]">
                          {mod.title}
                        </h3>
                        {mod.subtitle && (
                          <p className="mt-0.5 text-xs text-[#95a4ae]">{mod.subtitle}</p>
                        )}
                      </div>

                      <div className="rounded border border-[#243440] bg-[#0c1217] px-2.5 py-1 text-right font-mono-dossier text-[11px]">
                        <div className="text-[#c9a66b]">
                          可玩幕次 {mod.playableActsCount}/{mod.totalActsCount}
                        </div>
                        {mod.author && (
                          <div className="text-[10px] text-[#6d7d88]">作者：{mod.author}</div>
                        )}
                      </div>
                    </div>

                    <p className="font-narrative text-sm leading-relaxed text-[#cfc9bc]">
                      {mod.publicSummary}
                    </p>

                    {/* Tags */}
                    {mod.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {mod.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded border border-[#23323c] bg-[#0d1419] px-2 py-0.5 text-[11px] text-[#99a8b2]"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Feature Capability Pills */}
                    <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-[#8da4ae]">
                      {mod.supportedFeatures.hasInteractiveMaps && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#101c22] px-2 py-1 border border-[#213540]">
                          <MapIcon className="h-3 w-3 text-[#55b2c2]" />
                          交互地图册
                        </span>
                      )}
                      {mod.supportedFeatures.hasCompanions && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#0c1a15] px-2 py-1 border border-[#1d3e30] text-[#83d9ae]">
                          <Users className="h-3 w-3 text-[#38e08e]" />
                          独立视野队友
                        </span>
                      )}
                      {mod.supportedFeatures.hasCinemaCombatOption && (
                        <span className="inline-flex items-center gap-1 rounded bg-[#1a1612] px-2 py-1 border border-[#3a3022]">
                          <Radio className="h-3 w-3 text-[#c9a66b]" />
                          电影化战斗可选
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-6 flex items-center justify-between border-t border-[#1f2c35] pt-4">
                    <span className="text-[11px] text-[#758691]">
                      进入车卡前可查阅本模组 L0 公开车卡须知
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectModule(mod)}
                      className="inline-flex items-center gap-2 rounded border border-[#c9a66b]/75 bg-[#c9a66b]/20 px-4 py-2 text-xs font-semibold text-[#f8e7c5] transition hover:bg-[#c9a66b]/30"
                    >
                      新建调查档案
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* Universal Module Drop-in Tip */}
          <div className="flex items-center gap-3 rounded-lg border border-dashed border-[#2a3b47] bg-[#0c1216]/70 px-4 py-3 text-xs text-[#83949f]">
            <FolderPlus className="h-4 w-4 shrink-0 text-[#c9a66b]/80" />
            <span>
              <strong className="font-medium text-[#d8cfc0]">通用模组热扩展：</strong>
              本引擎 100% 模组无关，新模组只需按通用规范放入{' '}
              <code className="rounded bg-[#131d24] px-1.5 py-0.5 font-mono-dossier text-[#d8ba84]">
                modules/
              </code>{' '}
              目录即可自动识别加载，车卡人物 JSON 亦可跨模组自由导入复用。
            </span>
          </div>
        </section>
      </main>
    </div>
  );
}

function formatRelativeTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
