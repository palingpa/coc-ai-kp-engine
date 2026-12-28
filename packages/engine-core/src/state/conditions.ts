import type { GameState, StateCondition } from '@coc-kp/shared';

// ============================================================================
// Declarative Multi-Dimensional StateCondition Evaluator
// ============================================================================

function matchesScalarOrList<T>(expected: T | T[], actual: T): boolean {
  if (Array.isArray(expected)) {
    return expected.includes(actual);
  }
  return expected === actual;
}

function getNumericTrackerValue(state: GameState, trackerId: string): number {
  const val = state.customTrackers[trackerId];
  if (typeof val === 'number') return val;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (Array.isArray(val)) return val.length;
  return 0;
}

/**
 * Strictly evaluates a declarative `StateCondition` against the current `GameState`.
 * All specified fields are combined with logical AND. An undefined condition returns `true`.
 */
export function evaluateStateCondition(
  condition: StateCondition | undefined,
  state: GameState
): boolean {
  if (!condition) {
    return true;
  }

  const { clock } = state;

  // Time & Act dimensions
  if (condition.actId !== undefined && !matchesScalarOrList(condition.actId, clock.actId)) {
    return false;
  }
  if (condition.day !== undefined && !matchesScalarOrList(condition.day, clock.day)) {
    return false;
  }
  if (condition.dayGte !== undefined && clock.day < condition.dayGte) {
    return false;
  }
  if (condition.dayLte !== undefined && clock.day > condition.dayLte) {
    return false;
  }
  if (
    condition.timeSlot !== undefined &&
    !matchesScalarOrList(condition.timeSlot, clock.timeSlot)
  ) {
    return false;
  }
  if (condition.minuteGte !== undefined && clock.minuteOfDay < condition.minuteGte) {
    return false;
  }
  if (condition.minuteLte !== undefined && clock.minuteOfDay > condition.minuteLte) {
    return false;
  }

  // World Layer & Loop dimensions
  if (
    condition.worldLayer !== undefined &&
    !matchesScalarOrList(condition.worldLayer, clock.worldLayer)
  ) {
    return false;
  }
  if (condition.loopCount !== undefined && clock.loopCount !== condition.loopCount) {
    return false;
  }
  if (condition.loopCountGte !== undefined && clock.loopCount < condition.loopCountGte) {
    return false;
  }
  if (condition.loopCountLte !== undefined && clock.loopCount > condition.loopCountLte) {
    return false;
  }

  // Location
  if (
    condition.locationIs !== undefined &&
    !matchesScalarOrList(condition.locationIs, state.currentLocationId)
  ) {
    return false;
  }

  // Boolean flags
  if (condition.flagsAll) {
    for (const flag of condition.flagsAll) {
      if (state.flags[flag] !== true) return false;
    }
  }
  if (condition.flagsAny && condition.flagsAny.length > 0) {
    const anyTrue = condition.flagsAny.some((flag) => state.flags[flag] === true);
    if (!anyTrue) return false;
  }
  if (condition.flagsNone) {
    for (const flag of condition.flagsNone) {
      if (state.flags[flag] === true) return false;
    }
  }

  // Clues
  if (condition.cluesAll) {
    const clueSet = new Set(state.acquiredClueIds);
    for (const clueId of condition.cluesAll) {
      if (!clueSet.has(clueId)) return false;
    }
  }
  if (condition.cluesNone) {
    const clueSet = new Set(state.acquiredClueIds);
    for (const clueId of condition.cluesNone) {
      if (clueSet.has(clueId)) return false;
    }
  }

  // Inventory items (matches either instance id or templateId)
  if (condition.itemsAll) {
    const owned = new Set<string>();
    for (const item of state.investigator.inventory) {
      if (item.quantity > 0) {
        owned.add(item.id);
        if (item.templateId) owned.add(item.templateId);
      }
    }
    for (const reqItem of condition.itemsAll) {
      if (!owned.has(reqItem)) return false;
    }
  }

  // Numeric counters
  if (condition.countersGte) {
    for (const [key, minVal] of Object.entries(condition.countersGte)) {
      if ((state.counters[key] ?? 0) < minVal) return false;
    }
  }
  if (condition.countersLte) {
    for (const [key, maxVal] of Object.entries(condition.countersLte)) {
      if ((state.counters[key] ?? 0) > maxVal) return false;
    }
  }

  // Custom trackers
  if (condition.trackersGte) {
    for (const [key, minVal] of Object.entries(condition.trackersGte)) {
      if (getNumericTrackerValue(state, key) < minVal) return false;
    }
  }
  if (condition.trackersLte) {
    for (const [key, maxVal] of Object.entries(condition.trackersLte)) {
      if (getNumericTrackerValue(state, key) > maxVal) return false;
    }
  }

  // NPC life state
  if (condition.npcAlive) {
    for (const npcId of condition.npcAlive) {
      const alive = state.npcStates[npcId]?.alive ?? true;
      if (!alive) return false;
    }
  }
  if (condition.npcDead) {
    for (const npcId of condition.npcDead) {
      const alive = state.npcStates[npcId]?.alive ?? true;
      if (alive) return false;
    }
  }

  // Companion trust
  if (condition.companionTrustGte) {
    for (const [companionId, minTrust] of Object.entries(condition.companionTrustGte)) {
      const trust = state.companions[companionId]?.trust ?? 0;
      if (trust < minTrust) return false;
    }
  }

  return true;
}
