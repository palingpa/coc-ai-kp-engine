import type {
  GameState,
  LoadedModulePack,
  NarrativeMessage,
  PublicClueCard,
  PublicCompanionView,
  PublicSessionState,
  SaveBranchNode,
  StateSyncStatus,
} from '@coc-kp/shared';
import {
  formatClockTime,
  getCurrentAct,
  resolveActiveRedactTerms,
  resolveLocationDisplayName,
  resolvePublicMapState,
  resolveSubAreaDisplayName,
  resolveVisibleTrackers,
} from '../services/engine-bridge.js';

// ============================================================================
// Physical Spoiler Firewall & Player-Safe State Projection
// ============================================================================

export interface FirewallSanitizeResult {
  sanitizedNarrative: string;
  alerts: string[];
}

/**
 * Scrub any accidental leaked XML control tags and enforce active module redactRules
 * (L1-L3 meta terms that are not yet unlocked by the investigator).
 */
export function sanitizePlayerNarrative(
  rawNarrative: string,
  state: GameState,
  pack: LoadedModulePack
): FirewallSanitizeResult {
  const alerts: string[] = [];
  let text = rawNarrative
    .replace(/<kp_thought>[\s\S]*?<\/kp_thought>/gi, '')
    .replace(/<(\w+_actions)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<state_patch>[\s\S]*?<\/state_patch>/gi, '')
    .replace(/<\/?narrative>/gi, '')
    .replace(/<\/?pl1_narrative>/gi, '')
    .trim();

  const lockedTerms = resolveActiveRedactTerms(pack, state);
  for (const term of lockedTerms) {
    if (!term.trim()) continue;
    if (text.includes(term)) {
      alerts.push(`Redacted locked spoiler term: "${term}"`);
      text = text.split(term).join('【■■】');
    }
  }

  return { sanitizedNarrative: text, alerts };
}

function mapTrustBand(trust: number): PublicCompanionView['trustBand'] {
  if (trust >= 75) return 'trusted';
  if (trust >= 50) return 'cooperative';
  if (trust >= 25) return 'guarded';
  return 'stranger';
}

/**
 * Project internal GameState into a strictly spoiler-safe PublicSessionState DTO.
 * Physically guarantees:
 * - No kpThought, no secretCheckResults, no hidden flags/counters
 * - No locked locations, no unrevealed true location names
 * - No kp_only maps
 * - No companion privateSecrets or privateLog
 * - No invisible custom trackers
 */
export function projectPublicSessionState(params: {
  state: GameState;
  messages: NarrativeMessage[];
  branches: SaveBranchNode[];
  pack: LoadedModulePack;
  canReroll?: boolean;
  stateSyncStatus?: StateSyncStatus;
}): PublicSessionState {
  const { state, messages, branches, pack, canReroll, stateSyncStatus } = params;
  const actDef = getCurrentAct(pack, state);
  const currentLoc = pack.locations.find((l) => l.id === state.currentLocationId);
  const currentLocationDisplayName = currentLoc
    ? resolveLocationDisplayName(currentLoc, state)
    : state.currentLocationId;

  let currentSubAreaDisplayName: string | undefined;
  if (currentLoc && state.currentSubAreaId) {
    const sub = currentLoc.subAreas.find((s) => s.id === state.currentSubAreaId);
    if (sub) {
      currentSubAreaDisplayName = resolveSubAreaDisplayName(sub, state);
    }
  }

  // 1. Acquired Clues only
  const clueMap = new Map(pack.clues.map((c) => [c.id, c]));
  const clues: PublicClueCard[] = state.acquiredClueIds
    .map((id) => clueMap.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .map((c) => ({
      id: c.id,
      title: c.title,
      category: c.category,
      summary: c.playerSummary,
      fullText: c.playerFullText,
      relatedClueIds: c.relatedClueIds.filter((rid) => state.acquiredClueIds.includes(rid)),
    }));

  // 2. Public Map Projection via @coc-kp/engine-core (NEVER exposes kp_only maps)
  const maps = resolvePublicMapState(
    pack,
    state,
    (moduleId, mapId) =>
      `/api/modules/${encodeURIComponent(moduleId)}/maps/${encodeURIComponent(mapId)}`
  );

  // 3. Companions (ONLY public persona, trust band, and delivered messages)
  const companions: PublicCompanionView[] = pack.companions.map((comp) => {
    const rt = state.companions[comp.id];
    const delivered = rt?.pendingMessages ?? [];
    return {
      id: comp.id,
      name: comp.name,
      roleLabel: comp.roleLabel,
      publicPersona: comp.publicPersona,
      contactChannel: comp.contactChannel,
      trustBand: mapTrustBand(rt?.trust ?? comp.initialTrust),
      unreadMessageCount: delivered.filter((m) => !m.read).length,
      messages: delivered.map((m) => ({
        id: m.id,
        channel: m.channel,
        content: m.content,
        sentAtLabel: m.sentAtLabel,
        read: m.read,
      })),
    };
  });

  // 4. Visible Custom Trackers only via @coc-kp/engine-core
  const visibleTrackers = resolveVisibleTrackers(pack, state);

  // 5. Strip any accidental secret check results from message list
  const safeMessages: NarrativeMessage[] = messages.map((m) => ({
    ...m,
    publicCheckResults: m.publicCheckResults.filter((r) => r.request.visibility === 'public'),
  }));

  return {
    sessionId: state.sessionId,
    moduleId: state.moduleId,
    moduleTitle: pack.manifest.title,
    currentBranchNodeId: state.currentBranchNodeId,
    turnIndex: state.turnIndex,
    actPublicTitle: actDef?.publicTitle ?? state.clock.actId,
    clock: {
      dateLabel: state.clock.dateLabel,
      timeFormatted: formatClockTime(state.clock.minuteOfDay),
      timeSlot: state.clock.timeSlot,
    },
    currentLocationDisplayName,
    currentSubAreaDisplayName,
    investigator: state.investigator,
    clues,
    maps,
    companions,
    visibleTrackers,
    pendingRoll: state.pendingRoll?.result.request.visibility === 'public' &&
      state.pendingRoll.result.checkId === state.pendingPublicCheck?.checkId
      ? {
          result: state.pendingRoll.result,
          originalValue: state.pendingRoll.originalValue,
          luckCost: state.pendingRoll.luckCost,
        }
      : undefined,
    pendingPublicCheck:
      state.pendingPublicCheck?.visibility === 'public' ? state.pendingPublicCheck : null,
    canReroll:
      canReroll ??
      (messages.length > 0 &&
        (!state.pendingPublicCheck || Boolean(messages.at(-1)?.isFallback))),
    stateSyncStatus,
    cinemaCombatEnabled: state.cinemaCombatEnabled,
    phaseBoundaryReached: state.phaseBoundaryReached,
    messages: safeMessages,
    branches,
  };
}
