import { useCallback, useEffect, useState } from 'react';
import type {
  CharacterCreationDraft,
  PublicLlmConfigView,
  PublicModuleSummary,
  PublicSessionState,
  SessionSummary,
} from '@coc-kp/shared';
import { api, type TokenStats } from './api/client';
import { ApiSettingsModal } from './components/ApiSettingsModal';
import { memoKey } from './components/MemoBoard';
import { GameWorkspace } from './components/GameWorkspace';
import { InvestigatorCreator } from './components/InvestigatorCreator';
import { ModuleSelector } from './components/ModuleSelector';
import { useTheme } from './hooks/useTheme';

type AppView =
  | { kind: 'hall' }
  | { kind: 'creator'; module: PublicModuleSummary }
  | { kind: 'workspace'; session: PublicSessionState };

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [view, setView] = useState<AppView>({ kind: 'hall' });
  const [modules, setModules] = useState<PublicModuleSummary[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [llmConfig, setLlmConfig] = useState<PublicLlmConfigView | null>(null);
  const [tokenStats, setTokenStats] = useState<TokenStats | null>(null);

  const [loadingHall, setLoadingHall] = useState(true);
  const [hallError, setHallError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const loadHallData = useCallback(async () => {
    setLoadingHall(true);
    setHallError(null);
    try {
      const [mods, sessList, settings] = await Promise.all([
        api.listModules(),
        api.listSessions(),
        api.getSettings().catch(() => null),
      ]);
      setModules(mods);
      setSessions(sessList);
      if (settings) setLlmConfig(settings);
    } catch (err) {
      setHallError(err instanceof Error ? err.message : '加载本地引擎数据失败');
    } finally {
      setLoadingHall(false);
    }
  }, []);

  useEffect(() => {
    void loadHallData();
  }, [loadHallData]);

  const handleResumeSession = async (sessionId: string) => {
    setHallError(null);
    try {
      const { session, tokenStats: stats } = await api.getSession(sessionId);
      setTokenStats(stats ?? null);
      setView({ kind: 'workspace', session });
    } catch (err) {
      setHallError(err instanceof Error ? err.message : '读取存档失败');
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    await api.deleteSession(sessionId);
    try { localStorage.removeItem(memoKey(sessionId)); } catch { /* Local storage unavailable. */ }
    setSessions((prev) => prev.filter((s) => s.sessionId !== sessionId));
  };

  const handleCreateSession = async (
    moduleId: string,
    payload: { draft: CharacterCreationDraft; cinemaCombatEnabled: boolean }
  ) => {
    const { session, tokenStats: stats } = await api.createSession({
      moduleId,
      character: payload.draft,
      cinemaCombatEnabled: payload.cinemaCombatEnabled,
    });
    setTokenStats(stats ?? null);
    setView({ kind: 'workspace', session });
  };

  const handleExitToHall = () => {
    setView({ kind: 'hall' });
    setTokenStats(null);
    void loadHallData();
  };

  return (
    <>
      {view.kind === 'hall' && (
        <ModuleSelector
          modules={modules}
          sessions={sessions}
          llmConfig={llmConfig}
          loading={loadingHall}
          error={hallError}
          theme={theme}
          onToggleTheme={toggleTheme}
          onRefresh={() => void loadHallData()}
          onOpenSettings={() => setSettingsOpen(true)}
          onSelectModule={(mod) => setView({ kind: 'creator', module: mod })}
          onResumeSession={(id) => void handleResumeSession(id)}
          onDeleteSession={handleDeleteSession}
        />
      )}

      {view.kind === 'creator' && (
        <InvestigatorCreator
          module={view.module}
          theme={theme}
          onToggleTheme={toggleTheme}
          onBack={() => setView({ kind: 'hall' })}
          onCreated={(payload) => handleCreateSession(view.module.id, payload)}
        />
      )}

      {view.kind === 'workspace' && (
        <GameWorkspace
          session={view.session}
          tokenStats={tokenStats}
          llmConfig={llmConfig}
          theme={theme}
          onToggleTheme={toggleTheme}
          onSessionUpdate={(next, stats) => {
            setView({ kind: 'workspace', session: next });
            if (stats !== undefined) {
              setTokenStats(stats);
            }
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onExitToHall={handleExitToHall}
        />
      )}

      <ApiSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        currentConfig={llmConfig}
        onSaved={(cfg) => setLlmConfig(cfg)}
      />
    </>
  );
}
