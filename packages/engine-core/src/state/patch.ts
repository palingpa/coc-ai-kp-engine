import type {
  CheckDifficulty,
  CheckRequest,
  GameState,
  InventoryItem,
  KpStatePatch,
  LoadedModulePack,
  RuleHookDef,
  SceneEvent,
  StateEffect,
} from '@coc-kp/shared';
import { resetDailySanTracker } from '../rules/sanity.js';
import { advanceWorldClock, deriveTimeSlot, formatClockLabel } from './clock.js';
import { evaluateStateCondition } from './conditions.js';
import { resolveActiveEvents, resolveActiveRuleHooks } from './resolver.js';

// ============================================================================
// Immutable State Patch Application, Custom Trackers & Declarative Rule Hooks
// ============================================================================

export interface TriggeredRuleHook {
  hookId: string;
  hookName: string;
  trigger: RuleHookDef['trigger'];
  actionType: RuleHookDef['actionType'];
  kpDirective?: string;
  details: Record<string, unknown>;
}

export interface TriggeredTrackerThreshold {
  trackerId: string;
  trackerLabel: string;
  thresholdValue: number;
  currentValue: number;
  label: string;
  kpDirective: string;
  newlyCrossed: boolean;
}

export interface PendingHookSanCheck {
  sourceHookId: string;
  lossOnSuccess: string;
  lossOnFailure: string;
  reason: string;
}

export interface ApplyStatePatchOptions {
  /** If true, marks newly triggered active events in `triggeredEventIds`? Default false (caller decides when narrating). */
  autoMarkTriggeredEvents?: boolean;
  /** Optional custom clock advance override or flag for lethal HP drop when no interceptor fires. */
  treatZeroHpAsLethal?: boolean;
}

export interface ApplyStatePatchResult {
  state: GameState;
  clockDelta: {
    minutesAdvanced: number;
    daysAdvanced: number;
    hoursCrossed: number;
  };
  triggeredHooks: TriggeredRuleHook[];
  triggeredThresholds: TriggeredTrackerThreshold[];
  kpDirectives: string[];
  interceptedDeath: boolean;
  pendingSanChecks: PendingHookSanCheck[];
  activeEvents: SceneEvent[];
  newlyDeliveredCompanionMessages: Array<{
    companionId: string;
    hookId: string;
    channel: string;
    content: string;
  }>;
}

function appendUnique(arr: string[], items: string[] | undefined): void {
  if (!items || items.length === 0) return;
  const set = new Set(arr);
  for (const item of items) {
    if (!set.has(item)) {
      arr.push(item);
      set.add(item);
    }
  }
}

function clampNumericTracker(
  pack: LoadedModulePack,
  trackerId: string,
  value: number
): number {
  const def = pack.rules.customTrackers.find((t) => t.id === trackerId);
  let next = value;
  if (def?.min !== undefined) next = Math.max(def.min, next);
  if (def?.max !== undefined) next = Math.min(def.max, next);
  return next;
}

function grantItemFromCatalog(
  state: GameState,
  pack: LoadedModulePack,
  itemId: string
): void {
  const existing = state.investigator.inventory.find(
    (it) => it.id === itemId || it.templateId === itemId
  );
  if (existing) {
    existing.quantity += 1;
    return;
  }
  const def = pack.items.find((it) => it.id === itemId);
  const newItem: InventoryItem = def
    ? {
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
      }
    : {
        id: itemId,
        templateId: itemId,
        name: itemId,
        category: 'misc',
        quantity: 1,
        description: '',
        tags: [],
        equipped: false,
      };
  state.investigator.inventory.push(newItem);
}

function removeItemFromInventory(state: GameState, itemId: string): void {
  const idx = state.investigator.inventory.findIndex(
    (it) => it.id === itemId || it.templateId === itemId
  );
  if (idx === -1) return;
  const item = state.investigator.inventory[idx]!;
  if (item.quantity > 1) {
    item.quantity -= 1;
  } else {
    state.investigator.inventory.splice(idx, 1);
  }
}

function resetInventoryToStartingItems(state: GameState, pack: LoadedModulePack): void {
  state.investigator.inventory = [];
  for (const startId of pack.manifest.playerCreationGuide.startingItemIds) {
    grantItemFromCatalog(state, pack, startId);
  }
}

function applyStateEffectInPlace(
  state: GameState,
  effect: StateEffect,
  pack: LoadedModulePack
): { minutesAdvanced: number; daysAdvanced: number; hoursCrossed: number } {
  let minutesAdvanced = 0;
  let daysAdvanced = 0;
  let hoursCrossed = 0;

  if (effect.setFlags) {
    for (const [k, v] of Object.entries(effect.setFlags)) {
      state.flags[k] = v;
    }
  }
  if (effect.setCounters) {
    for (const [k, v] of Object.entries(effect.setCounters)) {
      state.counters[k] = v;
    }
  }
  if (effect.incCounters) {
    for (const [k, delta] of Object.entries(effect.incCounters)) {
      state.counters[k] = (state.counters[k] ?? 0) + delta;
    }
  }
  if (effect.setTrackers) {
    for (const [k, v] of Object.entries(effect.setTrackers)) {
      state.customTrackers[k] = clampNumericTracker(pack, k, v);
    }
  }
  if (effect.deltaTrackers) {
    for (const [k, delta] of Object.entries(effect.deltaTrackers)) {
      const current = typeof state.customTrackers[k] === 'number' ? state.customTrackers[k] : 0;
      state.customTrackers[k] = clampNumericTracker(pack, k, current + delta);
    }
  }
  if (effect.grantClues) {
    appendUnique(state.acquiredClueIds, effect.grantClues);
  }
  if (effect.grantItems) {
    for (const itemId of effect.grantItems) {
      grantItemFromCatalog(state, pack, itemId);
    }
  }
  if (effect.removeItems) {
    for (const itemId of effect.removeItems) {
      removeItemFromInventory(state, itemId);
    }
  }
  if (effect.unlockLocations) {
    appendUnique(state.unlockedLocationIds, effect.unlockLocations);
  }
  if (effect.revealMapOverlays) {
    appendUnique(state.revealedMapOverlayIds, effect.revealMapOverlays);
  }
  if (effect.revealSubAreas) {
    appendUnique(state.revealedSubAreaIds, effect.revealSubAreas);
  }
  if (effect.advanceMinutes && effect.advanceMinutes > 0) {
    const adv = advanceWorldClock(state.clock, effect.advanceMinutes);
    state.clock = adv.clock;
    minutesAdvanced += adv.minutesAdvanced;
    daysAdvanced += adv.daysAdvanced;
    hoursCrossed += adv.hoursCrossed;
    if (adv.daysAdvanced > 0) {
      state.investigator = resetDailySanTracker(state.investigator);
    }
  }
  if (effect.setWorldLayer !== undefined) {
    state.clock.worldLayer = effect.setWorldLayer;
  }
  if (effect.setActId !== undefined) {
    state.clock.actId = effect.setActId;
  }
  if (effect.setDay !== undefined) {
    if (effect.setDay !== state.clock.day) {
      state.investigator = resetDailySanTracker(state.investigator);
    }
    state.clock.day = effect.setDay;
  }
  if (effect.incLoopCount !== undefined && effect.incLoopCount !== 0) {
    state.clock.loopCount = Math.max(0, state.clock.loopCount + effect.incLoopCount);
  }
  if (effect.setLocationId !== undefined) {
    state.currentLocationId = effect.setLocationId;
    state.currentSubAreaId = undefined;
    appendUnique(state.unlockedLocationIds, [effect.setLocationId]);
    appendUnique(state.visitedLocationIds, [effect.setLocationId]);
  }
  if (effect.setSubAreaId !== undefined) {
    state.currentSubAreaId = effect.setSubAreaId;
    appendUnique(state.revealedSubAreaIds, [effect.setSubAreaId]);
  }
  if (effect.deltaCompanionTrust) {
    for (const [compId, delta] of Object.entries(effect.deltaCompanionTrust)) {
      const comp = state.companions[compId];
      if (comp) {
        comp.trust = Math.max(0, Math.min(100, comp.trust + delta));
      }
    }
  }
  if (effect.hpDelta !== undefined && effect.hpDelta !== 0) {
    state.investigator.derived.hp = Math.max(
      0,
      Math.min(state.investigator.derived.hpMax, state.investigator.derived.hp + effect.hpDelta)
    );
  }
  if (effect.mpDelta !== undefined && effect.mpDelta !== 0) {
    state.investigator.derived.mp = Math.max(
      0,
      Math.min(state.investigator.derived.mpMax, state.investigator.derived.mp + effect.mpDelta)
    );
  }
  if (effect.sanDelta !== undefined && effect.sanDelta !== 0) {
    const prevSan = state.investigator.derived.san;
    const nextSan = Math.max(
      0,
      Math.min(state.investigator.derived.sanMax, prevSan + effect.sanDelta)
    );
    state.investigator.derived.san = nextSan;
    if (nextSan < prevSan) {
      state.investigator.condition.dailySanLoss += prevSan - nextSan;
    }
  }

  return { minutesAdvanced, daysAdvanced, hoursCrossed };
}

/**
 * Purely applies a `StateEffect` to a `GameState`, returning a new cloned state.
 */
export function applyStateEffect(
  state: GameState,
  effect: StateEffect,
  pack: LoadedModulePack
): GameState {
  const next = structuredClone(state);
  applyStateEffectInPlace(next, effect, pack);
  return next;
}

function readNumParam(params: Record<string, unknown>, key: string): number | undefined {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function readStrParam(params: Record<string, unknown>, key: string): string | undefined {
  const v = params[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function readBoolParam(params: Record<string, unknown>, key: string): boolean | undefined {
  const v = params[key];
  return typeof v === 'boolean' ? v : undefined;
}

function computePeriodicPenaltyDice(hook: RuleHookDef, state: GameState): number {
  const trackerId = readStrParam(hook.params, 'trackerId');
  const stacksCounterKey =
    readStrParam(hook.params, 'stacksCounterKey') ?? `__hook_steps_${hook.id}`;

  const steps = trackerId
    ? typeof state.customTrackers[trackerId] === 'number'
      ? state.customTrackers[trackerId]
      : 0
    : state.counters[stacksCounterKey] ?? 0;

  const startStep =
    readNumParam(hook.params, 'penaltyStartHour') ??
    readNumParam(hook.params, 'penaltyStartStep') ??
    1;
  const perStep = readNumParam(hook.params, 'penaltyDicePerStep') ?? 1;
  const maxPenalty = readNumParam(hook.params, 'maxPenaltyDice') ?? 2;

  if (steps < startStep) return 0;
  const raw = (steps - startStep + 1) * perStep;
  return Math.max(0, Math.min(maxPenalty, Math.floor(raw)));
}

/**
 * Immutably applies a `KpStatePatch` to `GameState`, executing:
 * - Multi-dimensional state mutations (clock, movement, flags, counters, trackers, clues, items, vitals, NPCs, companions)
 * - Generic `CustomTrackerDef` thresholds and effects
 * - Declarative `RuleHookDef` lifecycle triggers (`on_time_advance` periodic penalties, `on_location_enter`,
 *   `on_san_loss`, `on_player_death` death interceptors, `on_act_transition`, `on_loop_reset`)
 * - Companion deterministic `offlineBeats` & `cooperativeHooks`
 * - Phase boundary detection for incremental releases
 */
export function applyStatePatch(
  state: GameState,
  patch: KpStatePatch,
  pack: LoadedModulePack,
  options: ApplyStatePatchOptions = {}
): ApplyStatePatchResult {
  const next = structuredClone(state);
  const triggeredHooks: TriggeredRuleHook[] = [];
  const triggeredThresholds: TriggeredTrackerThreshold[] = [];
  const kpDirectives: string[] = [];
  const pendingSanChecks: PendingHookSanCheck[] = [];
  const newlyDeliveredCompanionMessages: ApplyStatePatchResult['newlyDeliveredCompanionMessages'] =
    [];

  const prevActId = state.clock.actId;
  const prevWorldLayer = state.clock.worldLayer;
  const prevLoopCount = state.clock.loopCount;
  const prevNumericTrackers: Record<string, number> = {};
  for (const def of pack.rules.customTrackers) {
    if (def.valueType === 'number') {
      const val = state.customTrackers[def.id];
      prevNumericTrackers[def.id] = typeof val === 'number' ? val : 0;
    }
  }

  let minutesAdvanced = 0;
  let daysAdvanced = 0;
  let hoursCrossed = 0;

  // 1. Flags, Counters, Custom Trackers
  if (patch.setFlags) {
    for (const [k, v] of Object.entries(patch.setFlags)) {
      next.flags[k] = v;
    }
  }
  if (patch.incCounters) {
    for (const [k, delta] of Object.entries(patch.incCounters)) {
      next.counters[k] = (next.counters[k] ?? 0) + delta;
    }
  }
  if (patch.deltaTrackers) {
    for (const [k, delta] of Object.entries(patch.deltaTrackers)) {
      const cur = typeof next.customTrackers[k] === 'number' ? next.customTrackers[k] : 0;
      next.customTrackers[k] = clampNumericTracker(pack, k, cur + delta);
    }
  }

  // 2. Clues (with onAcquireEffects for newly acquired clues)
  if (patch.grantClueIds && patch.grantClueIds.length > 0) {
    const acquiredSet = new Set(next.acquiredClueIds);
    const clueMap = new Map(pack.clues.map((c) => [c.id, c]));
    for (const clueId of patch.grantClueIds) {
      if (acquiredSet.has(clueId)) continue;
      next.acquiredClueIds.push(clueId);
      acquiredSet.add(clueId);
      const clueDef = clueMap.get(clueId);
      if (clueDef?.onAcquireEffects) {
        const effDelta = applyStateEffectInPlace(next, clueDef.onAcquireEffects, pack);
        minutesAdvanced += effDelta.minutesAdvanced;
        daysAdvanced += effDelta.daysAdvanced;
        hoursCrossed += effDelta.hoursCrossed;
      }
    }
  }

  // 3. Items
  if (patch.grantItemIds) {
    for (const itemId of patch.grantItemIds) {
      grantItemFromCatalog(next, pack, itemId);
    }
  }
  if (patch.removeItemIds) {
    for (const itemId of patch.removeItemIds) {
      removeItemFromInventory(next, itemId);
    }
  }

  // 4. Locations / SubAreas / Overlays / Completed Events
  appendUnique(next.unlockedLocationIds, patch.unlockLocationIds);
  appendUnique(next.revealedSubAreaIds, patch.revealSubAreaIds);
  appendUnique(next.revealedMapOverlayIds, patch.revealMapOverlayIds);
  appendUnique(next.completedEventIds, patch.completeEventIds);

  // 5. Movement & on_location_enter hooks
  let locationEntered = false;
  if (patch.moveToLocationId && patch.moveToLocationId !== next.currentLocationId) {
    next.currentLocationId = patch.moveToLocationId;
    next.currentSubAreaId = patch.moveToSubAreaId;
    appendUnique(next.unlockedLocationIds, [patch.moveToLocationId]);
    appendUnique(next.visitedLocationIds, [patch.moveToLocationId]);
    if (patch.moveToSubAreaId) {
      appendUnique(next.revealedSubAreaIds, [patch.moveToSubAreaId]);
    }
    locationEntered = true;
  } else if (patch.moveToSubAreaId !== undefined) {
    next.currentSubAreaId = patch.moveToSubAreaId;
    appendUnique(next.revealedSubAreaIds, [patch.moveToSubAreaId]);
  }

  if (locationEntered) {
    for (const hook of resolveActiveRuleHooks(pack, next, 'on_location_enter')) {
      if (hook.effects) {
        applyStateEffectInPlace(next, hook.effects, pack);
      }
      if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
      triggeredHooks.push({
        hookId: hook.id,
        hookName: hook.name,
        trigger: hook.trigger,
        actionType: hook.actionType,
        ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
        details: { locationId: next.currentLocationId },
      });
    }
  }

  // 6. NPC & Companion updates
  if (patch.npcUpdates) {
    for (const upd of patch.npcUpdates) {
      const entry = next.npcStates[upd.npcId] ?? {
        alive: true,
        attitudeDelta: 0,
        metByPlayer: false,
        notes: [],
      };
      if (upd.alive !== undefined) entry.alive = upd.alive;
      if (upd.metByPlayer !== undefined) entry.metByPlayer = upd.metByPlayer;
      if (upd.attitudeDelta !== undefined) entry.attitudeDelta += upd.attitudeDelta;
      if (upd.note) entry.notes.push(upd.note);
      next.npcStates[upd.npcId] = entry;
    }
  }
  if (patch.companionTrustDelta) {
    for (const [compId, delta] of Object.entries(patch.companionTrustDelta)) {
      const comp = next.companions[compId];
      if (comp) {
        comp.trust = Math.max(0, Math.min(100, comp.trust + delta));
      }
    }
  }

  // 7. Time Advancement & `on_time_advance` hooks (e.g. periodic_penalty)
  if (patch.advanceMinutes && patch.advanceMinutes > 0) {
    const adv = advanceWorldClock(next.clock, patch.advanceMinutes);
    next.clock = adv.clock;
    minutesAdvanced += adv.minutesAdvanced;
    daysAdvanced += adv.daysAdvanced;
    hoursCrossed += adv.hoursCrossed;
    if (adv.daysAdvanced > 0) {
      next.investigator = resetDailySanTracker(next.investigator);
    }

    const timeHooks = resolveActiveRuleHooks(pack, next, 'on_time_advance');
    for (const hook of timeHooks) {
      if (hook.actionType === 'periodic_penalty') {
        const intervalMinutes = Math.max(1, readNumParam(hook.params, 'intervalMinutes') ?? 60);
        const elapsedKey =
          readStrParam(hook.params, 'elapsedCounterKey') ?? `__hook_elapsed_${hook.id}`;
        const trackerId = readStrParam(hook.params, 'trackerId');
        const stacksCounterKey =
          readStrParam(hook.params, 'stacksCounterKey') ?? `__hook_steps_${hook.id}`;

        const accumulated = (next.counters[elapsedKey] ?? 0) + adv.minutesAdvanced;
        const stepsTriggered = Math.floor(accumulated / intervalMinutes);
        next.counters[elapsedKey] = accumulated % intervalMinutes;

        if (stepsTriggered > 0) {
          if (trackerId) {
            const cur =
              typeof next.customTrackers[trackerId] === 'number'
                ? next.customTrackers[trackerId]
                : 0;
            next.customTrackers[trackerId] = clampNumericTracker(
              pack,
              trackerId,
              cur + stepsTriggered
            );
          } else {
            next.counters[stacksCounterKey] =
              (next.counters[stacksCounterKey] ?? 0) + stepsTriggered;
          }

          const hpStep = readNumParam(hook.params, 'hpDeltaPerStep');
          const mpStep = readNumParam(hook.params, 'mpDeltaPerStep');
          const sanStep = readNumParam(hook.params, 'sanDeltaPerStep');
          if (hpStep) {
            next.investigator.derived.hp = Math.max(
              0,
              Math.min(
                next.investigator.derived.hpMax,
                next.investigator.derived.hp + hpStep * stepsTriggered
              )
            );
          }
          if (mpStep) {
            next.investigator.derived.mp = Math.max(
              0,
              Math.min(
                next.investigator.derived.mpMax,
                next.investigator.derived.mp + mpStep * stepsTriggered
              )
            );
          }
          if (sanStep) {
            const prevSan = next.investigator.derived.san;
            const nextSan = Math.max(
              0,
              Math.min(next.investigator.derived.sanMax, prevSan + sanStep * stepsTriggered)
            );
            next.investigator.derived.san = nextSan;
            if (nextSan < prevSan) {
              next.investigator.condition.dailySanLoss += prevSan - nextSan;
            }
          }
          if (hook.effects) {
            for (let i = 0; i < stepsTriggered; i += 1) {
              applyStateEffectInPlace(next, hook.effects, pack);
            }
          }

          const activePenaltyDice = computePeriodicPenaltyDice(hook, next);
          if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
          triggeredHooks.push({
            hookId: hook.id,
            hookName: hook.name,
            trigger: hook.trigger,
            actionType: hook.actionType,
            ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
            details: {
              stepsTriggered,
              intervalMinutes,
              trackerId,
              activePenaltyDice,
            },
          });
        }
      } else {
        if (hook.effects) {
          applyStateEffectInPlace(next, hook.effects, pack);
        }
        if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
        triggeredHooks.push({
          hookId: hook.id,
          hookName: hook.name,
          trigger: hook.trigger,
          actionType: hook.actionType,
          ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
          details: { minutesAdvanced: adv.minutesAdvanced },
        });
      }
    }

    // Companion deterministic offlineBeats & cooperativeHooks
    const clockLabel = formatClockLabel(next.clock);
    for (const profile of pack.companions) {
      const compState = next.companions[profile.id];
      if (!compState || !compState.alive) continue;

      for (const beat of profile.offlineBeats) {
        if (compState.triggeredBeatIds.includes(beat.id)) continue;
        if (!evaluateStateCondition(beat.when, next)) continue;
        compState.triggeredBeatIds.push(beat.id);
        compState.privateLog.push(`[${clockLabel}] ${beat.privateProgressSummary}`);
        if (beat.effects) {
          applyStateEffectInPlace(next, beat.effects, pack);
        }
      }

      for (const coop of profile.cooperativeHooks) {
        if (compState.triggeredHookIds.includes(coop.id)) continue;
        if (coop.completionFlag && next.flags[coop.completionFlag] === true) continue;
        if (!evaluateStateCondition(coop.when, next)) continue;
        compState.triggeredHookIds.push(coop.id);
        compState.pendingMessages.push({
          id: `msg_${profile.id}_${coop.id}`,
          channel: coop.channel,
          content: coop.incomingMessage,
          sentAtLabel: clockLabel,
          read: false,
          hookId: coop.id,
        });
        newlyDeliveredCompanionMessages.push({
          companionId: profile.id,
          hookId: coop.id,
          channel: coop.channel,
          content: coop.incomingMessage,
        });
      }
    }
  }

  // 8. Vitals: MP, SAN, HP (+ on_san_loss & on_player_death interceptor hooks)
  if (patch.mpDelta !== undefined && patch.mpDelta !== 0) {
    next.investigator.derived.mp = Math.max(
      0,
      Math.min(next.investigator.derived.mpMax, next.investigator.derived.mp + patch.mpDelta)
    );
  }

  if (patch.sanDelta !== undefined && patch.sanDelta !== 0) {
    const prevSan = next.investigator.derived.san;
    const nextSan = Math.max(
      0,
      Math.min(next.investigator.derived.sanMax, prevSan + patch.sanDelta)
    );
    next.investigator.derived.san = nextSan;
    const lost = Math.max(0, prevSan - nextSan);
    if (lost > 0) {
      next.investigator.condition.dailySanLoss += lost;
      if (nextSan === 0) {
        next.investigator.condition.insanityState = 'permanent';
      }
      for (const hook of resolveActiveRuleHooks(pack, next, 'on_san_loss')) {
        if (hook.effects) {
          applyStateEffectInPlace(next, hook.effects, pack);
        }
        if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
        triggeredHooks.push({
          hookId: hook.id,
          hookName: hook.name,
          trigger: hook.trigger,
          actionType: hook.actionType,
          ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
          details: { sanLost: lost },
        });
      }
    }
  }

  let interceptedDeath = false;
  if (patch.hpDelta !== undefined && patch.hpDelta !== 0) {
    const prevHp = next.investigator.derived.hp;
    const rawNextHp = prevHp + patch.hpDelta;
    const hpLost = patch.hpDelta < 0 ? Math.abs(patch.hpDelta) : 0;
    next.investigator.derived.hp = Math.max(
      0,
      Math.min(next.investigator.derived.hpMax, rawNextHp)
    );

    const majorThreshold = Math.max(1, Math.floor(next.investigator.derived.hpMax / 2));
    if (hpLost >= majorThreshold) {
      next.investigator.condition.majorWound = true;
    }

    if (next.investigator.derived.hp <= 0) {
      const deathHooks = resolveActiveRuleHooks(pack, next, 'on_player_death');
      const interceptor = deathHooks.find((h) => h.actionType === 'death_interceptor');

      if (interceptor) {
        interceptedDeath = true;
        // Prevent permanent game-over death
        next.investigator.condition.dead = false;
        next.investigator.condition.dying = false;
        next.investigator.condition.unconscious = false;
        next.investigator.condition.majorWound = false;

        const restoreHp =
          readNumParam(interceptor.params, 'restoreHp') ?? next.investigator.derived.hpMax;
        next.investigator.derived.hp = Math.max(
          1,
          Math.min(next.investigator.derived.hpMax, restoreHp)
        );

        // Generic parameter-driven transitions for death_interceptor
        const targetWorldLayer = readStrParam(interceptor.params, 'targetWorldLayer');
        if (targetWorldLayer) {
          next.clock.worldLayer = targetWorldLayer;
        }
        const targetDay = readNumParam(interceptor.params, 'targetDay');
        if (targetDay !== undefined) {
          next.clock.day = targetDay;
          next.investigator = resetDailySanTracker(next.investigator);
        }
        const targetMinuteOfDay = readNumParam(interceptor.params, 'targetMinuteOfDay');
        if (targetMinuteOfDay !== undefined) {
          next.clock.minuteOfDay = Math.max(0, Math.min(1439, Math.trunc(targetMinuteOfDay)));
          next.clock.timeSlot = deriveTimeSlot(next.clock.minuteOfDay);
        }
        const incLoopCount = readNumParam(interceptor.params, 'incLoopCount');
        if (incLoopCount !== undefined && incLoopCount !== 0) {
          next.clock.loopCount = Math.max(0, next.clock.loopCount + Math.trunc(incLoopCount));
        }
        const targetLocationId = readStrParam(interceptor.params, 'targetLocationId');
        if (targetLocationId) {
          next.currentLocationId = targetLocationId;
          next.currentSubAreaId = readStrParam(interceptor.params, 'targetSubAreaId');
          appendUnique(next.unlockedLocationIds, [targetLocationId]);
          appendUnique(next.visitedLocationIds, [targetLocationId]);
        }
        if (readBoolParam(interceptor.params, 'resetInventoryToStarting')) {
          resetInventoryToStartingItems(next, pack);
        }

        const sanLossDice =
          readStrParam(interceptor.params, 'sanLossDice') ??
          readStrParam(interceptor.params, 'sanLossOnFailure');
        if (sanLossDice) {
          pendingSanChecks.push({
            sourceHookId: interceptor.id,
            lossOnSuccess: readStrParam(interceptor.params, 'sanLossOnSuccess') ?? sanLossDice,
            lossOnFailure: sanLossDice,
            reason: interceptor.name,
          });
        }

        if (interceptor.effects) {
          applyStateEffectInPlace(next, interceptor.effects, pack);
        }
        if (interceptor.kpDirective) kpDirectives.push(interceptor.kpDirective);
        triggeredHooks.push({
          hookId: interceptor.id,
          hookName: interceptor.name,
          trigger: interceptor.trigger,
          actionType: interceptor.actionType,
          ...(interceptor.kpDirective ? { kpDirective: interceptor.kpDirective } : {}),
          details: {
            interceptedDeath: true,
            restoredHp: next.investigator.derived.hp,
            worldLayer: next.clock.worldLayer,
            loopCount: next.clock.loopCount,
            locationId: next.currentLocationId,
          },
        });
      } else {
        // No death interceptor active -> standard CoC 7th zero-HP resolution
        next.investigator.condition.unconscious = true;
        if (options.treatZeroHpAsLethal || hpLost >= next.investigator.derived.hpMax) {
          next.investigator.condition.dead = true;
          next.investigator.condition.dying = false;
        } else if (next.investigator.condition.majorWound) {
          next.investigator.condition.dying = true;
        }
      }
    }
  }

  // 9. Clear temporary insanity on worldLayer shift if an active `on_san_loss` hook enables it
  if (next.clock.worldLayer !== prevWorldLayer) {
    const sanHooks = resolveActiveRuleHooks(pack, next, 'on_san_loss');
    const shouldClear = sanHooks.some(
      (h) => readBoolParam(h.params, 'autoClearTempInsanityOnLayerShift') === true
    );
    if (
      shouldClear &&
      (next.investigator.condition.insanityState === 'bout_of_madness' ||
        next.investigator.condition.insanityState === 'underlying_temporary')
    ) {
      next.investigator.condition.insanityState = 'sane';
      next.investigator.condition.temporaryInsanityRemainingRounds = 0;
    }
  }

  // 10. Lifecycle hooks for act transition and loop reset
  if (next.clock.actId !== prevActId) {
    for (const hook of resolveActiveRuleHooks(pack, next, 'on_act_transition')) {
      if (hook.effects) applyStateEffectInPlace(next, hook.effects, pack);
      if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
      triggeredHooks.push({
        hookId: hook.id,
        hookName: hook.name,
        trigger: hook.trigger,
        actionType: hook.actionType,
        ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
        details: { fromActId: prevActId, toActId: next.clock.actId },
      });
    }
  }
  if (next.clock.loopCount > prevLoopCount) {
    for (const hook of resolveActiveRuleHooks(pack, next, 'on_loop_reset')) {
      if (hook.effects) applyStateEffectInPlace(next, hook.effects, pack);
      if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
      triggeredHooks.push({
        hookId: hook.id,
        hookName: hook.name,
        trigger: hook.trigger,
        actionType: hook.actionType,
        ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
        details: { loopCount: next.clock.loopCount },
      });
    }
  }

  // 11. Custom Tracker Threshold Evaluation
  for (const def of pack.rules.customTrackers) {
    if (def.valueType !== 'number' || def.thresholds.length === 0) continue;
    const prevVal = prevNumericTrackers[def.id] ?? 0;
    const rawCurVal = next.customTrackers[def.id];
    const curVal = typeof rawCurVal === 'number' ? rawCurVal : 0;

    for (const th of def.thresholds) {
      if (curVal >= th.valueGte) {
        const newlyCrossed = prevVal < th.valueGte;
        if (newlyCrossed && th.effects) {
          applyStateEffectInPlace(next, th.effects, pack);
        }
        triggeredThresholds.push({
          trackerId: def.id,
          trackerLabel: def.label,
          thresholdValue: th.valueGte,
          currentValue: curVal,
          label: th.label,
          kpDirective: th.kpDirective,
          newlyCrossed,
        });
        if (newlyCrossed) {
          kpDirectives.push(th.kpDirective);
        }
      }
    }
  }

  // 12. Phase boundary detection for incremental releases
  const activeAct = pack.manifest.acts.find((a) => a.id === next.clock.actId);
  if (activeAct && (!activeAct.playable || activeAct.phaseEndNotice)) {
    if (!activeAct.playable) {
      next.phaseBoundaryReached = {
        actId: activeAct.id,
        notice:
          activeAct.phaseEndNotice ??
          `当前章节「${activeAct.publicTitle}」尚未解锁，存档已安全保留。`,
      };
    }
  }

  // 13. Resolve active SceneEvents after patch
  const activeEvents = resolveActiveEvents(pack, next);
  if (options.autoMarkTriggeredEvents) {
    for (const ev of activeEvents) {
      if (!next.triggeredEventIds.includes(ev.id)) {
        next.triggeredEventIds.push(ev.id);
      }
    }
  }

  return {
    state: next,
    clockDelta: {
      minutesAdvanced,
      daysAdvanced,
      hoursCrossed,
    },
    triggeredHooks,
    triggeredThresholds,
    kpDirectives,
    interceptedDeath,
    pendingSanChecks,
    activeEvents,
    newlyDeliveredCompanionMessages,
  };
}

// ============================================================================
// Declarative Check Modifier & Damage Resistance Hook Evaluators
// ============================================================================

const DIFFICULTY_ORDER: readonly CheckDifficulty[] = ['regular', 'hard', 'extreme'];

export interface CheckModifierEvaluation {
  modifiedRequest: CheckRequest;
  /** Additional bonus dice beyond the 0..2 CheckRequest schema clamp. */
  extraBonusDice: number;
  /** Additional penalty dice beyond the 0..2 CheckRequest schema clamp. */
  extraPenaltyDice: number;
  appliedHooks: TriggeredRuleHook[];
  kpDirectives: string[];
}

/**
 * Evaluates active `on_check_before` (`check_modifier`) hooks AND active `periodic_penalty` hooks
 * to automatically compute bonus/penalty dice and difficulty elevation for an upcoming check.
 */
export function evaluateCheckModifiers(
  pack: LoadedModulePack,
  state: GameState,
  request: CheckRequest
): CheckModifierEvaluation {
  let bonusTotal = request.bonusDice ?? 0;
  let penaltyTotal = request.penaltyDice ?? 0;
  let difficultyIdx = DIFFICULTY_ORDER.indexOf(request.difficulty);
  const appliedHooks: TriggeredRuleHook[] = [];
  const kpDirectives: string[] = [];

  // 1. Explicit `on_check_before` hooks
  for (const hook of resolveActiveRuleHooks(pack, state, 'on_check_before')) {
    if (hook.actionType !== 'check_modifier' && hook.actionType !== 'custom_directive') {
      continue;
    }

    // Optional skillId filter in params
    const targetSkillIds = hook.params['skillIds'];
    if (
      Array.isArray(targetSkillIds) &&
      request.skillId &&
      !targetSkillIds.includes(request.skillId)
    ) {
      continue;
    }

    const addBonus = readNumParam(hook.params, 'bonusDice') ?? 0;
    const addPenalty = readNumParam(hook.params, 'penaltyDice') ?? 0;
    const minDifficulty = readStrParam(hook.params, 'minDifficulty') as CheckDifficulty | undefined;
    const elevateSteps = readNumParam(hook.params, 'elevateDifficultySteps') ?? 0;

    bonusTotal += Math.max(0, Math.trunc(addBonus));
    penaltyTotal += Math.max(0, Math.trunc(addPenalty));

    if (minDifficulty) {
      const minIdx = DIFFICULTY_ORDER.indexOf(minDifficulty);
      if (minIdx > difficultyIdx) difficultyIdx = minIdx;
    }
    if (elevateSteps > 0) {
      difficultyIdx = Math.min(DIFFICULTY_ORDER.length - 1, difficultyIdx + elevateSteps);
    }

    if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
    appliedHooks.push({
      hookId: hook.id,
      hookName: hook.name,
      trigger: hook.trigger,
      actionType: hook.actionType,
      ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
      details: { addBonus, addPenalty, resultingDifficulty: DIFFICULTY_ORDER[difficultyIdx] },
    });
  }

  // 2. Active `periodic_penalty` hooks (e.g. hourly escalating penalty dice)
  if (request.kind !== 'damage' && request.kind !== 'custom_dice') {
    for (const hook of resolveActiveRuleHooks(pack, state, 'on_time_advance')) {
      if (hook.actionType !== 'periodic_penalty') continue;
      const stackedPenalty = computePeriodicPenaltyDice(hook, state);
      if (stackedPenalty <= 0) continue;

      penaltyTotal += stackedPenalty;
      if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
      appliedHooks.push({
        hookId: hook.id,
        hookName: hook.name,
        trigger: hook.trigger,
        actionType: hook.actionType,
        ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
        details: { stackedPenaltyDice: stackedPenalty },
      });
    }
  }

  const clampedBonus = Math.min(2, bonusTotal);
  const clampedPenalty = Math.min(2, penaltyTotal);

  return {
    modifiedRequest: {
      ...request,
      difficulty: DIFFICULTY_ORDER[difficultyIdx] ?? request.difficulty,
      bonusDice: clampedBonus,
      penaltyDice: clampedPenalty,
    },
    extraBonusDice: Math.max(0, bonusTotal - clampedBonus),
    extraPenaltyDice: Math.max(0, penaltyTotal - clampedPenalty),
    appliedHooks,
    kpDirectives,
  };
}

export interface DamageResistanceEvaluation {
  requiredWeaponTags: string[];
  nonMatchingDamageMultiplier: number;
  armorBypassRule?: {
    targetArmorTag: string;
    requiredWeaponTag: string;
  };
  mpCostFormula?: string;
  appliedHooks: TriggeredRuleHook[];
  kpDirectives: string[];
}

/**
 * Evaluates active `on_damage_before` (`damage_resistance`) hooks generically.
 */
export function evaluateDamageResistance(
  pack: LoadedModulePack,
  state: GameState,
  weaponTags: string[] = [],
  targetArmorTags: string[] = []
): DamageResistanceEvaluation {
  const requiredWeaponTags = new Set<string>();
  let nonMatchingDamageMultiplier = 1;
  let armorBypassRule: DamageResistanceEvaluation['armorBypassRule'];
  let mpCostFormula: string | undefined;
  const appliedHooks: TriggeredRuleHook[] = [];
  const kpDirectives: string[] = [];

  const wTags = new Set(weaponTags);
  const aTags = new Set(targetArmorTags);

  for (const hook of resolveActiveRuleHooks(pack, state, 'on_damage_before')) {
    if (hook.actionType !== 'damage_resistance') continue;

    const bypassArmorTag = readStrParam(hook.params, 'bypassArmorTag');
    const requiredWeaponTag = readStrParam(hook.params, 'requiredWeaponTag');
    const reqList = hook.params['requiredWeaponTags'];
    const mult = readNumParam(hook.params, 'nonMatchingDamageMultiplier');
    const mpFormula = readStrParam(hook.params, 'mpCostFormula');

    let matched = false;
    if (bypassArmorTag && requiredWeaponTag) {
      if (aTags.has(bypassArmorTag) && wTags.has(requiredWeaponTag)) {
        armorBypassRule = { targetArmorTag: bypassArmorTag, requiredWeaponTag };
        if (mpFormula) mpCostFormula = mpFormula;
        matched = true;
      }
    }

    if (Array.isArray(reqList)) {
      for (const t of reqList) {
        if (typeof t === 'string') requiredWeaponTags.add(t);
      }
      if (mult !== undefined) {
        nonMatchingDamageMultiplier = Math.min(nonMatchingDamageMultiplier, Math.max(0, mult));
      }
      matched = true;
    } else if (requiredWeaponTag && !bypassArmorTag) {
      requiredWeaponTags.add(requiredWeaponTag);
      if (mult !== undefined) {
        nonMatchingDamageMultiplier = Math.min(nonMatchingDamageMultiplier, Math.max(0, mult));
      }
      matched = true;
    }

    if (matched) {
      if (hook.kpDirective) kpDirectives.push(hook.kpDirective);
      appliedHooks.push({
        hookId: hook.id,
        hookName: hook.name,
        trigger: hook.trigger,
        actionType: hook.actionType,
        ...(hook.kpDirective ? { kpDirective: hook.kpDirective } : {}),
        details: { ...hook.params },
      });
    }
  }

  return {
    requiredWeaponTags: [...requiredWeaponTags],
    nonMatchingDamageMultiplier,
    ...(armorBypassRule ? { armorBypassRule } : {}),
    ...(mpCostFormula ? { mpCostFormula } : {}),
    appliedHooks,
    kpDirectives,
  };
}
