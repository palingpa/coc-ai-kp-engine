import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Backpack,
  BookMarked,
  Brain,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  Dices,
  Film,
  FileSearch,
  GitBranch,
  Heart,
  Home,
  Link2,
  Loader2,
  Map as MapIcon,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Shield,
  Sparkles,
  Star,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import {
  COC7_SKILLS,
  type CheckResult,
  type NarrativeMessage,
  type PublicClueCard,
  type PublicLlmConfigView,
  type PublicSessionState,
  type PublicTrackerView,
  type SseTurnEvent,
} from '@coc-kp/shared';
import { api, type TokenStats } from '../api/client';
import type { ThemeMode } from '../hooks/useTheme';
import {
  getClueCategoryLabel,
  getInsanityLabel,
  getItemCategoryLabel,
  getTimeSlotLabel,
} from '../utils/coc7';
import { CompanionPagerPanel } from './CompanionPagerPanel';
import { DebugDiagnosticsDrawer } from './DebugDiagnosticsDrawer';
import { ActivePublicCheckCard, CheckResultCard } from './DiceRollModalCard';
import { InteractiveMap } from './InteractiveMap';
import { MarkdownText } from './MarkdownText';
import { SaveBranchModal } from './SaveBranchModal';
import { ThemeToggleButton } from './ThemeToggleButton';

interface GameWorkspaceProps {
  session: PublicSessionState;
  tokenStats: TokenStats | null;
  llmConfig: PublicLlmConfigView | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSessionUpdate: (next: PublicSessionState, stats?: TokenStats | null) => void;
  onOpenSettings: () => void;
  onExitToHall: () => void;
}

const GENERIC_QUICK_ACTIONS = [
  '仔细观察四周环境',
  '搜查可疑物件与文书',
  '与在场人员交谈打听',
  '整理目前已收集的线索',
];

export function GameWorkspace({
  session,
  tokenStats,
  llmConfig,
  theme,
  onToggleTheme,
  onSessionUpdate,
  onOpenSettings,
  onExitToHall,
}: GameWorkspaceProps) {
  const [leftTab, setLeftTab] = useState<'skills' | 'inventory' | 'pager'>('skills');
  const [rightTab, setRightTab] = useState<'map' | 'clues'>('map');
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagnosticIssueAlert, setDiagnosticIssueAlert] = useState(false);
  const [syncingState, setSyncingState] = useState(false);
  const [syncToast, setSyncToast] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [skillQuery, setSkillQuery] = useState('');
  const [clueQuery, setClueQuery] = useState('');
  const [expandedClueId, setExpandedClueId] = useState<string | null>(null);

  const [inputText, setInputText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rerolling, setRerolling] = useState(false);
  const [sendingCompanionId, setSendingCompanionId] = useState<string | null>(null);
  const [kpStatusHint, setKpStatusHint] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState<{
    speakerName: string;
    speakerRole: 'kp' | 'companion' | 'system';
    content: string;
  } | null>(null);
  const [suggestedActions, setSuggestedActions] = useState<string[]>([]);
  const [lastFailedCheckResult, setLastFailedCheckResult] = useState<CheckResult | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [optimisticPlayerMsg, setOptimisticPlayerMsg] = useState<string | null>(null);

  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const totalUnreadCompanions = useMemo(
    () => session.companions.reduce((sum, c) => sum + c.unreadMessageCount, 0),
    [session.companions]
  );

  const latestKpMessage = useMemo(() => {
    for (let i = session.messages.length - 1; i >= 0; i--) {
      if (session.messages[i]?.role === 'kp') {
        return session.messages[i]!;
      }
    }
    return null;
  }, [session.messages]);

  const latestKpMessageId = latestKpMessage?.id ?? null;
  const hasDiagnosticAlert =
    diagnosticIssueAlert ||
    Boolean(latestKpMessage && isLikelyFallbackMessage(latestKpMessage));

  // Auto-dismiss state sync toast after 6s
  useEffect(() => {
    if (!syncToast) return;
    const timer = window.setTimeout(() => setSyncToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [syncToast]);

  // Auto-scroll narrative theater when new messages or streaming deltas arrive
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [
    session.messages.length,
    streamingText?.content,
    kpStatusHint,
    session.pendingPublicCheck?.checkId,
    optimisticPlayerMsg,
  ]);

  // Clear lastFailedCheckResult when pendingPublicCheck disappears or changes
  useEffect(() => {
    if (!session.pendingPublicCheck) {
      setLastFailedCheckResult(null);
    } else if (
      lastFailedCheckResult &&
      lastFailedCheckResult.checkId !== session.pendingPublicCheck.checkId
    ) {
      setLastFailedCheckResult(null);
    }
  }, [session.pendingPublicCheck, lastFailedCheckResult]);

  const handleTurnStreamEvent = useCallback(
    (event: SseTurnEvent) => {
      switch (event.type) {
        case 'turn_started':
          setKpStatusHint('守秘人正在翻阅档案并推演局势...');
          break;
        case 'kp_status':
          setKpStatusHint(event.message || '帷幕之后传来骰声...');
          break;
        case 'narrative_delta':
          setStreamingText((prev) => {
            if (
              prev &&
              prev.speakerName === event.speakerName &&
              prev.speakerRole === event.speakerRole
            ) {
              return { ...prev, content: prev.content + event.delta };
            }
            return {
              speakerName: event.speakerName,
              speakerRole: event.speakerRole,
              content: event.delta,
            };
          });
          break;
        case 'public_check_resolved':
          if (!event.result.success) {
            setLastFailedCheckResult(event.result);
          } else {
            setLastFailedCheckResult(null);
          }
          break;
        case 'state_synced':
          setStreamingText(null);
          setOptimisticPlayerMsg(null);
          setKpStatusHint(null);
          setSuggestedActions(event.suggestedActions ?? []);
          onSessionUpdate(event.state);
          break;
        case 'error':
          setWorkspaceError(event.message);
          setDiagnosticIssueAlert(true);
          setKpStatusHint(null);
          setStreamingText(null);
          setOptimisticPlayerMsg(null);
          break;
        case 'turn_finished':
          setKpStatusHint(null);
          setStreamingText(null);
          setOptimisticPlayerMsg(null);
          break;
        default:
          break;
      }
    },
    [onSessionUpdate]
  );

  const runTurnCall = async (
    executor: (callbacks: {
      onEvent: (event: SseTurnEvent) => void;
      onTokenStats: (stats: TokenStats) => void;
    }) => Promise<{
      state: PublicSessionState | null;
      suggestedActions: string[];
      tokenStats: TokenStats | null;
    }>,
    initialStatusHint = '守秘人正在审视你的行动...'
  ) => {
    setWorkspaceError(null);
    setBusy(true);
    setKpStatusHint(initialStatusHint);
    setStreamingText(null);

    try {
      let latestStats: TokenStats | null = null;
      const result = await executor({
        onEvent: handleTurnStreamEvent,
        onTokenStats: (stats) => {
          latestStats = stats;
        },
      });
      if (result.state) {
        onSessionUpdate(result.state, result.tokenStats ?? latestStats);
      } else if (latestStats) {
        onSessionUpdate(session, latestStats);
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : '与守秘人通讯中断');
      setDiagnosticIssueAlert(true);
      setOptimisticPlayerMsg(null);
    } finally {
      setBusy(false);
      setKpStatusHint(null);
      setStreamingText(null);
    }
  };

  const handleRerollTurn = async () => {
    if (busy || rerolling) return;
    setRerolling(true);
    setLastFailedCheckResult(null);
    try {
      await runTurnCall(
        (callbacks) => api.rerollTurn(session.sessionId, {}, callbacks),
        '守秘人正在重新推演本轮叙事...'
      );
    } finally {
      setRerolling(false);
    }
  };

  const handleManualStateSync = async () => {
    if (busy || syncingState) return;
    setSyncingState(true);
    setSyncToast(null);
    try {
      const res = await api.runStateSync(session.sessionId);
      onSessionUpdate(res.session);
      if (res.diagnosticsEntry.status !== 'ok') {
        setDiagnosticIssueAlert(true);
      }
      const detail =
        res.appliedChanges.length > 0
          ? res.appliedChanges.join('、')
          : res.syncSummary || '当前状态已是最新';
      setSyncToast({
        tone: 'ok',
        text: `状态同步完成：${detail}`,
      });
    } catch (err) {
      setDiagnosticIssueAlert(true);
      setSyncToast({
        tone: 'error',
        text: err instanceof Error ? `状态同步失败：${err.message}` : '状态同步请求失败',
      });
    } finally {
      setSyncingState(false);
    }
  };

  const handleSendAction = async (rawText?: string) => {
    const text = (rawText ?? inputText).trim();
    if (!text || busy) return;
    if (!rawText) setInputText('');
    setOptimisticPlayerMsg(text);

    await runTurnCall((callbacks) =>
      api.sendAction(session.sessionId, { input: text }, callbacks)
    );
  };

  const handleTravel = async (targetLocationId: string, targetSubAreaId?: string) => {
    if (busy) return;
    await runTurnCall((callbacks) =>
      api.travel(session.sessionId, { targetLocationId, targetSubAreaId }, callbacks)
    );
  };

  const handleResolveCheck = async (
    action: 'roll' | 'spend_luck' | 'push',
    extra?: { luckAmount?: number; pushJustification?: string }
  ) => {
    const check = session.pendingPublicCheck;
    if (!check || busy) return;
    await runTurnCall((callbacks) =>
      api.resolvePublicCheck(
        session.sessionId,
        {
          checkId: check.checkId,
          action,
          luckAmount: extra?.luckAmount,
          pushJustification: extra?.pushJustification,
        },
        callbacks
      )
    );
  };

  const handleCompanionSend = async (companionId: string, message: string) => {
    if (busy || sendingCompanionId) return;
    setSendingCompanionId(companionId);
    setWorkspaceError(null);
    try {
      let latestStats: TokenStats | null = null;
      const result = await api.sendCompanionChat(
        session.sessionId,
        companionId,
        { message },
        {
          onEvent: handleTurnStreamEvent,
          onTokenStats: (stats) => {
            latestStats = stats;
          },
        }
      );
      if (result.state) {
        onSessionUpdate(result.state, result.tokenStats ?? latestStats);
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'BP 机讯息发送失败');
    } finally {
      setSendingCompanionId(null);
    }
  };

  const handleMarkCompanionRead = useCallback(
    async (companionId: string) => {
      try {
        const updated = await api.markCompanionRead(session.sessionId, companionId);
        onSessionUpdate(updated);
      } catch {
        // Non-fatal UI sync
      }
    },
    [session.sessionId, onSessionUpdate]
  );

  const handleToggleCinemaCombat = async () => {
    try {
      const updated = await api.updateSessionOptions(session.sessionId, {
        cinemaCombatEnabled: !session.cinemaCombatEnabled,
      });
      onSessionUpdate(updated);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : '切换战斗模式失败');
    }
  };

  const handleCreateCheckpoint = async (label: string) => {
    const updated = await api.createCheckpoint(session.sessionId, { label });
    onSessionUpdate(updated);
  };

  const handleRewindBranch = async (
    targetBranchNodeId: string,
    forkNewBranch: boolean,
    forkLabel?: string
  ) => {
    const updated = await api.rewindBranch(session.sessionId, {
      targetBranchNodeId,
      forkNewBranch,
      forkLabel,
    });
    setLastFailedCheckResult(null);
    setSuggestedActions([]);
    onSessionUpdate(updated);
  };

  // Filtered skills for quick lookup
  const inv = session.investigator;
  const checkedSkillSet = useMemo(() => new Set(inv.checkedSkills), [inv.checkedSkills]);

  const displayedSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return COC7_SKILLS.map((def) => ({
      def,
      value: inv.skills[def.id] ?? 0,
      checked: checkedSkillSet.has(def.id),
    }))
      .filter(({ def, value }) => {
        if (!q) return value >= 15 || checkedSkillSet.has(def.id) || def.id === 'spot_hidden' || def.id === 'listen' || def.id === 'library_use';
        return (
          def.nameZh.toLowerCase().includes(q) ||
          def.nameEn.toLowerCase().includes(q) ||
          def.id.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.value - a.value);
  }, [inv.skills, checkedSkillSet, skillQuery]);

  // Filtered clues
  const clueMap = useMemo(() => new Map(session.clues.map((c) => [c.id, c])), [session.clues]);
  const filteredClues = useMemo(() => {
    const q = clueQuery.trim().toLowerCase();
    if (!q) return session.clues;
    return session.clues.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.summary.toLowerCase().includes(q) ||
        (c.fullText ?? '').toLowerCase().includes(q)
    );
  }, [session.clues, clueQuery]);

  const sanDanger =
    inv.derived.san <= Math.max(15, Math.floor(inv.derived.sanMax * 0.35)) ||
    inv.condition.insanityState !== 'sane';

  const quickChips = suggestedActions.length > 0 ? suggestedActions : GENERIC_QUICK_ACTIONS;

  return (
    <div className="archive-backdrop flex h-screen flex-col overflow-hidden text-[#e4dfd3]">
      {/* Top Dossier Masthead */}
      <header className="z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#22303a] bg-[#080c0f]/95 px-4 py-2.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onExitToHall}
            className="inline-flex items-center gap-1.5 rounded border border-[#243440] bg-[#0e151a] px-2.5 py-1.5 text-xs text-[#9fb0ba] transition hover:border-[#c9a66b]/60 hover:text-[#f5ead4]"
            title="返回模组大厅"
          >
            <Home className="h-3.5 w-3.5" />
            大厅
          </button>

          <div className="h-4 w-px bg-[#22313b]" />

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-narrative text-sm font-bold text-[#f3ead6]">
              {session.moduleTitle}
            </span>
            <span className="rounded border border-[#c9a66b]/45 bg-[#c9a66b]/12 px-2 py-0.5 text-[11px] font-medium text-[#ebd09a]">
              {session.actPublicTitle}
            </span>
          </div>

          {/* Clock & Location Breadcrumb */}
          <div className="hidden items-center gap-3 rounded border border-[#20303a] bg-[#0c1318] px-3 py-1 text-xs md:flex">
            <span className="inline-flex items-center gap-1.5 font-mono-dossier text-[#e6cf9b]">
              <Clock className="h-3.5 w-3.5 text-[#c9a66b]" />
              {session.clock.dateLabel} · {session.clock.timeFormatted}
              <span className="text-[10px] text-[#8da0ab]">
                ({getTimeSlotLabel(session.clock.timeSlot)})
              </span>
            </span>
            <span className="text-[#2c404e]">|</span>
            <span className="inline-flex items-center gap-1 text-[#9ed8e3]">
              <Compass className="h-3.5 w-3.5 text-[#55b2c2]" />
              {session.currentLocationDisplayName}
              {session.currentSubAreaDisplayName && (
                <span className="text-[#7896a3]">/ {session.currentSubAreaDisplayName}</span>
              )}
            </span>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleToggleCinemaCombat()}
            className={`hidden items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] transition sm:inline-flex ${
              session.cinemaCombatEnabled
                ? 'border-[#c9a66b]/45 bg-[#19150e] text-[#e7ca8d]'
                : 'border-[#253540] bg-[#0e151a] text-[#899aa5]'
            }`}
            title="切换电影化战斗叙事（杂兵快速推演，头目战保持标准 CoC 7th 检定）"
          >
            <Film className="h-3.5 w-3.5" />
            电影战斗：{session.cinemaCombatEnabled ? '开' : '关'}
          </button>

          <button
            type="button"
            onClick={() => setBranchModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded border border-[#2b3f4d] bg-[#101920] px-3 py-1.5 text-xs text-[#c7d6df] transition hover:border-[#c9a66b]/70 hover:text-[#f7e7c5]"
          >
            <GitBranch className="h-3.5 w-3.5 text-[#c9a66b]" />
            分支存档
            <span className="font-mono-dossier text-[10px] text-[#7c909c]">
              ({session.branches.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDiagnosticsOpen(true)}
            className="relative inline-flex items-center gap-1.5 rounded border border-[#253540] bg-[#0e151a] px-2.5 py-1.5 text-xs text-[#9fb0ba] transition hover:border-[#c9a66b]/65 hover:text-[#f5ead4]"
            title="查看零剧透技术诊断与通信遥测日志"
          >
            <Terminal className="h-3.5 w-3.5 text-[#c9a66b]" />
            <span className="hidden sm:inline">诊断</span>
            {hasDiagnosticAlert && (
              <span
                className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)] animate-pulse"
                aria-label="存在异常或降级记录"
              />
            )}
          </button>

          <ThemeToggleButton theme={theme} onToggle={onToggleTheme} compact />

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded border border-[#253540] bg-[#0e151a] px-2.5 py-1.5 text-xs text-[#9fb0ba] transition hover:border-[#3c5666] hover:text-white"
            title="API 通讯配置"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                llmConfig?.configured ? 'bg-[#38e08e]' : 'bg-[#c9a66b]'
              }`}
            />
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main Three-Column Investigation Desk */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 lg:grid-cols-12">
        {/* ================= LEFT COLUMN: Investigator Status, Skills, Inventory, BP Pager ================= */}
        <aside className="archive-panel flex min-h-0 flex-col overflow-hidden rounded-lg lg:col-span-3">
          {/* Investigator Dossier Header & Vitals */}
          <div className="shrink-0 space-y-3 border-b border-[#202e38] bg-[#0c1216]/90 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-narrative text-base font-bold text-[#f4ebd8]">{inv.name}</h2>
                <div className="text-[11px] text-[#8d9ea8]">
                  {inv.occupationName} · {inv.age}岁 · 信用 {inv.creditRating}
                </div>
              </div>
              <span className="rounded border border-[#263844] bg-[#090e12] px-2 py-0.5 font-mono-dossier text-[10px] text-[#8eb6c1]">
                回合 T{session.turnIndex}
              </span>
            </div>

            {/* HP / MP / SAN / LUCK Bars */}
            <div className="space-y-2">
              <VitalBar
                icon={<Heart className="h-3 w-3 text-[#d95360]" />}
                label="生命 HP"
                current={inv.derived.hp}
                max={inv.derived.hpMax}
                barColor="bg-gradient-to-r from-[#8f222d] to-[#c9424f]"
                danger={inv.derived.hp <= Math.ceil(inv.derived.hpMax / 2)}
              />
              <VitalBar
                icon={<Zap className="h-3 w-3 text-[#55b2c2]" />}
                label="魔法 MP"
                current={inv.derived.mp}
                max={inv.derived.mpMax}
                barColor="bg-gradient-to-r from-[#245e6b] to-[#55b2c2]"
              />
              <VitalBar
                icon={<Brain className="h-3 w-3 text-[#c9a66b]" />}
                label="理智 SAN"
                current={inv.derived.san}
                max={inv.derived.sanMax}
                barColor={
                  sanDanger
                    ? 'bg-gradient-to-r from-[#7d1823] to-[#d63d4c]'
                    : 'bg-gradient-to-r from-[#8f7140] to-[#d4b072]'
                }
                danger={sanDanger}
              />
              <VitalBar
                icon={<Sparkles className="h-3 w-3 text-[#38e08e]" />}
                label="幸运 LUCK"
                current={inv.derived.luck}
                max={99}
                barColor="bg-gradient-to-r from-[#1e6a4a] to-[#38e08e]"
              />
            </div>

            {/* Compact Combat/Derived Row */}
            <div className="grid grid-cols-4 gap-1.5 text-center font-mono-dossier text-[10px]">
              <MiniStat label="MOV" value={`${inv.derived.mov}`} />
              <MiniStat label="DB" value={inv.derived.db} />
              <MiniStat label="体格" value={`${inv.derived.build}`} />
              <MiniStat label="护甲" value={`${inv.armor}`} />
            </div>

            {/* Health/Insanity Condition & Custom Module Tracker Badges */}
            <div className="flex flex-wrap gap-1.5">
              {inv.condition.majorWound && (
                <StatusChip tone="crimson" label="重伤" />
              )}
              {inv.condition.dying && <StatusChip tone="crimson" label="濒死" />}
              {inv.condition.unconscious && <StatusChip tone="crimson" label="昏迷" />}
              {inv.condition.dead && <StatusChip tone="crimson" label="死亡" />}
              {inv.condition.insanityState !== 'sane' && (
                <StatusChip
                  tone="crimson"
                  label={getInsanityLabel(inv.condition.insanityState)}
                />
              )}
              {inv.condition.phobias.map((p) => (
                <StatusChip key={`phobia-${p}`} tone="crimson" label={`恐惧：${p}`} />
              ))}
              {inv.condition.manias.map((m) => (
                <StatusChip key={`mania-${m}`} tone="gold" label={`躁狂：${m}`} />
              ))}
              {session.visibleTrackers.map((tracker) => (
                <CustomTrackerBadge key={tracker.id} tracker={tracker} />
              ))}
            </div>

            {/* Compact Silent State-Sync Housekeeper Control */}
            <StateSyncMiniBar
              status={session.stateSyncStatus}
              configuredInterval={llmConfig?.stateSyncIntervalTurns}
              syncing={syncingState}
              disabled={busy}
              onSync={() => void handleManualStateSync()}
            />

            {syncToast && (
              <div
                className={`state-sync-toast flex items-start justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] leading-relaxed ${
                  syncToast.tone === 'ok'
                    ? 'border-[#38e08e]/45 bg-[#0b1f16]/90 text-[#a5efc9]'
                    : 'border-[#c43b47]/55 bg-[#280e13]/90 text-[#f8b9bf]'
                }`}
              >
                <span>{syncToast.text}</span>
                <button
                  type="button"
                  onClick={() => setSyncToast(null)}
                  className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
                  aria-label="关闭同步提示"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {/* Left Sub-Tabs */}
          <div className="grid shrink-0 grid-cols-3 border-b border-[#202e38] bg-[#0a0f13] text-xs">
            <button
              type="button"
              onClick={() => setLeftTab('skills')}
              className={`inline-flex items-center justify-center gap-1 py-2.5 font-medium transition ${
                leftTab === 'skills'
                  ? 'border-b-2 border-[#c9a66b] bg-[#131b21] text-[#f4e2bc]'
                  : 'text-[#82939e] hover:text-[#d8e0e6]'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              技能表
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('inventory')}
              className={`inline-flex items-center justify-center gap-1 py-2.5 font-medium transition ${
                leftTab === 'inventory'
                  ? 'border-b-2 border-[#c9a66b] bg-[#131b21] text-[#f4e2bc]'
                  : 'text-[#82939e] hover:text-[#d8e0e6]'
              }`}
            >
              <Backpack className="h-3.5 w-3.5" />
              物品({inv.inventory.length})
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('pager')}
              className={`relative inline-flex items-center justify-center gap-1 py-2.5 font-medium transition ${
                leftTab === 'pager'
                  ? 'border-b-2 border-[#38e08e] bg-[#0a1a14] text-[#9ff4c7]'
                  : 'text-[#82939e] hover:text-[#d8e0e6]'
              }`}
            >
              <Radio className="h-3.5 w-3.5 text-[#38e08e]" />
              BP机
              {totalUnreadCompanions > 0 && (
                <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#c43b47] px-1 font-mono-dossier text-[9px] font-bold text-white shadow-[0_0_8px_#c43b47]">
                  {totalUnreadCompanions}
                </span>
              )}
            </button>
          </div>

          {/* Left Tab Body */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {leftTab === 'skills' && (
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#647682]" />
                  <input
                    type="text"
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                    placeholder="检索全部 53 项技能..."
                    className="w-full rounded border border-[#22323d] bg-[#090e12] py-1.5 pl-8 pr-2.5 text-xs text-[#e6e0d4] placeholder-[#566772] outline-none focus:border-[#c9a66b]"
                  />
                </div>

                <div className="space-y-1">
                  {displayedSkills.map(({ def, value, checked }) => (
                    <div
                      key={def.id}
                      className="flex items-center justify-between rounded border border-[#1d2a33] bg-[#0b1115]/90 px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {checked && (
                          <Star
                            className="h-3 w-3 shrink-0 fill-[#c9a66b] text-[#c9a66b]"
                            aria-label="已获成长标记"
                          />
                        )}
                        <span className="truncate text-[#dcd6c9]">{def.nameZh}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 font-mono-dossier">
                        <span className="font-bold text-[#f2dfb3]">{value}</span>
                        <span className="text-[10px] text-[#6d7f8b]">
                          {Math.floor(value / 2)}/{Math.floor(value / 5)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {leftTab === 'inventory' && (
              <div className="space-y-2">
                {inv.inventory.length === 0 ? (
                  <div className="rounded border border-dashed border-[#23333e] py-8 text-center text-xs text-[#6f808c]">
                    随身物品栏空空如也
                  </div>
                ) : (
                  inv.inventory.map((item) => (
                    <div
                      key={item.id}
                      className="rounded border border-[#22323d] bg-[#0b1116] p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#f1e9d8]">
                          {item.name}
                          {item.quantity > 1 && (
                            <span className="ml-1.5 font-mono-dossier text-[11px] text-[#c9a66b]">
                              ×{item.quantity}
                            </span>
                          )}
                        </span>
                        <span className="rounded border border-[#293c49] bg-[#10181f] px-1.5 py-0.2 text-[10px] text-[#95adb9]">
                          {getItemCategoryLabel(item.category)}
                        </span>
                      </div>
                      {item.description && (
                        <p className="mt-1 text-[11px] leading-relaxed text-[#92a2ac]">
                          {item.description}
                        </p>
                      )}
                      {(item.damage || item.ammo !== undefined || item.tags.length > 0) && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono-dossier text-[10px]">
                          {item.damage && (
                            <span className="rounded bg-[#2b1015] px-1.5 py-0.5 text-[#f49ca5]">
                              伤害 {item.damage}
                            </span>
                          )}
                          {item.ammo !== undefined && (
                            <span className="rounded bg-[#142028] px-1.5 py-0.5 text-[#9ed9e6]">
                              弹药 {item.ammo}
                              {item.ammoMax !== undefined ? `/${item.ammoMax}` : ''}
                            </span>
                          )}
                          {item.tags.map((t) => (
                            <span
                              key={t}
                              className="rounded bg-[#1a1811] px-1.5 py-0.5 text-[#d7ba84]"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}

                {inv.knownSpells.length > 0 && (
                  <div className="mt-3 rounded border border-[#3a2842] bg-[#140d18] p-2.5 text-xs">
                    <div className="mb-1 text-[11px] font-semibold text-purple-300">
                      已习得秘术 / 法术
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {inv.knownSpells.map((sp) => (
                        <span
                          key={sp}
                          className="rounded border border-purple-500/35 bg-purple-950/60 px-2 py-0.5 text-[11px] text-purple-200"
                        >
                          {sp}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {leftTab === 'pager' && (
              <CompanionPagerPanel
                companions={session.companions}
                disabled={busy}
                sendingCompanionId={sendingCompanionId}
                onSendMessage={handleCompanionSend}
                onMarkRead={(id) => void handleMarkCompanionRead(id)}
              />
            )}
          </div>
        </aside>

        {/* ================= CENTER COLUMN: Narrative Theater & Interactive Check ================= */}
        <section className="archive-panel flex min-h-0 flex-col overflow-hidden rounded-lg lg:col-span-5">
          {/* Scene Title Bar */}
          <div className="flex shrink-0 items-center justify-between border-b border-[#202e38] bg-[#0b1115]/95 px-4 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Compass className="h-4 w-4 shrink-0 text-[#c9a66b]" />
              <div className="truncate">
                <span className="font-narrative text-sm font-semibold text-[#f3ead6]">
                  {session.currentLocationDisplayName}
                </span>
                {session.currentSubAreaDisplayName && (
                  <span className="ml-2 text-xs text-[#89a5b0]">
                    · {session.currentSubAreaDisplayName}
                  </span>
                )}
              </div>
            </div>
            <span className="shrink-0 font-mono-dossier text-[11px] text-[#c9a66b]">
              {session.clock.dateLabel} {session.clock.timeFormatted}
            </span>
          </div>

          {/* Phase 1 / Phase Boundary Completion Banner */}
          {session.phaseBoundaryReached && (
            <div className="shrink-0 border-b border-[#c9a66b]/55 bg-gradient-to-r from-[#1c170d] via-[#131d19] to-[#1c170d] px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#38e08e]" />
                  <div>
                    <div className="font-narrative text-sm font-bold text-[#f7e5be]">
                      Phase 1 完结 · 存档已安全保存
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#cfd9d4]">
                      {session.phaseBoundaryReached.notice}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBranchModalOpen(true)}
                  className="shrink-0 rounded border border-[#c9a66b]/65 bg-[#c9a66b]/18 px-3 py-1 text-[11px] font-medium text-[#f8e6c2] hover:bg-[#c9a66b]/30"
                >
                  查看档案分支
                </button>
              </div>
            </div>
          )}

          {/* Narrative Stream */}
          <div className="chat-stream-surface min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {session.messages.map((msg) => (
              <NarrativeBubble
                key={msg.id}
                message={msg}
                isLatestKp={msg.role === 'kp' && msg.id === latestKpMessageId}
                canReroll={session.canReroll !== false}
                rerolling={rerolling}
                busy={busy}
                onReroll={() => void handleRerollTurn()}
                onOpenDiagnostics={() => setDiagnosticsOpen(true)}
              />
            ))}

            {/* Optimistic Player Action Bubble while waiting for server */}
            {optimisticPlayerMsg && (
              <div className="chat-bubble-player ml-auto max-w-[88%] rounded-lg border border-[#3a3122] bg-[#17140e]/90 px-4 py-2.5 text-sm text-[#f3e6cc] opacity-85">
                <div className="mb-1 flex items-center justify-between text-[10px] text-[#b99d6b]">
                  <span>{inv.name}</span>
                  <span>发送中...</span>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">{optimisticPlayerMsg}</p>
              </div>
            )}

            {/* Live Streaming KP / Companion Delta */}
            {streamingText && streamingText.content && (
              <div className="chat-bubble-kp rounded-lg border border-[#273844] bg-[#0d141a]/95 px-4 py-3.5">
                <div className="mb-1.5 flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[#d9bc86]">{streamingText.speakerName}</span>
                  <span className="inline-flex items-center gap-1 font-mono-dossier text-[10px] text-[#55b2c2]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    叙事生成中
                  </span>
                </div>
                <div className="font-narrative text-[15px] leading-[1.85] text-[#e7e1d5]">
                  <MarkdownText content={streamingText.content} />
                  <span className="mt-1 inline-block h-4 w-1.5 animate-pulse bg-[#c9a66b] align-middle" />
                </div>
              </div>
            )}

            {/* Secret Roll / KP Thinking Atmospheric Cue (NEVER exposes secret numbers!) */}
            {busy && kpStatusHint && (
              <div className="flex items-center gap-2.5 rounded-md border border-[#263540] bg-[#0b1116]/90 px-3.5 py-2.5 text-xs text-[#9cb0bc]">
                <Dices className="h-4 w-4 animate-pulse text-[#c9a66b]" />
                <span className="font-narrative italic text-[#c9bfa9]">
                  {kpStatusHint.includes('暗') || kpStatusHint.includes('骰')
                    ? kpStatusHint
                    : `${kpStatusHint}（帷幕之后传来骰声…）`}
                </span>
              </div>
            )}

            <div ref={feedEndRef} />
          </div>

          {/* Error Banner */}
          {workspaceError && (
            <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded border border-[#c43b47]/60 bg-[#270e13] px-3.5 py-2 text-xs text-[#f9bcc2]">
              <span className="flex items-center gap-2">
                <AlertOctagon className="h-4 w-4 shrink-0 text-[#c43b47]" />
                {workspaceError}
              </span>
              <button
                type="button"
                onClick={() => setWorkspaceError(null)}
                className="text-[11px] text-[#f29aa3] underline"
              >
                忽略
              </button>
            </div>
          )}

          {/* Active Interactive Public Check Card */}
          {session.pendingPublicCheck && (
            <div className="shrink-0 px-3 pb-2">
              <ActivePublicCheckCard
                check={session.pendingPublicCheck}
                currentLuck={inv.derived.luck}
                lastFailedResult={lastFailedCheckResult}
                resolving={busy}
                onRoll={() => void handleResolveCheck('roll')}
                onSpendLuck={(amount) => void handleResolveCheck('spend_luck', { luckAmount: amount })}
                onPush={(justification) =>
                  void handleResolveCheck('push', { pushJustification: justification })
                }
              />
            </div>
          )}

          {/* Bottom Action Composer */}
          <div className="shrink-0 space-y-2 border-t border-[#202e38] bg-[#0a0f13]/95 p-3">
            {/* Suggested Quick Action Chips */}
            <div className="flex flex-wrap gap-1.5">
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={busy || Boolean(session.pendingPublicCheck)}
                  onClick={() => void handleSendAction(chip)}
                  className="rounded-full border border-[#253642] bg-[#10181f] px-2.5 py-1 text-[11px] text-[#b4c4ce] transition hover:border-[#c9a66b]/65 hover:bg-[#172129] hover:text-[#f6e6c3] disabled:opacity-40"
                >
                  {chip}
                </button>
              ))}
            </div>

            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendAction();
                  }
                }}
                disabled={busy || Boolean(session.pendingPublicCheck)}
                placeholder={
                  session.pendingPublicCheck
                    ? '请先完成上方的明骰检定...'
                    : '描述你的行动、提问或推理（Enter 发送，Shift+Enter 换行）...'
                }
                className="min-h-[54px] flex-1 resize-none rounded-md border border-[#273946] bg-[#080c0f] px-3 py-2 text-sm text-[#eee8dc] placeholder-[#586a76] outline-none transition focus:border-[#c9a66b] disabled:opacity-55"
              />
              <button
                type="button"
                disabled={busy || !inputText.trim() || Boolean(session.pendingPublicCheck)}
                onClick={() => void handleSendAction()}
                className="inline-flex h-[54px] shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#c9a66b]/80 bg-[#c9a66b]/22 px-4 text-xs font-semibold text-[#fbf0d8] transition hover:bg-[#c9a66b]/35 disabled:opacity-40"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                行动
              </button>
            </div>

            {/* Compact Token Consumption Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono-dossier text-[10px] text-[#6d7f8b]">
              <span className="inline-flex items-center gap-1">
                <Shield className="h-3 w-3 text-[#38e08e]/75" />
                L1-L3 物理防剧透防火墙运行中
              </span>
              <span className="inline-flex items-center gap-2">
                <Cpu className="h-3 w-3 text-[#c9a66b]/80" />
                {tokenStats ? (
                  <>
                    <span>累计 Token {tokenStats.totalTokens.toLocaleString()}</span>
                    <span className="text-[#546571]">
                      (入 {tokenStats.promptTokens.toLocaleString()} / 出{' '}
                      {tokenStats.completionTokens.toLocaleString()})
                    </span>
                  </>
                ) : (
                  <span>累计 Token 待统计</span>
                )}
              </span>
            </div>
          </div>
        </section>

        {/* ================= RIGHT COLUMN: Interactive Map Atlas & Clue Board ================= */}
        <aside className="archive-panel flex min-h-0 flex-col overflow-hidden rounded-lg lg:col-span-4">
          {/* Right Tabs */}
          <div className="grid shrink-0 grid-cols-2 border-b border-[#202e38] bg-[#0a0f13] text-xs">
            <button
              type="button"
              onClick={() => setRightTab('map')}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 font-medium transition ${
                rightTab === 'map'
                  ? 'border-b-2 border-[#55b2c2] bg-[#0e1920] text-[#c2eef7]'
                  : 'text-[#82939e] hover:text-[#d8e0e6]'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              交互地图册
            </button>
            <button
              type="button"
              onClick={() => setRightTab('clues')}
              className={`inline-flex items-center justify-center gap-1.5 py-2.5 font-medium transition ${
                rightTab === 'clues'
                  ? 'border-b-2 border-[#c9a66b] bg-[#16140e] text-[#f5e3be]'
                  : 'text-[#82939e] hover:text-[#d8e0e6]'
              }`}
            >
              <BookMarked className="h-3.5 w-3.5" />
              线索板 ({session.clues.length})
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
            {rightTab === 'map' ? (
              <div className="space-y-4">
                <InteractiveMap
                  maps={session.maps}
                  theme={theme}
                  disabled={busy || Boolean(session.pendingPublicCheck)}
                  onTravel={(locId, subId) => void handleTravel(locId, subId)}
                />

                {/* Compact Recent Clues Preview beneath Map */}
                <div className="border-t border-[#1e2c35] pt-3">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#d9bc86]">
                      <FileSearch className="h-3.5 w-3.5" />
                      最新收集线索 ({session.clues.length})
                    </span>
                    {session.clues.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRightTab('clues')}
                        className="text-[11px] text-[#55b2c2] hover:underline"
                      >
                        展开线索板 →
                      </button>
                    )}
                  </div>
                  {session.clues.length === 0 ? (
                    <div className="rounded border border-dashed border-[#22323d] px-3 py-4 text-center text-[11px] text-[#6d7e8a]">
                      尚无线索归档，探索现场并检定以收集物证。
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {session.clues.slice(-3).reverse().map((clue) => (
                        <button
                          key={clue.id}
                          type="button"
                          onClick={() => {
                            setExpandedClueId(clue.id);
                            setRightTab('clues');
                          }}
                          className="w-full rounded border border-[#22323d] bg-[#0b1116] px-3 py-2 text-left transition hover:border-[#c9a66b]/55"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium text-[#f0e8d6]">
                              {clue.title}
                            </span>
                            <span className="shrink-0 text-[10px] text-[#8da2ae]">
                              {getClueCategoryLabel(clue.category)}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-[#8797a2]">
                            {clue.summary}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#647682]" />
                  <input
                    type="text"
                    value={clueQuery}
                    onChange={(e) => setClueQuery(e.target.value)}
                    placeholder="检索已收集线索与证词..."
                    className="w-full rounded border border-[#22323d] bg-[#090e12] py-1.5 pl-8 pr-2.5 text-xs text-[#e6e0d4] placeholder-[#566772] outline-none focus:border-[#c9a66b]"
                  />
                </div>

                {filteredClues.length === 0 ? (
                  <div className="rounded border border-dashed border-[#22323d] py-12 text-center text-xs text-[#6f808c]">
                    {session.clues.length === 0
                      ? '目前尚未归档任何物证或线索。'
                      : '未找到匹配的线索条目。'}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredClues.map((clue) => (
                      <ClueCardView
                        key={clue.id}
                        clue={clue}
                        clueMap={clueMap}
                        expanded={expandedClueId === clue.id}
                        onToggle={() =>
                          setExpandedClueId((prev) => (prev === clue.id ? null : clue.id))
                        }
                        onJumpRelated={(id) => setExpandedClueId(id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Save Branch Tree Modal */}
      <SaveBranchModal
        open={branchModalOpen}
        branches={session.branches}
        currentBranchNodeId={session.currentBranchNodeId}
        onClose={() => setBranchModalOpen(false)}
        onCreateCheckpoint={handleCreateCheckpoint}
        onRewind={handleRewindBranch}
      />

      {/* Zero-Spoiler Technical Diagnostics Drawer */}
      <DebugDiagnosticsDrawer
        open={diagnosticsOpen}
        sessionId={session.sessionId}
        moduleTitle={session.moduleTitle}
        onClose={() => setDiagnosticsOpen(false)}
        onLogsLoaded={(logs) => {
          const latest = logs[0];
          setDiagnosticIssueAlert(Boolean(latest && latest.status !== 'ok'));
        }}
      />
    </div>
  );
}

function isLikelyFallbackMessage(message: NarrativeMessage): boolean {
  if (message.isFallback) return true;
  const text = message.content;
  return (
    /(?:API|模型|链路|服务).*(?:失败|断开|中断|异常|超时|未配置|不可用)/.test(text) ||
    /(?:守秘人暂时失联|暂未接通|未能成功响应|默认占位)/.test(text)
  );
}

function NarrativeBubble({
  message,
  isLatestKp,
  canReroll,
  rerolling,
  busy,
  onReroll,
  onOpenDiagnostics,
}: {
  message: NarrativeMessage;
  isLatestKp: boolean;
  canReroll: boolean;
  rerolling: boolean;
  busy: boolean;
  onReroll: () => void;
  onOpenDiagnostics: () => void;
}) {
  if (message.role === 'player') {
    return (
      <div className="ml-auto max-w-[88%] space-y-2">
        <div className="chat-bubble-player rounded-lg border border-[#4a3e2a] bg-[#19150e]/92 px-4 py-2.5">
          <div className="mb-1 flex items-center justify-between gap-3 text-[10px] text-[#c7aa76]">
            <span className="font-semibold">{message.speakerName}</span>
            {message.clockLabel && (
              <span className="font-mono-dossier opacity-80">{message.clockLabel}</span>
            )}
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#f4ead6]">
            {message.content}
          </p>
        </div>
        {message.publicCheckResults.length > 0 && (
          <div className="space-y-1.5">
            {message.publicCheckResults.map((res) => (
              <CheckResultCard key={res.checkId} result={res} />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (message.role === 'system') {
    return (
      <div className="space-y-2">
        <div className="chat-bubble-system rounded border border-[#243440] bg-[#0b1217]/88 px-3.5 py-2 text-xs text-[#9cb0bc]">
          <div className="mb-0.5 font-mono-dossier text-[10px] uppercase tracking-wider text-[#c9a66b]">
            [{message.speakerName}]
          </div>
          <MarkdownText content={message.content} compact className="leading-relaxed" />
        </div>
        {message.publicCheckResults.length > 0 && (
          <div className="space-y-1.5">
            {message.publicCheckResults.map((res) => (
              <CheckResultCard key={res.checkId} result={res} />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (message.role === 'companion') {
    return (
      <div className="chat-bubble-companion pager-screen rounded-lg px-4 py-3">
        <div className="mb-1.5 flex items-center justify-between gap-2 font-mono-dossier text-[11px] text-[#4de097]">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Radio className="h-3.5 w-3.5" />
            {message.speakerName}
          </span>
          {message.clockLabel && <span className="opacity-75">{message.clockLabel}</span>}
        </div>
        <MarkdownText
          content={message.content}
          compact
          className="text-sm leading-relaxed text-[#d4fae6]"
        />
      </div>
    );
  }

  const isFallback = isLikelyFallbackMessage(message);

  // KP Narrative (primary archival serif reading experience)
  return (
    <article
      className={`chat-bubble-kp space-y-2.5 rounded-lg border px-4 py-3.5 shadow-[inset_0_1px_0_rgba(201,166,107,0.05)] ${
        isFallback
          ? 'chat-bubble-fallback border-[#c43b47]/60 bg-[#1a0f12]/92'
          : 'border-[#22323d] bg-[#0d1419]/92'
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#1b2730] pb-1.5 text-[11px]">
        <div className="flex items-center gap-2">
          <span className="font-semibold tracking-wider text-[#d9bc86]">{message.speakerName}</span>
          {isFallback && (
            <span className="inline-flex items-center gap-1 rounded border border-[#c43b47]/55 bg-[#2c1015] px-1.5 py-0.2 text-[10px] font-medium text-[#ff9aa3]">
              <AlertTriangle className="h-2.5 w-2.5" />
              连接异常占位
            </span>
          )}
        </div>
        {message.clockLabel && (
          <span className="font-mono-dossier text-[10px] text-[#788a96]">
            {message.clockLabel}
          </span>
        )}
      </div>

      <MarkdownText
        content={message.content}
        className="font-narrative text-[15px] leading-[1.85] text-[#e7e1d4]"
      />

      {message.publicCheckResults.length > 0 && (
        <div className="space-y-1.5 pt-1">
          {message.publicCheckResults.map((res) => (
            <CheckResultCard key={res.checkId} result={res} />
          ))}
        </div>
      )}

      {isFallback && message.fallbackReason && (
        <div className="rounded border border-[#c43b47]/40 bg-[#240e12]/85 px-3 py-1.5 font-mono-dossier text-[11px] leading-relaxed text-[#f7b7bd]">
          原因：{message.fallbackReason}
        </div>
      )}

      {((isLatestKp && canReroll) || isFallback) && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#1b2730]/80 pt-2">
          {isFallback && (
            <button
              type="button"
              onClick={onOpenDiagnostics}
              className="kp-reroll-btn inline-flex items-center gap-1.5 rounded border border-[#2b3c48] bg-[#10181f] px-2.5 py-1 text-[11px] font-medium text-[#b8c6cf] transition hover:border-[#c9a66b]/65 hover:text-[#f5e3be]"
              title="打开零剧透技术诊断抽屉查看详细通信日志"
            >
              <Terminal className="h-3.5 w-3.5 text-[#c9a66b]" />
              查看诊断
            </button>
          )}
          {isLatestKp && canReroll && (
            <button
              type="button"
              disabled={busy || rerolling}
              onClick={onReroll}
              className={
                isFallback
                  ? 'kp-reroll-btn-fallback inline-flex items-center gap-1.5 rounded border border-[#c43b47]/80 bg-[#3a1218] px-3 py-1 text-xs font-semibold text-[#ffb3ba] shadow-[0_0_12px_rgba(196,59,71,0.22)] transition hover:bg-[#4e1820] disabled:opacity-50'
                  : 'kp-reroll-btn inline-flex items-center gap-1.5 rounded border border-[#2b3c48] bg-[#10181f] px-2.5 py-1 text-[11px] font-medium text-[#a5b4be] transition hover:border-[#c9a66b]/65 hover:bg-[#172129] hover:text-[#f5e3be] disabled:opacity-45'
              }
              title="从本轮前的干净状态重新生成守秘人回复（不叠加时间/状态变化）"
            >
              {rerolling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              <span>
                {rerolling
                  ? '正在重 roll...'
                  : isFallback
                    ? '连接异常 · 重 roll 回复'
                    : '重 roll'}
              </span>
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function StateSyncMiniBar({
  status,
  configuredInterval,
  syncing,
  disabled,
  onSync,
}: {
  status?: PublicSessionState['stateSyncStatus'];
  configuredInterval?: number;
  syncing: boolean;
  disabled: boolean;
  onSync: () => void;
}) {
  const interval = status?.intervalTurns ?? configuredInterval ?? 10;
  const turnsSince = status?.turnsSinceLastSync ?? 0;
  const remaining = interval > 0 ? Math.max(0, interval - turnsSince) : null;

  const tooltipLines: string[] = [];
  if (interval > 0) {
    tooltipLines.push(`自动状态同步：每 ${interval} 轮静默核对一次（已过 ${turnsSince} 轮）`);
  } else {
    tooltipLines.push('自动状态同步已关闭（仅手动同步）');
  }
  if (status?.lastSyncedAt) {
    tooltipLines.push(`上次同步：${status.lastSyncedAt}`);
  }
  if (status?.lastSyncSummary) {
    tooltipLines.push(`上次结果：${status.lastSyncSummary}`);
  }

  return (
    <div
      title={tooltipLines.join('\n')}
      className="flex items-center justify-between gap-2 rounded border border-[#1f2e38] bg-[#0a1014]/90 px-2.5 py-1.5 text-[11px]"
    >
      <div className="min-w-0">
        <div className="truncate text-[#9ab0bc]">
          {interval === 0 ? (
            <span>状态管家：仅手动</span>
          ) : remaining === 0 ? (
            <span className="text-[#d9bc86]">状态同步：即将自动执行</span>
          ) : (
            <span>
              距自动同步 <strong className="font-mono-dossier text-[#e6cf9b]">{remaining}</strong> 轮
            </span>
          )}
        </div>
        {status?.lastSyncSummary && (
          <div className="truncate text-[10px] text-[#6d7f8b]">
            上次：{status.lastSyncSummary}
          </div>
        )}
      </div>

      <button
        type="button"
        disabled={disabled || syncing}
        onClick={onSync}
        className="inline-flex shrink-0 items-center gap-1 rounded border border-[#2b424f] bg-[#101c23] px-2 py-1 text-[10px] font-medium text-[#a9dce6] transition hover:border-[#55b2c2] hover:text-white disabled:opacity-45"
      >
        <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
        {syncing ? '同步中' : '立即同步'}
      </button>
    </div>
  );
}

function VitalBar({
  icon,
  label,
  current,
  max,
  barColor,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  current: number;
  max: number;
  barColor: string;
  danger?: boolean;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (current / max) * 100)) : 0;
  return (
    <div className={danger ? 'animate-san-alert rounded p-0.5' : ''}>
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="inline-flex items-center gap-1 text-[#b7c4cc]">
          {icon}
          {label}
        </span>
        <span
          className={`font-mono-dossier font-bold ${danger ? 'text-[#ff8f99]' : 'text-[#efe6d4]'}`}
        >
          {current} / {max}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#141f27]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-[#1e2c35] bg-[#090e12] py-1">
      <div className="text-[9px] text-[#6d7f8b]">{label}</div>
      <div className="font-bold text-[#dfe6ea]">{value}</div>
    </div>
  );
}

function StatusChip({ tone, label }: { tone: 'crimson' | 'gold'; label: string }) {
  return (
    <span
      className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
        tone === 'crimson'
          ? 'border-[#c43b47]/65 bg-[#2d0e14] text-[#ff9aa3]'
          : 'border-[#c9a66b]/55 bg-[#231b0e] text-[#f2d699]'
      }`}
    >
      {label}
    </span>
  );
}

function CustomTrackerBadge({ tracker }: { tracker: PublicTrackerView }) {
  const formatted =
    typeof tracker.value === 'boolean'
      ? tracker.value
        ? '是'
        : '否'
      : Array.isArray(tracker.value)
        ? tracker.value.join('、') || '无'
        : tracker.max !== undefined
          ? `${tracker.value}/${tracker.max}`
          : String(tracker.value);

  return (
    <span
      title={tracker.description || tracker.label}
      className="inline-flex items-center gap-1 rounded border border-[#2f4554] bg-[#0e1a22] px-2 py-0.5 font-mono-dossier text-[10px] text-[#a7dce6]"
    >
      <span className="font-sans text-[#83a6b3]">{tracker.label}</span>
      <span className="font-bold text-[#e2f5f9]">{formatted}</span>
    </span>
  );
}

function ClueCardView({
  clue,
  clueMap,
  expanded,
  onToggle,
  onJumpRelated,
}: {
  clue: PublicClueCard;
  clueMap: Map<string, PublicClueCard>;
  expanded: boolean;
  onToggle: () => void;
  onJumpRelated: (id: string) => void;
}) {
  return (
    <div
      className={`rounded-md border p-3 transition ${
        expanded
          ? 'border-[#c9a66b]/65 bg-[#15130d]'
          : 'border-[#22323d] bg-[#0b1116] hover:border-[#364d5c]'
      }`}
    >
      <button type="button" onClick={onToggle} className="w-full text-left">
        <div className="flex items-start justify-between gap-2">
          <h4 className="font-narrative text-sm font-semibold text-[#f3ead6]">{clue.title}</h4>
          <span className="shrink-0 rounded border border-[#2c3e4a] bg-[#10181f] px-1.5 py-0.5 text-[10px] text-[#a4b8c4]">
            {getClueCategoryLabel(clue.category)}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-[#adb9c1]">{clue.summary}</p>
      </button>

      {expanded && (
        <div className="mt-2.5 space-y-2 border-t border-[#2d271c] pt-2.5">
          {clue.fullText && (
            <div className="font-narrative whitespace-pre-wrap rounded bg-[#0a0e12] p-2.5 text-xs leading-relaxed text-[#ded8ca]">
              {clue.fullText}
            </div>
          )}

          {clue.relatedClueIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 text-[#8c9ca6]">
                <Link2 className="h-3 w-3 text-[#c9a66b]" />
                关联线索：
              </span>
              {clue.relatedClueIds.map((rid) => {
                const target = clueMap.get(rid);
                if (!target) return null;
                return (
                  <button
                    key={rid}
                    type="button"
                    onClick={() => onJumpRelated(rid)}
                    className="rounded border border-[#3a3223] bg-[#16130c] px-2 py-0.5 text-[10px] text-[#e7ca8d] hover:border-[#c9a66b]"
                  >
                    {target.title}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
