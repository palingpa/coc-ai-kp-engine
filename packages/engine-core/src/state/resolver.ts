import {
  GameStateSchema,
  type ActDefinition,
  type ClueEntity,
  type GameState,
  type InventoryItem,
  type InvestigatorSheet,
  type LoadedModulePack,
  type MapLocation,
  type ModuleBackgroundSlice,
  type NpcEntity,
  type PublicInteriorMapView,
  type PublicMapMarker,
  type PublicMapOverlay,
  type PublicMapState,
  type PublicTrackerView,
  type RuleHookDef,
  type RuleHookTrigger,
  type SceneEvent,
  type SpoilerTier,
  type SubAreaNode,
} from '@coc-kp/shared';
import { deriveTimeSlot } from './clock.js';
import { evaluateStateCondition } from './conditions.js';

// ============================================================================
// Multi-Dimensional State Resolver (Locations, Topology, NPCs, Events, Spoilers)
// ============================================================================

export const SPOILER_TIER_ORDER: Readonly<Record<SpoilerTier, number>> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
};

export function isSpoilerTierAllowed(tier: SpoilerTier, maxTier: SpoilerTier): boolean {
  return SPOILER_TIER_ORDER[tier] <= SPOILER_TIER_ORDER[maxTier];
}

export function getCurrentAct(pack: LoadedModulePack, state: GameState): ActDefinition | undefined {
  return pack.manifest.acts.find((a) => a.id === state.clock.actId);
}

export function getCurrentMaxKpSpoilerTier(pack: LoadedModulePack, state: GameState): SpoilerTier {
  return getCurrentAct(pack, state)?.maxKpSpoilerTier ?? 'L2';
}

export interface CreateInitialGameStateOptions {
  sessionId: string;
  branchNodeId: string;
  cinemaCombatEnabled?: boolean;
}

/**
 * Instantiates a brand-new `GameState` from a `LoadedModulePack` and a validated `InvestigatorSheet`.
 * Populates initial clock, unlocked locations, starting items, custom trackers, NPC states, and companions.
 */
export function createInitialGameState(
  pack: LoadedModulePack,
  investigator: InvestigatorSheet,
  options: CreateInitialGameStateOptions
): GameState {
  const { initialClock, initialLocationId, initialSubAreaId, playerCreationGuide } = pack.manifest;

  const unlockedLocationIds = new Set<string>([initialLocationId]);
  for (const loc of pack.locations) {
    if (loc.unlockedByDefault) {
      unlockedLocationIds.add(loc.id);
    }
  }

  const revealedSubAreaIds: string[] = [];
  if (initialSubAreaId) {
    revealedSubAreaIds.push(initialSubAreaId);
  }

  // Merge module-defined starting items without duplicating items already in inventory
  const itemById = new Map(pack.items.map((it) => [it.id, it]));
  const existingTemplateIds = new Set(
    investigator.inventory.map((i) => i.templateId ?? i.id)
  );
  const startingItems: InventoryItem[] = [...investigator.inventory];
  for (const startId of playerCreationGuide.startingItemIds) {
    if (existingTemplateIds.has(startId)) continue;
    const def = itemById.get(startId);
    if (!def) continue;
    startingItems.push({
      id: def.id,
      templateId: def.id,
      name: def.name,
      category: def.category,
      quantity: 1,
      description: def.playerDescription,
      damage: def.damage,
      range: def.range,
      ammo: def.ammoMax,
      ammoMax: def.ammoMax,
      tags: [...def.tags],
      equipped: false,
    });
    existingTemplateIds.add(startId);
  }

  const customTrackers: GameState['customTrackers'] = {};
  for (const tracker of pack.rules.customTrackers) {
    customTrackers[tracker.id] = Array.isArray(tracker.initialValue)
      ? [...tracker.initialValue]
      : tracker.initialValue;
  }

  const npcStates: GameState['npcStates'] = {};
  for (const npc of pack.npcs) {
    npcStates[npc.id] = {
      alive: true,
      attitudeDelta: 0,
      metByPlayer: false,
      notes: [],
    };
  }

  const companions: GameState['companions'] = {};
  for (const comp of pack.companions) {
    companions[comp.id] = {
      companionId: comp.id,
      trust: comp.initialTrust,
      alive: true,
      triggeredBeatIds: [],
      triggeredHookIds: [],
      revealedSecretIds: [],
      privateLog: [],
      pendingMessages: [],
    };
  }

  return GameStateSchema.parse({
    sessionId: options.sessionId,
    moduleId: pack.manifest.id,
    moduleVersion: pack.manifest.version,
    currentBranchNodeId: options.branchNodeId,
    turnIndex: 0,
    clock: {
      actId: initialClock.actId,
      day: initialClock.day,
      dateLabel: initialClock.dateLabel,
      minuteOfDay: initialClock.minuteOfDay,
      timeSlot: deriveTimeSlot(initialClock.minuteOfDay),
      worldLayer: initialClock.worldLayer,
      loopCount: initialClock.loopCount,
    },
    currentLocationId: initialLocationId,
    currentSubAreaId: initialSubAreaId,
    investigator: {
      ...investigator,
      inventory: startingItems,
    },
    flags: {},
    counters: {},
    customTrackers,
    unlockedLocationIds: [...unlockedLocationIds],
    visitedLocationIds: [initialLocationId],
    revealedSubAreaIds,
    revealedMapOverlayIds: [],
    acquiredClueIds: [],
    triggeredEventIds: [],
    completedEventIds: [],
    npcStates,
    companions,
    pendingPublicCheck: null,
    cinemaCombatEnabled: options.cinemaCombatEnabled ?? true,
    phaseBoundaryReached: null,
    episodicMemories: [],
  });
}

// ============================================================================
// Locations, Dynamic Aliases, Sub-Areas & Pure-Text Spatial Topology
// ============================================================================

export function resolveLocationDisplayName(location: MapLocation, state: GameState): string {
  if (!location.publicAlias) {
    return location.name;
  }
  if (
    location.revealTrueNameCondition &&
    evaluateStateCondition(location.revealTrueNameCondition, state)
  ) {
    return location.name;
  }
  return location.publicAlias;
}

export function resolveSubAreaDisplayName(subArea: SubAreaNode, state: GameState): string {
  if (!subArea.publicAlias) {
    return subArea.name;
  }
  if (state.revealedSubAreaIds.includes(subArea.id)) {
    return subArea.name;
  }
  return subArea.publicAlias;
}

export function isLocationUnlocked(location: MapLocation, state: GameState): boolean {
  if (location.unlockedByDefault) return true;
  if (state.unlockedLocationIds.includes(location.id)) return true;
  if (state.visitedLocationIds.includes(location.id)) return true;
  if (location.unlockCondition && evaluateStateCondition(location.unlockCondition, state)) {
    return true;
  }
  return false;
}

export interface ResolvedLocationSummary {
  locationId: string;
  mapCode?: string;
  displayName: string;
  trueName: string;
  trueNameRevealed: boolean;
  unlocked: boolean;
  visited: boolean;
  isCurrent: boolean;
  overworldCoord?: { x: number; y: number };
  interiorMapAssetId?: string;
  interiorDisplayTitle?: string;
  defaultTravelMinutes: number;
  connectedLocationIds: string[];
}

export function resolveEffectiveLocations(
  pack: LoadedModulePack,
  state: GameState
): ResolvedLocationSummary[] {
  const visitedSet = new Set(state.visitedLocationIds);
  return pack.locations.map((loc) => {
    const displayName = resolveLocationDisplayName(loc, state);
    return {
      locationId: loc.id,
      ...(loc.mapCode ? { mapCode: loc.mapCode } : {}),
      displayName,
      trueName: loc.name,
      trueNameRevealed: displayName === loc.name,
      unlocked: isLocationUnlocked(loc, state),
      visited: visitedSet.has(loc.id),
      isCurrent: state.currentLocationId === loc.id,
      ...(loc.overworldCoord ? { overworldCoord: loc.overworldCoord } : {}),
      ...(loc.interiorMapAssetId ? { interiorMapAssetId: loc.interiorMapAssetId } : {}),
      ...(loc.interiorDisplayTitle ? { interiorDisplayTitle: loc.interiorDisplayTitle } : {}),
      defaultTravelMinutes: loc.defaultTravelMinutes,
      connectedLocationIds: [...loc.connectedLocationIds],
    };
  });
}

export interface ResolvedSubAreaDetail {
  id: string;
  name: string;
  displayName: string;
  revealed: boolean;
  isCurrent: boolean;
  spatialDescription: string;
  connectedSubAreaIds: string[];
  lockRule?: string;
  requiredItemIds: string[];
  clueIds: string[];
  kpNotes: string[];
  fogZoneId?: string;
  mapPosition?: { x: number; y: number };
}

export interface ResolvedNpcPresence {
  npc: NpcEntity;
  subAreaId?: string;
  activity?: string;
  accessibleToPlayer: boolean;
  alive: boolean;
  metByPlayer: boolean;
  attitudeDelta: number;
  /** Filtered hidden agenda (undefined if hiddenAgendaSpoilerTier > current act's maxKpSpoilerTier). */
  kpHiddenAgenda?: string;
  /** Secrets eligible for KP context in the current act & state. */
  kpEligibleSecrets: Array<{ id: string; content: string }>;
}

export interface ResolvedClueSlot {
  clue: ClueEntity;
  acquired: boolean;
  subAreaId?: string;
}

export interface ResolvedLocationDetail {
  locationId: string;
  mapCode?: string;
  displayName: string;
  trueName: string;
  description: string;
  accessRules?: string;
  kpNotes: string[];
  connectedLocationIds: string[];
  interiorMapAssetId?: string;
  interiorDisplayTitle?: string;
  subAreas: ResolvedSubAreaDetail[];
  currentSubArea?: ResolvedSubAreaDetail;
  presentNpcs: ResolvedNpcPresence[];
  clues: ResolvedClueSlot[];
  /** Pure-text spatial graph for KP LLM prompt injection. */
  spatialTopologyText: string;
}

function buildSpatialTopologyText(
  locationName: string,
  subAreas: ResolvedSubAreaDetail[],
  currentSubAreaId?: string
): string {
  if (subAreas.length === 0) {
    return `【空间拓扑】${locationName}（无细分子区域）`;
  }

  const byId = new Map(subAreas.map((s) => [s.id, s]));
  const lines: string[] = [`【空间拓扑：${locationName}】`];

  for (const area of subAreas) {
    const marker = area.id === currentSubAreaId ? ' [当前位置]' : '';
    const revealTag = area.revealed ? '已探索' : '未探索';
    const neighbors = area.connectedSubAreaIds
      .map((nid) => {
        const target = byId.get(nid);
        return target ? `${target.name}(${target.id})` : nid;
      })
      .join('、');

    let line = `- ${area.name}(${area.id})${marker} [${revealTag}]：${area.spatialDescription}`;
    if (neighbors) {
      line += ` | 连通：${neighbors}`;
    }
    if (area.lockRule) {
      line += ` | 门锁/限制：${area.lockRule}`;
    }
    if (area.requiredItemIds.length > 0) {
      line += ` | 需道具：${area.requiredItemIds.join(', ')}`;
    }
    lines.push(line);
  }

  return lines.join('\n');
}

export function resolveLocationDetail(
  pack: LoadedModulePack,
  state: GameState,
  locationId: string
): ResolvedLocationDetail | null {
  const location = pack.locations.find((l) => l.id === locationId);
  if (!location) return null;

  const maxTier = getCurrentMaxKpSpoilerTier(pack, state);
  const displayName = resolveLocationDisplayName(location, state);

  let description = location.baseDescription;
  let accessRules = location.accessRules;
  const kpNotes: string[] = [];
  if (location.kpNotes) kpNotes.push(location.kpNotes);

  let npcIdsPresent = [...location.defaultNpcIds];
  let locationClueIds = [...location.clueIds];

  // Apply matching stateOverrides in declared order
  for (const ov of location.stateOverrides) {
    if (!evaluateStateCondition(ov.when, state)) continue;
    if (ov.description !== undefined) description = ov.description;
    if (ov.accessRules !== undefined) accessRules = ov.accessRules;
    if (ov.kpNotes !== undefined) kpNotes.push(ov.kpNotes);
    if (ov.npcIdsPresent !== undefined) npcIdsPresent = [...ov.npcIdsPresent];
    if (ov.clueIds !== undefined) locationClueIds = [...ov.clueIds];
  }

  const revealedSubSet = new Set(state.revealedSubAreaIds);
  const subAreas: ResolvedSubAreaDetail[] = location.subAreas.map((sub) => {
    let spatialDescription = sub.spatialDescription;
    let lockRule = sub.lockRule;
    let clueIds = [...sub.clueIds];
    const subKpNotes: string[] = [];

    for (const ov of sub.stateOverrides) {
      if (!evaluateStateCondition(ov.when, state)) continue;
      if (ov.spatialDescription !== undefined) spatialDescription = ov.spatialDescription;
      if (ov.lockRule !== undefined) lockRule = ov.lockRule;
      if (ov.clueIds !== undefined) clueIds = [...ov.clueIds];
      if (ov.kpNote !== undefined) subKpNotes.push(ov.kpNote);
    }

    const isCurrent = state.currentLocationId === location.id && state.currentSubAreaId === sub.id;
    const revealed = revealedSubSet.has(sub.id) || isCurrent;

    return {
      id: sub.id,
      name: sub.name,
      displayName: resolveSubAreaDisplayName(sub, state),
      revealed,
      isCurrent,
      spatialDescription,
      connectedSubAreaIds: [...sub.connectedSubAreaIds],
      ...(lockRule ? { lockRule } : {}),
      requiredItemIds: [...sub.requiredItemIds],
      clueIds,
      kpNotes: subKpNotes,
      ...(sub.fogZoneId ? { fogZoneId: sub.fogZoneId } : {}),
      ...(sub.mapPosition ? { mapPosition: sub.mapPosition } : {}),
    };
  });

  // Resolve present NPCs: merge location npcIdsPresent with active NPC schedules
  const npcMap = new Map(pack.npcs.map((n) => [n.id, n]));
  const presentNpcMap = new Map<
    string,
    { npc: NpcEntity; subAreaId?: string; activity?: string; accessibleToPlayer: boolean }
  >();

  // 1. Check each NPC's schedule first to see if they have an active scheduled location
  const npcScheduledElsewhere = new Set<string>();
  for (const npc of pack.npcs) {
    const runtime = state.npcStates[npc.id];
    const alive = runtime?.alive ?? true;
    if (!alive) continue;

    // Last matching schedule entry wins
    let matchedEntry: NpcEntity['schedule'][number] | undefined;
    for (const entry of npc.schedule) {
      if (evaluateStateCondition(entry.when, state)) {
        matchedEntry = entry;
      }
    }
    if (matchedEntry) {
      if (matchedEntry.locationId === location.id) {
        presentNpcMap.set(npc.id, {
          npc,
          ...(matchedEntry.subAreaId ? { subAreaId: matchedEntry.subAreaId } : {}),
          activity: matchedEntry.activity,
          accessibleToPlayer: matchedEntry.accessibleToPlayer,
        });
      } else {
        npcScheduledElsewhere.add(npc.id);
      }
    }
  }

  // 2. Add location's effective npcIdsPresent if alive and not explicitly scheduled elsewhere
  for (const npcId of npcIdsPresent) {
    if (presentNpcMap.has(npcId) || npcScheduledElsewhere.has(npcId)) continue;
    const npc = npcMap.get(npcId);
    if (!npc) continue;
    const runtime = state.npcStates[npcId];
    if (runtime && !runtime.alive) continue;
    presentNpcMap.set(npcId, {
      npc,
      accessibleToPlayer: true,
    });
  }

  const presentNpcs: ResolvedNpcPresence[] = [...presentNpcMap.values()]
    .filter(({ npc }) => isSpoilerTierAllowed(npc.spoilerTier, maxTier))
    .map(({ npc, subAreaId, activity, accessibleToPlayer }) => {
      const runtime = state.npcStates[npc.id];
      const kpHiddenAgenda =
        npc.hiddenAgenda && isSpoilerTierAllowed(npc.hiddenAgendaSpoilerTier, maxTier)
          ? npc.hiddenAgenda
          : undefined;
      const kpEligibleSecrets = npc.secrets
        .filter(
          (sec) =>
            isSpoilerTierAllowed(sec.spoilerTier, maxTier) &&
            evaluateStateCondition(sec.unlockCondition, state)
        )
        .map((sec) => ({ id: sec.id, content: sec.content }));

      return {
        npc,
        ...(subAreaId ? { subAreaId } : {}),
        ...(activity ? { activity } : {}),
        accessibleToPlayer,
        alive: runtime?.alive ?? true,
        metByPlayer: runtime?.metByPlayer ?? false,
        attitudeDelta: runtime?.attitudeDelta ?? 0,
        ...(kpHiddenAgenda ? { kpHiddenAgenda } : {}),
        kpEligibleSecrets,
      };
    });

  // Resolve clues at location and sub-areas
  const clueMap = new Map(pack.clues.map((c) => [c.id, c]));
  const acquiredSet = new Set(state.acquiredClueIds);
  const seenClues = new Set<string>();
  const clues: ResolvedClueSlot[] = [];

  for (const cid of locationClueIds) {
    const clue = clueMap.get(cid);
    if (!clue || seenClues.has(cid)) continue;
    if (!isSpoilerTierAllowed(clue.spoilerTier, maxTier)) continue;
    seenClues.add(cid);
    clues.push({ clue, acquired: acquiredSet.has(cid) });
  }
  for (const sub of subAreas) {
    for (const cid of sub.clueIds) {
      const clue = clueMap.get(cid);
      if (!clue || seenClues.has(cid)) continue;
      if (!isSpoilerTierAllowed(clue.spoilerTier, maxTier)) continue;
      seenClues.add(cid);
      clues.push({ clue, acquired: acquiredSet.has(cid), subAreaId: sub.id });
    }
  }

  const currentSubArea =
    state.currentLocationId === location.id && state.currentSubAreaId
      ? subAreas.find((s) => s.id === state.currentSubAreaId)
      : undefined;

  const spatialTopologyText = buildSpatialTopologyText(
    displayName,
    subAreas,
    currentSubArea?.id
  );

  return {
    locationId: location.id,
    ...(location.mapCode ? { mapCode: location.mapCode } : {}),
    displayName,
    trueName: location.name,
    description,
    ...(accessRules ? { accessRules } : {}),
    kpNotes,
    connectedLocationIds: [...location.connectedLocationIds],
    ...(location.interiorMapAssetId ? { interiorMapAssetId: location.interiorMapAssetId } : {}),
    ...(location.interiorDisplayTitle
      ? { interiorDisplayTitle: location.interiorDisplayTitle }
      : {}),
    subAreas,
    ...(currentSubArea ? { currentSubArea } : {}),
    presentNpcs,
    clues,
    spatialTopologyText,
  };
}

export function resolveCurrentLocationDetail(
  pack: LoadedModulePack,
  state: GameState
): ResolvedLocationDetail | null {
  return resolveLocationDetail(pack, state, state.currentLocationId);
}

// ============================================================================
// Active Events, Background Slices, Redact Terms, Rule Hooks & Player Projections
// ============================================================================

/**
 * Resolves all currently eligible SceneEvents, sorted by priority descending.
 */
export function resolveActiveEvents(pack: LoadedModulePack, state: GameState): SceneEvent[] {
  const triggeredSet = new Set(state.triggeredEventIds);
  const completedSet = new Set(state.completedEventIds);
  const maxTier = getCurrentMaxKpSpoilerTier(pack, state);

  return pack.events
    .filter((ev) => {
      if (ev.actId !== state.clock.actId) return false;
      if (!isSpoilerTierAllowed(ev.spoilerTier, maxTier)) return false;
      if (ev.onceOnly && triggeredSet.has(ev.id)) return false;
      if (completedSet.has(ev.id)) return false;
      if (ev.completionFlag && state.flags[ev.completionFlag] === true) return false;
      return evaluateStateCondition(ev.triggerCondition, state);
    })
    .sort((a, b) => b.priority - a.priority);
}

/**
 * Returns all currently blocked spoiler/meta terms from global and current-act redactRules.
 */
export function resolveActiveRedactTerms(pack: LoadedModulePack, state: GameState): string[] {
  const act = getCurrentAct(pack, state);
  const rules = [...pack.rules.globalRedactRules, ...(act?.redactRules ?? [])];

  const terms = new Set<string>();
  for (const rule of rules) {
    if (rule.allowIfFlag && state.flags[rule.allowIfFlag] === true) continue;
    if (rule.allowIfCondition && evaluateStateCondition(rule.allowIfCondition, state)) continue;
    for (const term of rule.terms) {
      terms.add(term);
    }
  }
  return [...terms];
}

/**
 * Returns background lore slices allowed in the current act and state (strictly enforcing maxKpSpoilerTier).
 */
export function resolveEffectiveBackgroundSlices(
  pack: LoadedModulePack,
  state: GameState
): ModuleBackgroundSlice[] {
  const maxTier = getCurrentMaxKpSpoilerTier(pack, state);
  return pack.backgroundSlices.filter((slice) => {
    if (!isSpoilerTierAllowed(slice.spoilerTier, maxTier)) return false;
    if (slice.actIds.length > 0 && !slice.actIds.includes(state.clock.actId)) return false;
    return evaluateStateCondition(slice.unlockCondition, state);
  });
}

/**
 * Returns all `RuleHookDef`s matching a lifecycle trigger and whose declarative `condition` currently holds.
 */
export function resolveActiveRuleHooks(
  pack: LoadedModulePack,
  state: GameState,
  trigger: RuleHookTrigger
): RuleHookDef[] {
  return pack.rules.ruleHooks.filter(
    (hook) => hook.trigger === trigger && evaluateStateCondition(hook.condition, state)
  );
}

/**
 * Resolves the active elastic SAN mitigation factor (0..1, default 1.0) from active `on_san_loss` hooks.
 * Supports generic params `mitigationFactor` or `recommendedScale`.
 */
export function resolveSanMitigationFactor(pack: LoadedModulePack, state: GameState): number {
  const hooks = resolveActiveRuleHooks(pack, state, 'on_san_loss');
  let factor = 1;
  for (const hook of hooks) {
    const raw =
      typeof hook.params['mitigationFactor'] === 'number'
        ? hook.params['mitigationFactor']
        : typeof hook.params['recommendedScale'] === 'number'
          ? hook.params['recommendedScale']
          : undefined;
    if (raw !== undefined && Number.isFinite(raw)) {
      const clamped = Math.max(0, Math.min(1, raw));
      factor = Math.min(factor, clamped);
    }
  }
  return factor;
}

/**
 * Projects player-visible custom trackers according to `visibleToPlayer` and `unlockCondition`.
 */
export function resolveVisibleTrackers(
  pack: LoadedModulePack,
  state: GameState
): PublicTrackerView[] {
  const result: PublicTrackerView[] = [];
  for (const def of pack.rules.customTrackers) {
    if (!def.visibleToPlayer) continue;
    if (!evaluateStateCondition(def.unlockCondition, state)) continue;
    const val = state.customTrackers[def.id] ?? def.initialValue;
    result.push({
      id: def.id,
      label: def.label,
      description: def.description,
      value: Array.isArray(val) ? [...val] : val,
      ...(def.min !== undefined ? { min: def.min } : {}),
      ...(def.max !== undefined ? { max: def.max } : {}),
    });
  }
  return result;
}

/**
 * Projects strictly player-safe `PublicMapState` (excluding `kp_only` maps, locked markers, and unrevealed fog labels).
 */
export function resolvePublicMapState(
  pack: LoadedModulePack,
  state: GameState,
  mapImageUrlBuilder: (moduleId: string, mapId: string) => string = (modId, mapId) =>
    `/api/modules/${modId}/maps/${mapId}`
): PublicMapState {
  const publicMaps = pack.maps.filter((m) => m.visibility === 'public');
  const overworldAsset = publicMaps.find((m) => m.kind === 'overworld');

  const resolvedLocs = resolveEffectiveLocations(pack, state);
  const revealedOverlaysSet = new Set(state.revealedMapOverlayIds);

  let overworld: PublicMapState['overworld'] = null;
  if (overworldAsset) {
    const markers: PublicMapMarker[] = resolvedLocs
      .filter((l) => l.unlocked && l.overworldCoord !== undefined)
      .map((l) => ({
        locationId: l.locationId,
        ...(l.mapCode ? { mapCode: l.mapCode } : {}),
        displayName: l.displayName,
        coord: l.overworldCoord!,
        visited: l.visited,
        isCurrent: l.isCurrent,
        hasInteriorMap: Boolean(l.interiorMapAssetId),
        estimatedTravelMinutes: l.defaultTravelMinutes,
      }));

    const overlays: PublicMapOverlay[] = overworldAsset.overlayLayers
      .filter(
        (layer) =>
          revealedOverlaysSet.has(layer.id) ||
          evaluateStateCondition(layer.unlockCondition, state)
      )
      .map((layer) => ({
        id: layer.id,
        label: layer.label,
        lines: layer.lines,
        annotations: layer.annotations
          .filter((ann) => evaluateStateCondition(ann.unlockCondition, state))
          .map((ann) => ({ point: ann.point, text: ann.text })),
        ...(layer.playerNote ? { playerNote: layer.playerNote } : {}),
      }));

    overworld = {
      mapId: overworldAsset.id,
      title: overworldAsset.title,
      imageUrl: mapImageUrlBuilder(pack.manifest.id, overworldAsset.id),
      width: overworldAsset.width,
      height: overworldAsset.height,
      markers,
      overlays,
    };
  }

  let currentInterior: PublicInteriorMapView | null = null;
  const currentLoc = pack.locations.find((l) => l.id === state.currentLocationId);
  if (currentLoc?.interiorMapAssetId) {
    const interiorAsset = publicMaps.find((m) => m.id === currentLoc.interiorMapAssetId);
    if (interiorAsset) {
      const revealedSubSet = new Set(state.revealedSubAreaIds);
      const revealedFogIds = new Set<string>();
      for (const sub of currentLoc.subAreas) {
        if (
          sub.fogZoneId &&
          (revealedSubSet.has(sub.id) || state.currentSubAreaId === sub.id)
        ) {
          revealedFogIds.add(sub.fogZoneId);
        }
      }

      const activeFogPolygons = interiorAsset.fogZones
        .filter((fz) => {
          if (fz.revealedByDefault) return false;
          if (revealedFogIds.has(fz.id)) return false;
          if (fz.revealCondition && evaluateStateCondition(fz.revealCondition, state)) {
            return false;
          }
          return true;
        })
        .map((fz) => ({ id: fz.id, polygon: fz.polygon }));

      const revealedSubAreas = currentLoc.subAreas
        .filter((sub) => revealedSubSet.has(sub.id) || state.currentSubAreaId === sub.id)
        .map((sub) => ({
          id: sub.id,
          displayName: resolveSubAreaDisplayName(sub, state),
          ...(sub.mapPosition ? { point: sub.mapPosition } : {}),
          isCurrent: state.currentSubAreaId === sub.id,
        }));

      currentInterior = {
        mapId: interiorAsset.id,
        title:
          currentLoc.interiorDisplayTitle ??
          resolveLocationDisplayName(currentLoc, state),
        imageUrl: mapImageUrlBuilder(pack.manifest.id, interiorAsset.id),
        width: interiorAsset.width,
        height: interiorAsset.height,
        invertForDarkMode: interiorAsset.invertForDarkMode,
        ...(state.currentSubAreaId ? { currentSubAreaId: state.currentSubAreaId } : {}),
        activeFogPolygons,
        revealedSubAreas,
      };
    }
  }

  return {
    overworld,
    currentInterior,
  };
}
