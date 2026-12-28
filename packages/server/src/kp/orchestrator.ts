import { randomUUID } from 'node:crypto';
import type {
  CharacterCreationDraft,
  CheckRequest,
  CheckResult,
  CreateCheckpointRequest,
  DiagnosticLogEntry,
  GameState,
  HiddenKpLogEntry,
  LoadedModulePack,
  KpStatePatch,
  LlmConfig,
  NarrativeMessage,
  PublicSessionState,
  RerollTurnRequest,
  ResolvePublicCheckRequest,
  RewindBranchRequest,
  SaveBranchNode,
  SseTurnEvent,
  StateSyncResponse,
  StateSyncStatus,
  TravelActionRequest,
} from '@coc-kp/shared';
import type {
  BranchTurnTrigger,
  EngineDatabase,
  SessionTokenStats,
  StoredBranchSnapshot,
  TokenUsageRecord,
} from '../db/store.js';
import type { LlmClient } from '../llm/types.js';
import { KP_NATIVE_TOOLS, mergePatches, parseKpOutput } from '../llm/parser.js';
import {
  applyLuckToCheck,
  applyStateEffect,
  buildInvestigatorFromDraft,
  createInitialGameState,
  executeEngineCheck,
  evaluateCheckModifiers,
  formatClockLabel,
  isLocationUnlocked,
  performPushRoll,
  resolveActiveEvents,
  resolveLocationDisplayName,
} from '../services/engine-bridge.js';
import type { ModuleRegistry } from '../services/module-registry.js';
import {
  projectPublicSessionState,
  sanitizePlayerNarrative,
} from './firewall.js';
import {
  buildKpChatMessages,
  buildMemorySummaryPrompt,
} from './prompt-builder.js';
import {
  applyNormalizedPatchToState,
  normalizePatchWithFuzzyMatch,
  runSilentStateSync,
} from './state-sync.js';
import {
  advanceCompanionsOffline,
  runIsolatedCompanionChat,
} from '../companions/companion-agent.js';
import {
  DiagnosticsStore,
  classifyLlmError,
  extractBaseUrlHost,
  redactPreviewForDiagnostics,
} from '../diagnostics/telemetry.js';

export type SseEmitter = (event: SseTurnEvent) => void;

export interface TurnExecutionResult {
  session: PublicSessionState;
  tokenStats: SessionTokenStats;
}

interface SessionSyncTracker {
  lastSyncTurn: number;
  lastSyncedAt?: string;
  lastSyncSummary?: string;
  inFlight: boolean;
}

function narrativeReminder(
  state: GameState,
  pack: LoadedModulePack,
  patch?: KpStatePatch,
  check?: { skillName: string; reason: string }
) {
  const changes = patch ? normalizePatchWithFuzzyMatch(patch, state, pack).changeSummaryItems : [];
  return [
    '本回合正文尚未展示，以下为尚未入账的草稿。请在正文中自然描写本回合发生的可见变化，逐件交代物品的取得过程，不泄露内部字段或隐藏信息。',
    changes.join('、'),
    patch?.grantCustomItems?.map(item => item.name + '：' + item.description).join('、'),
    check && '写到请求检定为止：' + check.skillName + '，' + check.reason,
  ].filter(Boolean).join('\n');
}

export class GameOrchestrator {
  private readonly resolvingChecks = new Set<string>();
  private readonly syncTrackers = new Map<string, SessionSyncTracker>();
  private readonly pendingBackgroundSyncs = new Map<string, Promise<void>>();

  constructor(
    private readonly db: EngineDatabase,
    private readonly registry: ModuleRegistry,
    private readonly llmClient: LlmClient,
    private readonly diagnostics: DiagnosticsStore = new DiagnosticsStore()
  ) {}

  private requireModule(moduleId: string): LoadedModulePack {
    const mod = this.registry.get(moduleId);
    if (!mod) {
      throw new HttpError(404, `未找到模组包: ${moduleId}`);
    }
    return mod.pack;
  }

  private requireLlmConfig(): LlmConfig {
    const cfg = this.db.getLlmConfig();
    if (!cfg || !cfg.apiKey) {
      throw new HttpError(400, '尚未配置 LLM API Key，请先在右上角“API 设置”中完成配置。');
    }
    return cfg;
  }

  private requireSession(sessionId: string): {
    snapshot: StoredBranchSnapshot;
    pack: LoadedModulePack;
  } {
    const snapshot = this.db.getCurrentSnapshot(sessionId);
    if (!snapshot) {
      throw new HttpError(404, `未找到存档会话: ${sessionId}`);
    }
    const pack = this.requireModule(snapshot.gameState.moduleId);
    return { snapshot, pack };
  }

  private resolveCurrentLocationDisplayName(state: GameState, pack: LoadedModulePack): string {
    const loc = pack.locations.find((l) => l.id === state.currentLocationId);
    if (!loc) return state.currentLocationId;
    return resolveLocationDisplayName(loc, state);
  }

  private getStateSyncStatus(sessionId: string, currentTurn: number): StateSyncStatus {
    const cfg = this.db.getLlmConfig();
    const intervalTurns = cfg?.stateSyncIntervalTurns ?? 10;
    const tracker = this.syncTrackers.get(sessionId);
    const lastSyncTurn = tracker?.lastSyncTurn ?? 0;
    return {
      turnsSinceLastSync: Math.max(0, currentTurn - lastSyncTurn),
      intervalTurns,
      lastSyncedAt: tracker?.lastSyncedAt,
      lastSyncSummary: tracker?.lastSyncSummary,
    };
  }

  private inferLegacyTrigger(
    current: StoredBranchSnapshot,
    parent: StoredBranchSnapshot | null
  ): BranchTurnTrigger | null {
    if (current.turnTrigger) return current.turnTrigger;
    if (!parent) {
      return current.gameState.turnIndex === 0 ? { kind: 'opening' } : null;
    }

    const delta = current.messages.slice(parent.messages.length);
    const lastPlayer = [...delta].reverse().find((m) => m.role === 'player');
    if (!lastPlayer) return null;

    const companionReply = [...delta].reverse().find((m) => m.role === 'companion' && m.speakerId);
    if (companionReply?.speakerId) {
      const stripped = lastPlayer.content.replace(/^（通过\s*.+?\s*联络\s*.+?）/, '').trim();
      return {
        kind: 'companion_chat',
        companionId: companionReply.speakerId,
        message: stripped || lastPlayer.content,
      };
    }

    return {
      kind: 'action',
      input: lastPlayer.content,
    };
  }

  private computeCanReroll(snapshot: StoredBranchSnapshot): boolean {
    if (snapshot.messages.length === 0) return false;
    const latest = snapshot.messages.at(-1);
    if (snapshot.gameState.pendingPublicCheck) return false;
    if (latest?.isFallback) return true;
    if (snapshot.turnTrigger) return true;
    if (!snapshot.node.parentNodeId) return snapshot.gameState.turnIndex === 0;
    const parent = this.db.getBranchSnapshot(snapshot.node.sessionId, snapshot.node.parentNodeId);
    return Boolean(this.inferLegacyTrigger(snapshot, parent));
  }

  getSessionDiagnostics(sessionId: string): DiagnosticLogEntry[] {
    this.requireSession(sessionId);
    return this.diagnostics.list(sessionId);
  }

  /**
   * Manually run the independent silent State-Sync Housekeeper right now,
   * updating the current branch snapshot in place without adding branch noise.
   */
  async triggerStateSync(sessionId: string): Promise<StateSyncResponse> {
    // Wait if an automatic background sync is already in flight
    const existingFlight = this.pendingBackgroundSyncs.get(sessionId);
    if (existingFlight) {
      await existingFlight.catch(() => {});
    }

    const { snapshot, pack } = this.requireSession(sessionId);
    const llmConfig = this.requireLlmConfig();
    if (snapshot.gameState.pendingPublicCheck) throw new HttpError(409, '请先完成明骰检定。');
    const tracker = this.syncTrackers.get(sessionId) ?? { lastSyncTurn: 0, inFlight: false };
    tracker.inFlight = true;
    this.syncTrackers.set(sessionId, tracker);

    try {
      const result = await runSilentStateSync({
        sessionId,
        state: snapshot.gameState,
        messages: snapshot.messages,
        pack,
        llmClient: this.llmClient,
        llmConfig,
        diagnostics: this.diagnostics,
        sinceTurnIndex: Math.max(0, tracker.lastSyncTurn),
      });

      if (this.db.getCurrentSnapshot(sessionId)?.node.id !== snapshot.node.id) {
        throw new HttpError(409, '存档已切换，本次同步结果已丢弃。');
      }
      const updatedNode: SaveBranchNode = {
        ...snapshot.node,
        clockLabel: formatClockLabel(result.nextState.clock),
        locationName: this.resolveCurrentLocationDisplayName(result.nextState, pack),
      };

      this.db.updateCurrentBranchInPlace(
        {
          ...snapshot,
          node: updatedNode,
          gameState: result.nextState,
        },
        result.usage.promptTokens > 0 || result.usage.completionTokens > 0
          ? result.usage
          : undefined
      );

      if (result.diagnosticsEntry.status === 'ok') {
        tracker.lastSyncTurn = result.nextState.turnIndex;
        tracker.lastSyncedAt = new Date().toISOString();
        tracker.lastSyncSummary = result.syncSummary;
      }

      const branches = this.db.listBranches(sessionId);
      const session = projectPublicSessionState({
        state: result.nextState,
        messages: snapshot.messages,
        branches,
        pack,
        canReroll: this.computeCanReroll({ ...snapshot, node: updatedNode, gameState: result.nextState }),
        stateSyncStatus: this.getStateSyncStatus(sessionId, result.nextState.turnIndex),
      });

      return {
        session,
        syncSummary: result.syncSummary,
        appliedChanges: result.appliedChanges,
        diagnosticsEntry: result.diagnosticsEntry,
      };
    } finally {
      tracker.inFlight = false;
    }
  }

  private maybeScheduleBackgroundStateSync(sessionId: string, currentTurn: number): void {
    const llmConfig = this.db.getLlmConfig();
    const interval = llmConfig?.stateSyncIntervalTurns ?? 10;
    if (!llmConfig?.apiKey || interval <= 0) return;

    const tracker = this.syncTrackers.get(sessionId) ?? { lastSyncTurn: 0, inFlight: false };
    if (tracker.inFlight) return;
    if (currentTurn - tracker.lastSyncTurn < interval) return;

    tracker.inFlight = true;
    this.syncTrackers.set(sessionId, tracker);

    const task = (async () => {
      try {
        const current = this.db.getCurrentSnapshot(sessionId);
        if (!current) return;
        const mod = this.registry.get(current.gameState.moduleId);
        if (!mod) return;

        const targetNodeId = current.node.id;
        const result = await runSilentStateSync({
          sessionId,
          state: current.gameState,
          messages: current.messages,
          pack: mod.pack,
          llmClient: this.llmClient,
          llmConfig,
          diagnostics: this.diagnostics,
          sinceTurnIndex: Math.max(0, tracker.lastSyncTurn),
        });

        // Re-check latest snapshot to avoid clobbering if user moved on during async sync
        const latest = this.db.getCurrentSnapshot(sessionId);
        if (latest && latest.node.id === targetNodeId && result.diagnosticsEntry.status === 'ok') {
          const updatedNode: SaveBranchNode = {
            ...latest.node,
            clockLabel: formatClockLabel(result.nextState.clock),
            locationName: this.resolveCurrentLocationDisplayName(result.nextState, mod.pack),
          };
          this.db.updateCurrentBranchInPlace(
            {
              ...latest,
              node: updatedNode,
              gameState: result.nextState,
            },
            result.usage.promptTokens > 0 || result.usage.completionTokens > 0
              ? result.usage
              : undefined
          );
          tracker.lastSyncTurn = result.nextState.turnIndex;
          tracker.lastSyncedAt = new Date().toISOString();
          tracker.lastSyncSummary = result.syncSummary;
        }
      } catch {
        // Background sync must never crash or disturb active play
      } finally {
        tracker.inFlight = false;
        this.pendingBackgroundSyncs.delete(sessionId);
      }
    })();

    this.pendingBackgroundSyncs.set(sessionId, task);
  }

  async waitForBackgroundSync(sessionId: string): Promise<void> {
    const p = this.pendingBackgroundSyncs.get(sessionId);
    if (p) await p.catch(() => {});
  }

  getPublicSession(sessionId: string): {
    session: PublicSessionState;
    tokenStats: SessionTokenStats;
  } {
    const { snapshot, pack } = this.requireSession(sessionId);
    const branches = this.db.listBranches(sessionId);
    return {
      session: projectPublicSessionState({
        state: snapshot.gameState,
        messages: snapshot.messages,
        branches,
        pack,
        canReroll: this.computeCanReroll(snapshot),
        stateSyncStatus: this.getStateSyncStatus(sessionId, snapshot.gameState.turnIndex),
      }),
      tokenStats: this.db.getTokenStats(sessionId),
    };
  }

  async createSession(params: {
    moduleId: string;
    character: CharacterCreationDraft;
    cinemaCombatEnabled: boolean;
  }): Promise<PublicSessionState> {
    const pack = this.requireModule(params.moduleId);
    let investigator;
    try {
      investigator = buildInvestigatorFromDraft(params.character, pack);
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : '调查员车卡数据校验失败。');
    }
    const sessionId = `sess_${randomUUID().slice(0, 10)}`;
    const rootNodeId = `br_${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    let state = createInitialGameState(pack, investigator, {
      sessionId,
      branchNodeId: rootNodeId,
      cinemaCombatEnabled: params.cinemaCombatEnabled,
    });

    const openingEvents = resolveActiveEvents(pack, state).filter(
      (ev) => ev.kind === 'opening' || ev.priority >= 90
    );
    const openingEvent = openingEvents[0];
    if (openingEvent) {
      state.triggeredEventIds.push(openingEvent.id);
      if (openingEvent.onTriggerEffects) {
        state = applyStateEffect(state, openingEvent.onTriggerEffects, pack);
      }
    }

    state = advanceCompanionsOffline(state, pack).nextState;

    const openingBaseState = structuredClone(state);
    const openingTrigger: BranchTurnTrigger = {
      kind: 'opening',
      baseState: openingBaseState,
    };

    const openingResult = await this.generateOpeningContent({
      sessionId,
      state,
      pack,
      openingReadAloud: openingEvent?.readAloudText,
      llmCfg: this.db.getLlmConfig(),
      diagKind: 'kp_turn',
    });
    state = openingResult.state;

    const messages: NarrativeMessage[] = [
      {
        id: `msg_${randomUUID().slice(0, 8)}`,
        turnIndex: 0,
        role: 'kp',
        speakerName: '守秘人 (KP)',
        content: openingResult.narrative,
        timestamp: now,
        clockLabel: formatClockLabel(state.clock),
        locationId: state.currentLocationId,
        publicCheckResults: [],
        isFallback: openingResult.isFallback || undefined,
        fallbackReason: openingResult.fallbackReason,
      },
    ];

    const hiddenKpLogs: HiddenKpLogEntry[] = openingResult.hiddenLog
      ? [openingResult.hiddenLog]
      : [];

    const rootNode: SaveBranchNode = {
      id: rootNodeId,
      sessionId,
      parentNodeId: null,
      label: '开局导入',
      kind: 'act_milestone',
      turnIndex: 0,
      clockLabel: formatClockLabel(state.clock),
      locationName: this.resolveCurrentLocationDisplayName(state, pack),
      createdAt: now,
    };

    const snapshot: StoredBranchSnapshot = {
      node: rootNode,
      gameState: state,
      messages,
      hiddenKpLogs,
      turnTrigger: openingTrigger,
    };

    this.db.createSessionWithInitialBranch({
      moduleTitle: pack.manifest.title,
      snapshot,
    });

    if (openingResult.tokenDelta) {
      this.db.updateCurrentBranchInPlace(snapshot, openingResult.tokenDelta);
    }

    return projectPublicSessionState({
      state,
      messages,
      branches: [rootNode],
      pack,
      canReroll: !state.pendingPublicCheck,
      stateSyncStatus: this.getStateSyncStatus(sessionId, 0),
    });
  }

  private async generateOpeningContent(params: {
    sessionId: string;
    state: GameState;
    pack: LoadedModulePack;
    openingReadAloud?: string;
    llmCfg: LlmConfig | null;
    note?: string;
    diagKind: 'kp_turn' | 'reroll';
  }): Promise<{
    state: GameState;
    narrative: string;
    isFallback: boolean;
    fallbackReason?: string;
    hiddenLog?: HiddenKpLogEntry;
    tokenDelta?: TokenUsageRecord;
  }> {
    const { sessionId, pack, openingReadAloud, llmCfg, note, diagKind } = params;
    let state = structuredClone(params.state);
    const now = new Date().toISOString();
    const started = Date.now();

    if (llmCfg?.apiKey) {
      const baseUrlHost = extractBaseUrlHost(llmCfg.baseUrl);
      try {
        const useTags = llmCfg.toolMode === 'structured_tags';
        const noteSuffix = note?.trim() ? `\n（额外演绎要求：${note.trim()}）` : '';
        const userInput = `【系统开局指令】游戏正式开始，请以守秘人身份严格依照开局导入事件为调查员渲染开场场景，并询问调查员接下来打算怎么做。${noteSuffix}`;
        const chatMsgs = buildKpChatMessages({
          pack,
          state,
          messages: [],
          userInput,
          useStructuredTagsInstruction: useTags,
        });
        const llmRes = await this.llmClient.complete(llmCfg, {
          purpose: 'kp',
          messages: chatMsgs,
          tools: useTags ? undefined : KP_NATIVE_TOOLS,
        });
        let totalUsage = { ...llmRes.usage };
        let envelope = parseKpOutput(llmRes.content, llmRes.toolCalls);
        const patchChanges: string[] = [];

        if (envelope.narrativeMissing) {
          const contMsgs = buildKpChatMessages({
            pack,
            state,
            messages: [],
            userInput: userInput + '\n' + narrativeReminder(state, pack, envelope.statePatch, envelope.requestPublicCheck),
            narrativeOnly: true,
            useStructuredTagsInstruction: true,
          });
          const res2 = await this.llmClient.complete(llmCfg, {
            purpose: 'kp',
            messages: contMsgs,
            tools: undefined,
          });
          totalUsage = {
            promptTokens: totalUsage.promptTokens + res2.usage.promptTokens,
            completionTokens: totalUsage.completionTokens + res2.usage.completionTokens,
            cachedTokens: totalUsage.cachedTokens + res2.usage.cachedTokens,
          };
          const env2 = parseKpOutput(res2.content, []);
          envelope = {
            ...env2,
            requestPublicCheck: envelope.requestPublicCheck ?? env2.requestPublicCheck,
            statePatch: envelope.statePatch ?? env2.statePatch,
            kpThought: [envelope.kpThought, env2.kpThought].filter(Boolean).join('\n---\n'),
          };
        }

        if (envelope.narrativeMissing || !envelope.playerNarrative.trim()) {
          const fallbackReason = 'parse_empty: 模型未返回有效开场叙事正文';
          this.diagnostics.record(sessionId, {
            kind: diagKind,
            status: 'fallback',
            model: llmRes.model,
            baseUrlHost,
            toolModeUsed: llmRes.usedMode,
            durationMs: Date.now() - started,
            promptTokens: totalUsage.promptTokens,
            completionTokens: totalUsage.completionTokens,
            messageCount: chatMsgs.length,
            errorCategory: 'parse_empty',
            errorSummary: fallbackReason,
            rawPreviewRedacted: redactPreviewForDiagnostics(llmRes.content, state, pack),
            statePatchSummary: patchChanges.join('、') || undefined,
          });
          const loc = pack.locations.find((l) => l.id === state.currentLocationId);
          return {
            state,
            narrative: `${openingReadAloud || loc?.baseDescription || '夜幕低垂，调查正式拉开帷幕。'}\n\n（提示：模型未产出有效正文，请点击下方「重 roll」重新生成开场。）`,
            isFallback: true,
            fallbackReason,
            tokenDelta: totalUsage,
          };
        }

        if (envelope.statePatch) {
          const applied = applyNormalizedPatchToState(state, envelope.statePatch, pack);
          state = applied.nextState;
          patchChanges.push(...applied.changeSummaryItems);
        }
        if (envelope.requestPublicCheck) {
          state.pendingPublicCheck = {
            ...envelope.requestPublicCheck,
            checkId: 'pck_' + randomUUID().slice(0, 8),
            visibility: 'public',
          };
        }
        const cleaned = sanitizePlayerNarrative(envelope.playerNarrative, state, pack);
        this.diagnostics.record(sessionId, {
          kind: diagKind,
          status: 'ok',
          model: llmRes.model,
          baseUrlHost,
          toolModeUsed: llmRes.usedMode,
          durationMs: Date.now() - started,
          promptTokens: totalUsage.promptTokens,
          completionTokens: totalUsage.completionTokens,
          messageCount: chatMsgs.length,
          statePatchSummary: patchChanges.join('、') || undefined,
        });

        return {
          state,
          narrative: cleaned.sanitizedNarrative,
          isFallback: false,
          hiddenLog: {
            id: `kplog_${randomUUID().slice(0, 8)}`,
            turnIndex: 0,
            timestamp: now,
            kpThought: envelope.kpThought,
            appliedStatePatch: envelope.statePatch as Record<string, unknown> | undefined,
            secretCheckResults: [],
            firewallAlerts: cleaned.alerts,
            tokenUsage: totalUsage,
          },
          tokenDelta: totalUsage,
        };
      } catch (err) {
        const classified = classifyLlmError(err);
        this.diagnostics.record(sessionId, {
          kind: diagKind,
          status: 'fallback',
          model: llmCfg.kpModel,
          baseUrlHost,
          toolModeUsed: llmCfg.toolMode === 'structured_tags' ? 'structured_tags' : 'native_tools',
          httpStatus: classified.httpStatus,
          durationMs: Date.now() - started,
          errorCategory: classified.category,
          errorSummary: classified.summary,
        });
        const loc = pack.locations.find((l) => l.id === state.currentLocationId);
        const fallbackText =
          openingReadAloud || loc?.baseDescription || '夜幕低垂，调查正式拉开帷幕。';
        return {
          state,
          narrative: `${fallbackText}\n\n（提示：开场未能连通 LLM，请检查 API 设置后点击下方「重 roll」重新生成开场。原因：${classified.summary}）`,
          isFallback: true,
          fallbackReason: classified.summary,
        };
      }
    }

    const loc = pack.locations.find((l) => l.id === state.currentLocationId);
    const fallbackText =
      openingReadAloud ||
      loc?.baseDescription ||
      '夜幕低垂，调查正式拉开帷幕。请先在右上角配置 OpenAI 兼容 API Key 后点击「重 roll」或输入你的第一步行动。';
    return {
      state,
      narrative: fallbackText,
      isFallback: true,
      fallbackReason: '尚未配置 LLM API Key',
    };
  }

  async handlePlayerAction(params: {
    sessionId: string;
    input: string;
    targetCompanionId?: string;
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    if (params.targetCompanionId) {
      const compRes = await this.handleCompanionChat({
        sessionId: params.sessionId,
        companionId: params.targetCompanionId,
        message: params.input,
        emit: params.emit,
      });
      return {
        session: compRes.session,
        tokenStats: compRes.tokenStats,
      };
    }

    const { snapshot, pack } = this.requireSession(params.sessionId);
    const llmConfig = this.requireLlmConfig();

    return await this.runActionFromSnapshot({
      baseSnapshot: snapshot,
      pack,
      llmConfig,
      input: params.input,
      diagKind: 'kp_turn',
      emit: params.emit,
    });
  }

  private async runActionFromSnapshot(params: {
    baseSnapshot: StoredBranchSnapshot;
    pack: LoadedModulePack;
    llmConfig: LlmConfig;
    input: string;
    note?: string;
    branchLabelPrefix?: string;
    diagKind: 'kp_turn' | 'reroll';
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    const { baseSnapshot, pack, llmConfig, input, note, branchLabelPrefix, diagKind, emit } =
      params;
    const state = structuredClone(baseSnapshot.gameState);
    const messages = structuredClone(baseSnapshot.messages);
    const hiddenKpLogs = structuredClone(baseSnapshot.hiddenKpLogs);

    if (state.pendingPublicCheck) {
      throw new HttpError(
        409,
        `当前存在尚未结算的明骰检定【${state.pendingPublicCheck.skillName}】，请先点击掷骰完成检定。`
      );
    }

    const nextTurn = state.turnIndex + 1;
    state.turnIndex = nextTurn;
    const now = new Date().toISOString();

    emit?.({ type: 'turn_started', turnIndex: nextTurn });
    emit?.({ type: 'kp_status', message: '守秘人正在推演局势...' });

    messages.push({
      id: `msg_${randomUUID().slice(0, 8)}`,
      turnIndex: nextTurn,
      role: 'player',
      speakerName: state.investigator.name,
      content: input,
      timestamp: now,
      clockLabel: formatClockLabel(state.clock),
      locationId: state.currentLocationId,
      publicCheckResults: [],
    });

    const userPrompt = note?.trim() ? `${input}\n\n（重 roll 补充要求：${note.trim()}）` : input;

    return await this.executeKpPipeline({
      parentNodeId: baseSnapshot.node.id,
      state,
      messages,
      hiddenKpLogs,
      pack,
      llmConfig,
      userPrompt,
      branchLabel: `${branchLabelPrefix ?? ''}第 ${nextTurn} 回合`,
      branchKind: 'auto_turn',
      turnTrigger: { kind: 'action', input },
      diagKind,
      emit,
    });
  }

  async handleTravel(params: {
    sessionId: string;
    req: TravelActionRequest;
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    const { snapshot, pack } = this.requireSession(params.sessionId);
    const llmConfig = this.requireLlmConfig();

    return await this.runTravelFromSnapshot({
      baseSnapshot: snapshot,
      pack,
      llmConfig,
      req: params.req,
      diagKind: 'kp_turn',
      emit: params.emit,
    });
  }

  private async runTravelFromSnapshot(params: {
    baseSnapshot: StoredBranchSnapshot;
    pack: LoadedModulePack;
    llmConfig: LlmConfig;
    req: TravelActionRequest;
    note?: string;
    branchLabelPrefix?: string;
    diagKind: 'kp_turn' | 'reroll';
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    const { baseSnapshot, pack, llmConfig, req, note, branchLabelPrefix, diagKind, emit } = params;
    let state = structuredClone(baseSnapshot.gameState);
    const messages = structuredClone(baseSnapshot.messages);
    const hiddenKpLogs = structuredClone(baseSnapshot.hiddenKpLogs);

    if (state.pendingPublicCheck) {
      throw new HttpError(409, '请先结算当前待定的检定后再移动地点。');
    }

    const targetLoc = pack.locations.find((l) => l.id === req.targetLocationId);
    if (!targetLoc) {
      throw new HttpError(404, `未知地点: ${req.targetLocationId}`);
    }

    if (!isLocationUnlocked(targetLoc, state)) {
      throw new HttpError(403, '该地点尚未发现，无法直接前往。');
    }

    const nextTurn = state.turnIndex + 1;
    state.turnIndex = nextTurn;
    const travelMinutes =
      state.currentLocationId === targetLoc.id ? 5 : targetLoc.defaultTravelMinutes;

    const patchResult = applyNormalizedPatchToState(
      state,
      {
        advanceMinutes: travelMinutes,
        moveToLocationId: targetLoc.id,
        moveToSubAreaId: req.targetSubAreaId,
      },
      pack
    );
    state = patchResult.nextState;

    const displayName = resolveLocationDisplayName(targetLoc, state);
    const actionText = req.targetSubAreaId
      ? `前往【${displayName}】并进入内部区域（耗时约 ${travelMinutes} 分钟）。`
      : `动身前往【${displayName}】（行程耗时约 ${travelMinutes} 分钟）。`;

    const now = new Date().toISOString();
    emit?.({ type: 'turn_started', turnIndex: nextTurn });
    emit?.({ type: 'kp_status', message: `正在前往 ${displayName}...` });

    messages.push({
      id: `msg_${randomUUID().slice(0, 8)}`,
      turnIndex: nextTurn,
      role: 'player',
      speakerName: state.investigator.name,
      content: actionText,
      timestamp: now,
      clockLabel: formatClockLabel(state.clock),
      locationId: state.currentLocationId,
      publicCheckResults: [],
    });

    const noteSuffix = note?.trim() ? `（重 roll 补充要求：${note.trim()}）` : '';

    return await this.executeKpPipeline({
      parentNodeId: baseSnapshot.node.id,
      state,
      messages,
      hiddenKpLogs,
      pack,
      llmConfig,
      userPrompt: `【地点移动】调查员已抵达 ${displayName}（当前时间 ${formatClockLabel(state.clock)}），请描写眼前所见与可采取的调查方向。${noteSuffix}`,
      initialExtraDirectives: patchResult.kpDirectives,
      branchLabel: `${branchLabelPrefix ?? ''}前往 ${displayName}`,
      branchKind: 'auto_turn',
      turnTrigger: { kind: 'travel', req },
      diagKind,
      emit,
    });
  }

  async resolvePublicCheck(params: {
    sessionId: string;
    req: ResolvePublicCheckRequest;
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    const { snapshot, pack } = this.requireSession(params.sessionId);
    const llmConfig = this.requireLlmConfig();

    if (this.resolvingChecks.has(params.sessionId)) throw new HttpError(409, '该检定正在结算中。');
    this.resolvingChecks.add(params.sessionId);
    try {
      return await this.runResolveCheckFromSnapshot({
        baseSnapshot: snapshot, pack, llmConfig, req: params.req, diagKind: 'kp_turn', emit: params.emit,
      });
    } finally {
      this.resolvingChecks.delete(params.sessionId);
    }
  }

  private async runResolveCheckFromSnapshot(params: {
    baseSnapshot: StoredBranchSnapshot;
    pack: LoadedModulePack;
    llmConfig: LlmConfig;
    req: ResolvePublicCheckRequest;
    note?: string;
    branchLabelPrefix?: string;
    diagKind: 'kp_turn' | 'reroll';
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    const { baseSnapshot, pack, llmConfig, req, note, branchLabelPrefix, diagKind, emit } = params;
    const state = structuredClone(baseSnapshot.gameState);
    const pending = state.pendingPublicCheck;
    if (!pending || pending.checkId !== req.checkId) {
      throw new HttpError(404, '未找到对应的待结算公开检定。');
    }

    const prior = state.pendingRoll;
    const luck = state.investigator.derived.luck;
    if (req.action !== 'confirm') {
      if (req.action === 'roll') {
        if (prior) throw new HttpError(409, '已投掷，请确认现有结果。');
        const { result, kpDirectives } = executeEngineCheck(pending, pack, state);
        state.pendingRoll = { result, directives: kpDirectives };
        if (!result.success && result.request.canSpendLuck) {
          // Opposed checks may need a higher success tier than the base threshold.
          const minimum = Math.max(1, result.rolledValue - result.effectiveThreshold);
          for (let cost = minimum; cost < result.rolledValue; cost++) {
            const attempt = applyLuckToCheck(result, result.rolledValue, cost);
            if (attempt.ok && attempt.result.success) {
              state.pendingRoll.luckCost = cost;
              break;
            }
          }
        }
      } else {
        if (!prior || prior.result.success || prior.result.isPushed || prior.result.luckSpent) {
          throw new HttpError(409, '只有初次投掷失败后可以选择燃运或孤注一掷。');
        }
        const originalValue = prior.result.rolledValue;
        if (req.action === 'push') {
          const pushJustification = req.pushJustification?.trim();
          const { extraBonusDice, extraPenaltyDice } = evaluateCheckModifiers(pack, state, pending);
          const pushed = performPushRoll(prior.result, { pushJustification, extraBonusDice, extraPenaltyDice });
          if (!pushed.ok) throw new HttpError(400, pushed.error);
          state.pendingRoll = {
            result: pushed.result, directives: prior.directives, originalValue, pushJustification,
          };
        } else {
          if (!prior.luckCost || (req.luckAmount !== undefined && req.luckAmount !== prior.luckCost)) {
            throw new HttpError(400, '无法按该点数燃运，请核对所需幸运值。');
          }
          const spent = applyLuckToCheck(prior.result, luck, prior.luckCost);
          if (!spent.ok) throw new HttpError(400, spent.error);
          state.pendingRoll = { result: spent.result, directives: prior.directives, originalValue };
        }
      }

      // Persist before acknowledging the roll. No KP call, turn or resource changes yet.
      this.db.updateCurrentBranchInPlace({ ...baseSnapshot, gameState: state });
      const view = this.getPublicSession(state.sessionId);
      emit?.({ type: 'public_check_resolved', result: state.pendingRoll.result });
      emit?.({ type: 'state_synced', state: view.session });
      emit?.({ type: 'turn_finished', turnIndex: state.turnIndex });
      return view;
    }

    if (!prior) throw new HttpError(409, '请先投掷骰子。');
    const messages = structuredClone(baseSnapshot.messages);
    const hiddenKpLogs = structuredClone(baseSnapshot.hiddenKpLogs);
    const checkResult = prior.result;
    const extraDirectives = prior.directives;
    if (checkResult.checkId !== pending.checkId || checkResult.request.visibility !== 'public') {
      throw new HttpError(409, '检定与保存的骰点不匹配。');
    }
    if (checkResult.luckSpent > luck) throw new HttpError(409, '剩余幸运不足。');
    state.investigator.derived.luck -= checkResult.luckSpent;
    delete state.pendingRoll;

    if (checkResult.sanLost !== undefined && checkResult.sanLost > 0) {
      state.investigator.derived.san = Math.max(
        0,
        state.investigator.derived.san - checkResult.sanLost
      );
      state.investigator.condition.dailySanLoss += checkResult.sanLost;
      if (checkResult.triggeredInsanity === 'temporary') {
        state.investigator.condition.insanityState = 'bout_of_madness';
      } else if (checkResult.triggeredInsanity === 'indefinite') {
        state.investigator.condition.insanityState = 'indefinite';
      }
    }
    if (
      checkResult.success &&
      pending.skillId &&
      pending.kind === 'skill' &&
      !state.investigator.checkedSkills.includes(pending.skillId)
    ) {
      state.investigator.checkedSkills.push(pending.skillId);
    }

    state.pendingPublicCheck = null;
    emit?.({ type: 'turn_started', turnIndex: state.turnIndex });
    emit?.({ type: 'kp_status', message: '守秘人正在根据检定结果演绎后续...' });

    const pushNote = checkResult.isPushed
      ? '本次为孤注一掷，失败须承担额外后果。方式：' + (prior.pushJustification || checkResult.request.reason)
      : '';
    const noteSuffix = note?.trim() ? `（重 roll 补充要求：${note.trim()}）` : '';

    return await this.executeKpPipeline({
      parentNodeId: baseSnapshot.node.id,
      state,
      messages,
      hiddenKpLogs,
      pack,
      llmConfig,
      userPrompt: `【检定已由引擎结算】请严格依据本次公开检定结果推进剧情。${pushNote}${noteSuffix}`,
      initialPublicCheckResults: [checkResult],
      initialExtraDirectives: extraDirectives,
      branchLabel: `${branchLabelPrefix ?? ''}检定:${pending.skillName}(${checkResult.rolledValue})`,
      branchKind: 'auto_turn',
      turnTrigger: { kind: 'check_resolve', req },
      diagKind,
      emit,
    });
  }

  async handleCompanionChat(params: {
    sessionId: string;
    companionId: string;
    message: string;
    hookId?: string;
    emit?: SseEmitter;
  }): Promise<{
    reply: string;
    session: PublicSessionState;
    tokenStats: SessionTokenStats;
  }> {
    const { snapshot, pack } = this.requireSession(params.sessionId);
    const llmConfig = this.requireLlmConfig();

    return await this.runCompanionChatFromSnapshot({
      baseSnapshot: snapshot,
      pack,
      llmConfig,
      companionId: params.companionId,
      message: params.message,
      hookId: params.hookId,
      emit: params.emit,
    });
  }

  private async runCompanionChatFromSnapshot(params: {
    baseSnapshot: StoredBranchSnapshot;
    pack: LoadedModulePack;
    llmConfig: LlmConfig;
    companionId: string;
    message: string;
    hookId?: string;
    branchLabelPrefix?: string;
    emit?: SseEmitter;
  }): Promise<{
    reply: string;
    session: PublicSessionState;
    tokenStats: SessionTokenStats;
  }> {
    const { baseSnapshot, pack, llmConfig, companionId, message, hookId, branchLabelPrefix, emit } =
      params;
    if (baseSnapshot.gameState.pendingPublicCheck) throw new HttpError(409, '请先完成明骰检定。');
    const companion = pack.companions.find((c) => c.id === companionId);
    if (!companion) {
      throw new HttpError(404, `未找到队友档案: ${companionId}`);
    }

    const state = structuredClone(baseSnapshot.gameState);
    const messages = structuredClone(baseSnapshot.messages);
    const hiddenKpLogs = structuredClone(baseSnapshot.hiddenKpLogs);

    const nextTurn = state.turnIndex + 1;
    state.turnIndex = nextTurn;
    const now = new Date().toISOString();
    const clockLabel = formatClockLabel(state.clock);
    const started = Date.now();
    const baseUrlHost = extractBaseUrlHost(llmConfig.baseUrl);
    const modelName = llmConfig.companionModel?.trim() || llmConfig.kpModel;

    emit?.({ type: 'turn_started', turnIndex: nextTurn });
    emit?.({
      type: 'kp_status',
      message: `正在通过 ${companion.contactChannel} 联络 ${companion.name}...`,
    });

    let replyText = '';
    let isFallback = false;
    let fallbackReason: string | undefined;
    let trustDelta = 0;
    let usage: TokenUsageRecord | undefined;

    try {
      const result = await runIsolatedCompanionChat({
        llmClient: this.llmClient,
        llmConfig,
        pack,
        state,
        companion,
        playerMessage: message,
        hookId,
      });
      replyText = result.replyText;
      trustDelta = result.trustDelta;
      usage = result.usage;

      this.diagnostics.record(state.sessionId, {
        kind: 'companion',
        status: 'ok',
        model: modelName,
        baseUrlHost,
        toolModeUsed: 'none',
        durationMs: Date.now() - started,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
      });
    } catch (err) {
      isFallback = true;
      const classified = classifyLlmError(err);
      fallbackReason = classified.summary;
      replyText = `（线路信号中断，未能接通 ${companion.name}：${classified.summary}。请检查 API 连接后点击下方「重 roll」重试。）`;
      this.diagnostics.record(state.sessionId, {
        kind: 'companion',
        status: 'fallback',
        model: modelName,
        baseUrlHost,
        toolModeUsed: 'none',
        httpStatus: classified.httpStatus,
        durationMs: Date.now() - started,
        errorCategory: classified.category,
        errorSummary: classified.summary,
      });
    }

    if (!state.companions[companion.id]) {
      state.companions[companion.id] = {
        companionId: companion.id,
        trust: companion.initialTrust,
        alive: true,
        triggeredBeatIds: [],
        triggeredHookIds: [],
        revealedSecretIds: [],
        privateLog: [],
        pendingMessages: [],
      };
    }
    const rt = state.companions[companion.id]!;
    if (!isFallback) {
      rt.trust = Math.max(0, Math.min(100, rt.trust + trustDelta));
      for (const m of rt.pendingMessages) m.read = true;
      rt.pendingMessages.push({
        id: `cmsg_${randomUUID().slice(0, 8)}`,
        channel: companion.contactChannel,
        content: `[我]: ${message}`,
        sentAtLabel: clockLabel,
        read: true,
      });
      rt.pendingMessages.push({
        id: `cmsg_${randomUUID().slice(0, 8)}`,
        channel: companion.contactChannel,
        content: replyText,
        sentAtLabel: clockLabel,
        read: true,
      });
      rt.privateLog.push(
        `[${clockLabel}] 与 ${state.investigator.name} 沟通：对方提到“${message.slice(0, 80)}”`
      );

      if (hookId) {
        const hook = companion.cooperativeHooks.find((h) => h.id === hookId);
        if (hook?.completionFlag) {
          state.flags[hook.completionFlag] = true;
        }
      }
    }

    messages.push({
      id: `msg_${randomUUID().slice(0, 8)}`,
      turnIndex: nextTurn,
      role: 'player',
      speakerName: state.investigator.name,
      content: `（通过 ${companion.contactChannel} 联络 ${companion.name}）${message}`,
      timestamp: now,
      clockLabel,
      locationId: state.currentLocationId,
      publicCheckResults: [],
    });
    messages.push({
      id: `msg_${randomUUID().slice(0, 8)}`,
      turnIndex: nextTurn,
      role: 'companion',
      speakerName: companion.name,
      speakerId: companion.id,
      content: replyText,
      timestamp: now,
      clockLabel,
      locationId: state.currentLocationId,
      publicCheckResults: [],
      isFallback: isFallback || undefined,
      fallbackReason,
    });

    const nodeId = `br_${randomUUID().slice(0, 10)}`;
    state.currentBranchNodeId = nodeId;
    const node: SaveBranchNode = {
      id: nodeId,
      sessionId: state.sessionId,
      parentNodeId: baseSnapshot.node.id,
      label: `${branchLabelPrefix ?? ''}联络 ${companion.name}`,
      kind: 'auto_turn',
      turnIndex: nextTurn,
      clockLabel,
      locationName: this.resolveCurrentLocationDisplayName(state, pack),
      createdAt: now,
    };

    const newSnap: StoredBranchSnapshot = {
      node,
      gameState: state,
      messages,
      hiddenKpLogs,
      turnTrigger: { kind: 'companion_chat', companionId, message, hookId },
    };

    this.db.appendBranchNode(newSnap, usage);

    const branches = this.db.listBranches(state.sessionId);
    const publicSession = projectPublicSessionState({
      state,
      messages,
      branches,
      pack,
      canReroll: !state.pendingPublicCheck,
      stateSyncStatus: this.getStateSyncStatus(state.sessionId, state.turnIndex),
    });
    const tokenStats = this.db.getTokenStats(state.sessionId);

    emit?.({
      type: 'narrative_delta',
      speakerName: companion.name,
      speakerRole: 'companion',
      delta: replyText,
    });
    emit?.({ type: 'state_synced', state: publicSession });
    emit?.({ type: 'turn_finished', turnIndex: nextTurn });

    return { reply: replyText, session: publicSession, tokenStats };
  }

  /**
   * Cleanly regenerate the latest turn from its parent snapshot (or initial base state for opening).
   * Consecutive rerolls always anchor to the same clean parentNodeId, guaranteeing zero state drift.
   */
  async rerollLastTurn(params: {
    sessionId: string;
    req: RerollTurnRequest;
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    const { snapshot, pack } = this.requireSession(params.sessionId);
    const llmConfig = this.requireLlmConfig();

    if (snapshot.gameState.pendingPublicCheck) throw new HttpError(409, '请先完成明骰检定。');
    const parentSnap = snapshot.node.parentNodeId
      ? this.db.getBranchSnapshot(params.sessionId, snapshot.node.parentNodeId)
      : null;

    const trigger = this.inferLegacyTrigger(snapshot, parentSnap);
    if (!trigger) {
      throw new HttpError(400, '当前节点不支持一键重 roll，请尝试在分支存档树中回档。');
    }

    if (trigger.kind === 'opening') {
      const baseState = trigger.baseState
        ? structuredClone(trigger.baseState)
        : structuredClone(snapshot.gameState);
      baseState.turnIndex = 0;
      baseState.pendingPublicCheck = null;

      const openingEvents = resolveActiveEvents(pack, baseState).filter(
        (ev) => ev.kind === 'opening' || ev.priority >= 90
      );

      params.emit?.({ type: 'turn_started', turnIndex: 0 });
      params.emit?.({ type: 'kp_status', message: '守秘人正在重新构思开场...' });

      const openingResult = await this.generateOpeningContent({
        sessionId: params.sessionId,
        state: baseState,
        pack,
        openingReadAloud: openingEvents[0]?.readAloudText,
        llmCfg: llmConfig,
        note: params.req.note,
        diagKind: 'reroll',
      });

      const now = new Date().toISOString();
      const newNodeId = `br_${randomUUID().slice(0, 10)}`;
      const nextState = openingResult.state;
      nextState.currentBranchNodeId = newNodeId;

      const messages: NarrativeMessage[] = [
        {
          id: `msg_${randomUUID().slice(0, 8)}`,
          turnIndex: 0,
          role: 'kp',
          speakerName: '守秘人 (KP)',
          content: openingResult.narrative,
          timestamp: now,
          clockLabel: formatClockLabel(nextState.clock),
          locationId: nextState.currentLocationId,
          publicCheckResults: [],
          isFallback: openingResult.isFallback || undefined,
          fallbackReason: openingResult.fallbackReason,
        },
      ];
      const hiddenKpLogs: HiddenKpLogEntry[] = openingResult.hiddenLog
        ? [openingResult.hiddenLog]
        : [];

      const newNode: SaveBranchNode = {
        id: newNodeId,
        sessionId: params.sessionId,
        parentNodeId: null,
        label: '开局导入（重 roll）',
        kind: 'act_milestone',
        turnIndex: 0,
        clockLabel: formatClockLabel(nextState.clock),
        locationName: this.resolveCurrentLocationDisplayName(nextState, pack),
        createdAt: now,
      };

      this.db.appendBranchNode(
        {
          node: newNode,
          gameState: nextState,
          messages,
          hiddenKpLogs,
          turnTrigger: { kind: 'opening', baseState: structuredClone(baseState) },
        },
        openingResult.tokenDelta
      );

      const branches = this.db.listBranches(params.sessionId);
      const publicSession = projectPublicSessionState({
        state: nextState,
        messages,
        branches,
        pack,
        canReroll: !nextState.pendingPublicCheck,
        stateSyncStatus: this.getStateSyncStatus(params.sessionId, 0),
      });
      const tokenStats = this.db.getTokenStats(params.sessionId);

      params.emit?.({
        type: 'narrative_delta',
        speakerName: '守秘人 (KP)',
        speakerRole: 'kp',
        delta: openingResult.narrative,
      });
      params.emit?.({
        type: 'state_synced',
        state: publicSession,
      });
      params.emit?.({ type: 'turn_finished', turnIndex: 0 });

      return {
        session: publicSession,
        tokenStats,
      };
    }

    if (!parentSnap) {
      throw new HttpError(400, '缺少可用于干净重放的父存档节点。');
    }

    switch (trigger.kind) {
      case 'action':
        return await this.runActionFromSnapshot({
          baseSnapshot: parentSnap,
          pack,
          llmConfig,
          input: trigger.input,
          note: params.req.note,
          branchLabelPrefix: '[重roll] ',
          diagKind: 'reroll',
          emit: params.emit,
        });
      case 'travel':
        return await this.runTravelFromSnapshot({
          baseSnapshot: parentSnap,
          pack,
          llmConfig,
          req: trigger.req,
          note: params.req.note,
          branchLabelPrefix: '[重roll] ',
          diagKind: 'reroll',
          emit: params.emit,
        });
      case 'check_resolve': {
        // Legacy saves stored only the final roll on the KP message.
        if (!parentSnap.gameState.pendingRoll) {
          const result = snapshot.messages.at(-1)?.publicCheckResults.find(
            (r) => r.checkId === trigger.req.checkId && r.request.visibility === 'public'
          );
          if (!result) throw new HttpError(409, '存档缺少原始骰点，无法重写本次回复。');
          parentSnap.gameState.pendingRoll = { result, directives: [], pushJustification: trigger.req.pushJustification };
        }
        return await this.runResolveCheckFromSnapshot({
          baseSnapshot: parentSnap,
          pack,
          llmConfig,
          req: { checkId: trigger.req.checkId, action: 'confirm' },
          note: params.req.note,
          branchLabelPrefix: '[重roll] ',
          diagKind: 'reroll',
          emit: params.emit,
        });
      }
      case 'companion_chat': {
        const res = await this.runCompanionChatFromSnapshot({
          baseSnapshot: parentSnap,
          pack,
          llmConfig,
          companionId: trigger.companionId,
          message: trigger.message,
          hookId: trigger.hookId,
          branchLabelPrefix: '[重roll] ',
          emit: params.emit,
        });
        return {
          session: res.session,
          tokenStats: res.tokenStats,
        };
      }
    }
  }

  markCompanionMessagesRead(sessionId: string, companionId: string): PublicSessionState {
    const { snapshot, pack } = this.requireSession(sessionId);
    const state = structuredClone(snapshot.gameState);
    const rt = state.companions[companionId];
    if (rt) {
      for (const m of rt.pendingMessages) m.read = true;
      this.db.updateCurrentBranchInPlace({
        ...snapshot,
        gameState: state,
      });
    }
    const branches = this.db.listBranches(sessionId);
    return projectPublicSessionState({
      state,
      messages: snapshot.messages,
      branches,
      pack,
      canReroll: this.computeCanReroll(snapshot),
      stateSyncStatus: this.getStateSyncStatus(sessionId, state.turnIndex),
    });
  }

  updateSessionOptions(
    sessionId: string,
    options: { cinemaCombatEnabled?: boolean }
  ): PublicSessionState {
    const { snapshot, pack } = this.requireSession(sessionId);
    const state = structuredClone(snapshot.gameState);
    if (options.cinemaCombatEnabled !== undefined) {
      state.cinemaCombatEnabled = options.cinemaCombatEnabled;
    }
    this.db.updateCurrentBranchInPlace({
      ...snapshot,
      gameState: state,
    });
    const branches = this.db.listBranches(sessionId);
    return projectPublicSessionState({
      state,
      messages: snapshot.messages,
      branches,
      pack,
      canReroll: this.computeCanReroll(snapshot),
      stateSyncStatus: this.getStateSyncStatus(sessionId, state.turnIndex),
    });
  }

  createCheckpoint(
    sessionId: string,
    req: CreateCheckpointRequest
  ): { branch: SaveBranchNode; session: PublicSessionState } {
    const { snapshot, pack } = this.requireSession(sessionId);
    const state = structuredClone(snapshot.gameState);
    const now = new Date().toISOString();
    const nodeId = `br_${randomUUID().slice(0, 10)}`;
    state.currentBranchNodeId = nodeId;

    const branch: SaveBranchNode = {
      id: nodeId,
      sessionId,
      parentNodeId: snapshot.node.id,
      label: req.label,
      kind: 'manual',
      turnIndex: state.turnIndex,
      clockLabel: formatClockLabel(state.clock),
      locationName: this.resolveCurrentLocationDisplayName(state, pack),
      createdAt: now,
    };

    const nextSnap: StoredBranchSnapshot = {
      node: branch,
      gameState: state,
      messages: snapshot.messages,
      hiddenKpLogs: snapshot.hiddenKpLogs,
    };

    this.db.appendBranchNode(nextSnap);

    const branches = this.db.listBranches(sessionId);
    return {
      branch,
      session: projectPublicSessionState({
        state,
        messages: snapshot.messages,
        branches,
        pack,
        canReroll: this.computeCanReroll(nextSnap),
        stateSyncStatus: this.getStateSyncStatus(sessionId, state.turnIndex),
      }),
    };
  }

  rewindBranch(sessionId: string, req: RewindBranchRequest): PublicSessionState {
    if (this.resolvingChecks.has(sessionId)) throw new HttpError(409, '请等待检定结算完成。');
    const target = this.db.getBranchSnapshot(sessionId, req.targetBranchNodeId);
    if (!target) {
      throw new HttpError(404, `未找到目标时间线节点: ${req.targetBranchNodeId}`);
    }
    const pack = this.requireModule(target.gameState.moduleId);

    if (req.forkNewBranch) {
      const state = structuredClone(target.gameState);
      const nodeId = `br_${randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      state.currentBranchNodeId = nodeId;

      const forkNode: SaveBranchNode = {
        id: nodeId,
        sessionId,
        parentNodeId: target.node.id,
        label: req.forkLabel?.trim() || `分支自 ${target.node.label}`,
        kind: 'branch_fork',
        turnIndex: state.turnIndex,
        clockLabel: target.node.clockLabel,
        locationName: target.node.locationName,
        createdAt: now,
      };

      const forkSnap: StoredBranchSnapshot = {
        node: forkNode,
        gameState: state,
        messages: target.messages,
        hiddenKpLogs: target.hiddenKpLogs,
        turnTrigger: target.turnTrigger,
      };

      this.db.appendBranchNode(forkSnap);

      const branches = this.db.listBranches(sessionId);
      return projectPublicSessionState({
        state,
        messages: target.messages,
        branches,
        pack,
        canReroll: this.computeCanReroll(forkSnap),
        stateSyncStatus: this.getStateSyncStatus(sessionId, state.turnIndex),
      });
    }

    const switched = this.db.switchCurrentBranchNode(sessionId, target.node.id)!;
    const branches = this.db.listBranches(sessionId);
    return projectPublicSessionState({
      state: switched.gameState,
      messages: switched.messages,
      branches,
      pack,
      canReroll: this.computeCanReroll(switched),
      stateSyncStatus: this.getStateSyncStatus(sessionId, switched.gameState.turnIndex),
    });
  }

  // --------------------------------------------------------------------------
  // Internal Two-Phase KP Pipeline (with Tool-Call-Only Continuation & Telemetry)
  // --------------------------------------------------------------------------

  private async executeKpPipeline(params: {
    parentNodeId: string;
    state: GameState;
    messages: NarrativeMessage[];
    hiddenKpLogs: HiddenKpLogEntry[];
    pack: LoadedModulePack;
    llmConfig: LlmConfig;
    userPrompt: string;
    initialPublicCheckResults?: CheckResult[];
    initialExtraDirectives?: string[];
    branchLabel: string;
    branchKind: SaveBranchNode['kind'];
    turnTrigger: BranchTurnTrigger;
    diagKind: 'kp_turn' | 'reroll';
    emit?: SseEmitter;
  }): Promise<TurnExecutionResult> {
    const {
      parentNodeId,
      pack,
      llmConfig,
      userPrompt,
      initialPublicCheckResults = [],
      initialExtraDirectives = [],
      branchLabel,
      branchKind,
      turnTrigger,
      diagKind,
      emit,
    } = params;

    const started = Date.now();
    const baseUrlHost = extractBaseUrlHost(llmConfig.baseUrl);
    const preLlmState = structuredClone(params.state);
    let state = params.state;
    const messages = params.messages;
    const hiddenKpLogs = params.hiddenKpLogs;
    const useTags = llmConfig.toolMode === 'structured_tags';

    let totalUsage: TokenUsageRecord = { promptTokens: 0, completionTokens: 0, cachedTokens: 0 };
    const addUsage = (u: TokenUsageRecord) => {
      totalUsage = {
        promptTokens: totalUsage.promptTokens + u.promptTokens,
        completionTokens: totalUsage.completionTokens + u.completionTokens,
        cachedTokens: totalUsage.cachedTokens + u.cachedTokens,
      };
    };

    const extraDirectives = [...initialExtraDirectives];
    const patchChangeItems: string[] = [];
    const deliveredCompanionNotices: Array<{
      companionId: string;
      companionName: string;
      channel: string;
      content: string;
    }> = [];

    let isFallback = false;
    let fallbackReason: string | undefined;
    let narrativeOutput = '';
    let combinedThought = '';
    // A check resolution adds no player message. Retain its preceding KP setup.
    const history = turnTrigger.kind === 'check_resolve' ? messages : messages.slice(0, -1);
    let combinedPatch: KpStatePatch | undefined;
    let secretCheckResults: CheckResult[] = [];
    let firewallAlerts: string[] = [];
    let lastModelUsed = llmConfig.kpModel;
    let lastToolModeUsed: 'native_tools' | 'structured_tags' | 'none' = useTags
      ? 'structured_tags'
      : 'native_tools';
    let lastMessageCount = 0;

    try {
      // Pass 1: Call KP LLM
      const pass1Messages = buildKpChatMessages({
        pack,
        state,
        messages: history,
        userInput: userPrompt,
        recentCheckResults: initialPublicCheckResults,
        extraDirectives,
        useStructuredTagsInstruction: useTags,
      });
      lastMessageCount = pass1Messages.length;

      const res1 = await this.llmClient.complete(llmConfig, {
        purpose: 'kp',
        messages: pass1Messages,
        tools: useTags ? undefined : KP_NATIVE_TOOLS,
      });
      addUsage(res1.usage);
      lastModelUsed = res1.model;
      lastToolModeUsed = res1.usedMode;

      let envelope = parseKpOutput(res1.content, res1.toolCalls);
      combinedThought = envelope.kpThought;
      combinedPatch = envelope.statePatch;

      // Pass 2A: Secret checks requested -> resolve server-side & continue
      if (envelope.requestSecretChecks && envelope.requestSecretChecks.length > 0) {
        emit?.({ type: 'kp_status', message: '帷幕之后传来细微的骰声...' });
        for (const secretReqInput of envelope.requestSecretChecks) {
          const req: CheckRequest = {
            ...secretReqInput,
            checkId: `sck_${randomUUID().slice(0, 8)}`,
            visibility: 'secret',
          };
          const exec = executeEngineCheck(req, pack, state);
          secretCheckResults.push(exec.result);
          extraDirectives.push(...exec.kpDirectives);
        }

        const pass2Messages = buildKpChatMessages({
          pack,
          state,
          messages: history,
          userInput: userPrompt,
          recentCheckResults: [...initialPublicCheckResults, ...secretCheckResults],
          extraDirectives: combinedPatch ? [...extraDirectives, narrativeReminder(state, pack, combinedPatch)] : extraDirectives,
          useStructuredTagsInstruction: true,
        });
        lastMessageCount = pass2Messages.length;

        const res2 = await this.llmClient.complete(llmConfig, {
          purpose: 'kp',
          messages: pass2Messages,
          tools: undefined,
        });
        addUsage(res2.usage);
        lastModelUsed = res2.model;

        const env2 = parseKpOutput(res2.content, res2.toolCalls);
        combinedThought = [combinedThought, env2.kpThought].filter(Boolean).join('\n---\n');
        if (env2.statePatch) combinedPatch = mergePatches(combinedPatch, env2.statePatch);
        envelope = { ...env2, requestPublicCheck: env2.requestPublicCheck ?? envelope.requestPublicCheck };
      }

      // Generate missing prose against the original inventory, without committing drafts.
      if (envelope.narrativeMissing && (!envelope.requestPublicCheck || combinedPatch)) {
        emit?.({ type: 'kp_status', message: '守秘人正在组织叙事回复...' });
        const continuationPrompt = userPrompt + '\n' + narrativeReminder(state, pack, combinedPatch, envelope.requestPublicCheck);
        const contMessages = buildKpChatMessages({
          pack,
          state,
          messages: history,
          userInput: continuationPrompt,
          narrativeOnly: true,
          recentCheckResults: [...initialPublicCheckResults, ...secretCheckResults],
          extraDirectives,
          useStructuredTagsInstruction: true,
        });
        lastMessageCount = contMessages.length;

        const resCont = await this.llmClient.complete(llmConfig, {
          purpose: 'kp',
          messages: contMessages,
          tools: undefined,
        });
        addUsage(resCont.usage);
        lastModelUsed = resCont.model;

        const envCont = parseKpOutput(resCont.content, []);
        combinedThought = [combinedThought, envCont.kpThought].filter(Boolean).join('\n---\n');
        combinedPatch ??= envCont.statePatch;
        envelope = { ...envCont, requestPublicCheck: envelope.requestPublicCheck ?? envCont.requestPublicCheck };
      }

      // If still empty after continuation, mark explicitly as fallback with clear diagnostic reason
      if (envelope.narrativeMissing && (!envelope.requestPublicCheck || combinedPatch)) {
        combinedPatch = undefined;
        state = preLlmState;
        isFallback = true;
        fallbackReason = 'parse_empty: 模型未返回有效叙事正文（空响应或仅返回控制标签）';
        narrativeOutput = `（守秘人本次未能产出有效叙事正文，当前状态已保持不变。原因：${fallbackReason}。请点击下方「重 roll」重试或前往「技术诊断」查看详情。）`;
        this.diagnostics.record(state.sessionId, {
          kind: diagKind,
          status: 'fallback',
          model: lastModelUsed,
          baseUrlHost,
          toolModeUsed: lastToolModeUsed,
          durationMs: Date.now() - started,
          promptTokens: totalUsage.promptTokens,
          completionTokens: totalUsage.completionTokens,
          messageCount: lastMessageCount,
          errorCategory: 'parse_empty',
          errorSummary: fallbackReason,
          rawPreviewRedacted: redactPreviewForDiagnostics(res1.content, state, pack),
          statePatchSummary: patchChangeItems.join('、') || undefined,
        });
      } else {
        if (combinedPatch) {
          const applied = applyNormalizedPatchToState(state, combinedPatch, pack);
          state = applied.nextState;
          patchChangeItems.push(...applied.changeSummaryItems);
          for (const m of applied.newlyDeliveredCompanionMessages) {
            const comp = pack.companions.find((c) => c.id === m.companionId);
            deliveredCompanionNotices.push({ ...m, companionName: comp?.name ?? m.companionId });
          }
        }

        // Mark newly triggered scene events & apply their deterministic effects
        const triggeredEvents = resolveActiveEvents(pack, state);
        for (const ev of triggeredEvents) {
          if (ev.onceOnly && !state.triggeredEventIds.includes(ev.id)) {
            state.triggeredEventIds.push(ev.id);
            if (ev.onTriggerEffects) {
              state = applyStateEffect(state, ev.onTriggerEffects, pack);
            }
          }
        }

        // Ensure any newly eligible companion offline hooks are also delivered
        const compResult = advanceCompanionsOffline(state, pack);
        state = compResult.nextState;
        deliveredCompanionNotices.push(...compResult.deliveredMessages);

        for (const dm of deliveredCompanionNotices) {
          emit?.({
            type: 'companion_message',
            companionId: dm.companionId,
            companionName: dm.companionName,
            channel: dm.channel,
            content: dm.content,
          });
        }

        // Pending public check registration
        if (envelope.requestPublicCheck) {
          const publicCheck: CheckRequest = {
            ...envelope.requestPublicCheck,
            checkId: `pck_${randomUUID().slice(0, 8)}`,
            visibility: 'public',
          };
          state.pendingPublicCheck = publicCheck;
          emit?.({ type: 'public_check_requested', check: publicCheck });
        }

        const sanitized = sanitizePlayerNarrative(envelope.playerNarrative, state, pack);
        narrativeOutput = sanitized.sanitizedNarrative;
        firewallAlerts = sanitized.alerts;

        this.diagnostics.record(state.sessionId, {
          kind: diagKind,
          status: 'ok',
          model: lastModelUsed,
          baseUrlHost,
          toolModeUsed: lastToolModeUsed,
          durationMs: Date.now() - started,
          promptTokens: totalUsage.promptTokens,
          completionTokens: totalUsage.completionTokens,
          messageCount: lastMessageCount,
          statePatchSummary: patchChangeItems.join('、') || undefined,
        });
      }
    } catch (err) {
      state = preLlmState;
      isFallback = true;
      combinedPatch = undefined;
      secretCheckResults = [];
      const classified = classifyLlmError(err);
      fallbackReason = classified.summary;
      narrativeOutput = `（与守秘人的连接暂时中断，本回合尚未推进状态。原因：${classified.summary}。请检查 API 设置后点击下方「重 roll」重新生成回复。）`;

      this.diagnostics.record(state.sessionId, {
        kind: diagKind,
        status: 'fallback',
        model: lastModelUsed,
        baseUrlHost,
        toolModeUsed: lastToolModeUsed,
        httpStatus: classified.httpStatus,
        durationMs: Date.now() - started,
        promptTokens: totalUsage.promptTokens || undefined,
        completionTokens: totalUsage.completionTokens || undefined,
        messageCount: lastMessageCount || undefined,
        errorCategory: classified.category,
        errorSummary: classified.summary,
      });
    }

    const now = new Date().toISOString();
    const clockLabel = formatClockLabel(state.clock);

    const kpMessage: NarrativeMessage = {
      id: `msg_${randomUUID().slice(0, 8)}`,
      turnIndex: state.turnIndex,
      role: 'kp',
      speakerName: '守秘人 (KP)',
      content: narrativeOutput,
      timestamp: now,
      clockLabel,
      locationId: state.currentLocationId,
      publicCheckResults: initialPublicCheckResults.filter(
        (r) => r.request.visibility === 'public'
      ),
      isFallback: isFallback || undefined,
      fallbackReason,
    };
    messages.push(kpMessage);

    hiddenKpLogs.push({
      id: `kplog_${randomUUID().slice(0, 8)}`,
      turnIndex: state.turnIndex,
      timestamp: now,
      kpThought: combinedThought,
      appliedStatePatch: combinedPatch,
      secretCheckResults,
      firewallAlerts,
      tokenUsage: totalUsage,
    });

    // Every 12 turns: automatic milestone memory compression via secondary/summarizer model
    if (!isFallback && state.turnIndex > 0 && state.turnIndex % 12 === 0 && messages.length >= 12) {
      try {
        const sumRes = await this.llmClient.complete(llmConfig, {
          purpose: 'summarizer',
          temperature: 0.2,
          maxTokens: 600,
          messages: buildMemorySummaryPrompt(messages.slice(-14), state),
        });
        addUsage(sumRes.usage);
        if (sumRes.content.trim()) {
          state.episodicMemories.push({
            id: `mem_${randomUUID().slice(0, 8)}`,
            actId: state.clock.actId,
            day: state.clock.day,
            clockRangeLabel: clockLabel,
            locationIds: [state.currentLocationId],
            summary: sumRes.content.trim(),
            keyWitnessFacts: [],
            createdAtTurn: state.turnIndex,
          });
        }
      } catch {
        // Best-effort summarization
      }
    }

    // Persist new branch node in SQLite
    const nodeId = `br_${randomUUID().slice(0, 10)}`;
    state.currentBranchNodeId = nodeId;
    const newNode: SaveBranchNode = {
      id: nodeId,
      sessionId: state.sessionId,
      parentNodeId,
      label: isFallback ? `[连接异常] ${branchLabel}` : branchLabel,
      kind: branchKind,
      turnIndex: state.turnIndex,
      clockLabel,
      locationName: this.resolveCurrentLocationDisplayName(state, pack),
      createdAt: now,
    };

    const nextSnap: StoredBranchSnapshot = {
      node: newNode,
      gameState: state,
      messages,
      hiddenKpLogs,
      turnTrigger,
    };

    this.db.appendBranchNode(nextSnap, totalUsage);

    // Schedule silent background State-Sync Housekeeper if interval reached
    if (!isFallback && !state.pendingPublicCheck && diagKind === 'kp_turn') {
      this.maybeScheduleBackgroundStateSync(state.sessionId, state.turnIndex);
    }

    const branches = this.db.listBranches(state.sessionId);
    const publicSession = projectPublicSessionState({
      state,
      messages,
      branches,
      pack,
      canReroll: this.computeCanReroll(nextSnap),
      stateSyncStatus: this.getStateSyncStatus(state.sessionId, state.turnIndex),
    });
    const tokenStats = this.db.getTokenStats(state.sessionId);

    emit?.({
      type: 'narrative_delta',
      speakerName: '守秘人 (KP)',
      speakerRole: 'kp',
      delta: narrativeOutput,
    });
    emit?.({
      type: 'state_synced',
      state: publicSession,
    });
    emit?.({ type: 'turn_finished', turnIndex: state.turnIndex });

    return {
      session: publicSession,
      tokenStats,
    };
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
