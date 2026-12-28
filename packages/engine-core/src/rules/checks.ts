import type {
  CheckDifficulty,
  CheckOutcomeLevel,
  CheckRequest,
  CheckResult,
} from '@coc-kp/shared';
import {
  cryptoRandomInt,
  maxDiceExpression,
  rollD100,
  rollDiceExpression,
  type RngFn,
} from './dice.js';

// ============================================================================
// CoC 7th Check Resolution, Luck Spend, Push Roll & Opposed Checks
// ============================================================================

export const OUTCOME_LEVEL_RANK: Readonly<Record<CheckOutcomeLevel, number>> = {
  fumble: 0,
  failure: 1,
  regular_success: 2,
  hard_success: 3,
  extreme_success: 4,
  critical: 5,
};

export function getEffectiveThreshold(targetValue: number, difficulty: CheckDifficulty): number {
  const clamped = Math.max(0, Math.trunc(targetValue));
  switch (difficulty) {
    case 'regular':
      return clamped;
    case 'hard':
      return Math.floor(clamped / 2);
    case 'extreme':
      return Math.floor(clamped / 5);
  }
}

/**
 * CoC 7th standard fumble check:
 * - targetValue < 50: 96–100 is a fumble
 * - targetValue >= 50: 100 is a fumble
 */
export function isFumbleRoll(rolledValue: number, targetValue: number): boolean {
  if (targetValue < 50) {
    return rolledValue >= 96;
  }
  return rolledValue === 100;
}

/**
 * Evaluates the intrinsic CoC 7th outcome level of a 1D100 roll against a target value.
 */
export function evaluateOutcomeLevel(rolledValue: number, targetValue: number): CheckOutcomeLevel {
  if (rolledValue === 1) {
    return 'critical';
  }
  if (isFumbleRoll(rolledValue, targetValue)) {
    return 'fumble';
  }
  if (targetValue <= 0) {
    return 'failure';
  }
  if (rolledValue <= Math.floor(targetValue / 5)) {
    return 'extreme_success';
  }
  if (rolledValue <= Math.floor(targetValue / 2)) {
    return 'hard_success';
  }
  if (rolledValue <= targetValue) {
    return 'regular_success';
  }
  return 'failure';
}

export function doesOutcomeMeetDifficulty(
  level: CheckOutcomeLevel,
  difficulty: CheckDifficulty
): boolean {
  switch (difficulty) {
    case 'regular':
      return (
        level === 'critical' ||
        level === 'extreme_success' ||
        level === 'hard_success' ||
        level === 'regular_success'
      );
    case 'hard':
      return level === 'critical' || level === 'extreme_success' || level === 'hard_success';
    case 'extreme':
      return level === 'critical' || level === 'extreme_success';
  }
}

export function isSecretCheck(request: Pick<CheckRequest, 'visibility'>): boolean {
  return request.visibility === 'secret';
}

export interface PerformCheckOptions {
  rng?: RngFn;
  now?: () => string;
  /** Optional extra penalty/bonus dice beyond the 0..2 schema range (e.g. from stacked rule hooks). */
  extraBonusDice?: number;
  extraPenaltyDice?: number;
  /** Optional SAN mitigation multiplier (0..1) applied if request.kind === 'san'. */
  sanMitigationFactor?: number;
}

export interface OpposedParticipant {
  actorId: string;
  actorName: string;
  skillName: string;
  targetValue: number;
  bonusDice?: number;
  penaltyDice?: number;
}

export interface OpposedCheckResolution {
  actorRoll: number;
  actorOutcome: CheckOutcomeLevel;
  opponentRoll: number;
  opponentOutcome: CheckOutcomeLevel;
  winner: 'actor' | 'opponent' | 'tie';
}

/**
 * Compares two CoC 7th check outcomes in an opposed roll:
 * 1. If neither succeeds, result is 'tie'.
 * 2. Higher success tier wins (Critical > Extreme > Hard > Regular > Failure/Fumble).
 * 3. On equal success tier, the participant with the higher skill/attribute value wins.
 * 4. If both tier and skill value are equal, result is 'tie'.
 */
export function compareOpposedOutcomes(
  actorOutcome: CheckOutcomeLevel,
  actorTarget: number,
  opponentOutcome: CheckOutcomeLevel,
  opponentTarget: number
): 'actor' | 'opponent' | 'tie' {
  const actorSucceeded = OUTCOME_LEVEL_RANK[actorOutcome] >= OUTCOME_LEVEL_RANK.regular_success;
  const opponentSucceeded = OUTCOME_LEVEL_RANK[opponentOutcome] >= OUTCOME_LEVEL_RANK.regular_success;

  if (!actorSucceeded && !opponentSucceeded) {
    return 'tie';
  }
  if (actorSucceeded && !opponentSucceeded) {
    return 'actor';
  }
  if (!actorSucceeded && opponentSucceeded) {
    return 'opponent';
  }

  const actorRank = OUTCOME_LEVEL_RANK[actorOutcome];
  const opponentRank = OUTCOME_LEVEL_RANK[opponentOutcome];
  if (actorRank > opponentRank) {
    return 'actor';
  }
  if (opponentRank > actorRank) {
    return 'opponent';
  }

  if (actorTarget > opponentTarget) {
    return 'actor';
  }
  if (opponentTarget > actorTarget) {
    return 'opponent';
  }

  return 'tie';
}

export function resolveOpposedCheck(
  actor: OpposedParticipant,
  opponent: OpposedParticipant,
  options: { rng?: RngFn } = {}
): OpposedCheckResolution {
  const rng = options.rng ?? cryptoRandomInt;
  const actorD100 = rollD100({
    bonusDice: actor.bonusDice ?? 0,
    penaltyDice: actor.penaltyDice ?? 0,
    rng,
  });
  const opponentD100 = rollD100({
    bonusDice: opponent.bonusDice ?? 0,
    penaltyDice: opponent.penaltyDice ?? 0,
    rng,
  });

  const actorOutcome = evaluateOutcomeLevel(actorD100.rolledValue, actor.targetValue);
  const opponentOutcome = evaluateOutcomeLevel(opponentD100.rolledValue, opponent.targetValue);
  const winner = compareOpposedOutcomes(
    actorOutcome,
    actor.targetValue,
    opponentOutcome,
    opponent.targetValue
  );

  return {
    actorRoll: actorD100.rolledValue,
    actorOutcome,
    opponentRoll: opponentD100.rolledValue,
    opponentOutcome,
    winner,
  };
}

/**
 * Executes any CoC 7th check request (skill, attribute, luck, san, opposed, damage, custom_dice).
 */
export function performCheck(
  request: CheckRequest,
  options: PerformCheckOptions = {}
): CheckResult {
  const rng = options.rng ?? cryptoRandomInt;
  const timestamp = (options.now ?? (() => new Date().toISOString()))();

  if (request.kind === 'damage' || request.kind === 'custom_dice') {
    const formula = request.diceFormula ?? '1D6';
    const rolled = rollDiceExpression(formula, rng);
    return {
      checkId: request.checkId,
      request,
      rolledValue: rolled.total,
      diceDetail: {
        rawRolls: rolled.rawRolls,
        formula: rolled.formula,
      },
      effectiveThreshold: request.targetValue,
      success: true,
      outcomeLevel: 'regular_success',
      luckSpent: 0,
      isPushed: request.isPushed,
      timestamp,
    };
  }

  const totalBonus = (request.bonusDice ?? 0) + (options.extraBonusDice ?? 0);
  const totalPenalty = (request.penaltyDice ?? 0) + (options.extraPenaltyDice ?? 0);

  const d100 = rollD100({
    bonusDice: totalBonus,
    penaltyDice: totalPenalty,
    rng,
  });

  const effectiveThreshold = getEffectiveThreshold(request.targetValue, request.difficulty);
  const outcomeLevel = evaluateOutcomeLevel(d100.rolledValue, request.targetValue);
  let success = doesOutcomeMeetDifficulty(outcomeLevel, request.difficulty);

  let opposedResult: CheckResult['opposedResult'];
  if (request.kind === 'opposed' && request.opposedBy) {
    const oppD100 = rollD100({ rng });
    const opponentOutcome = evaluateOutcomeLevel(oppD100.rolledValue, request.opposedBy.targetValue);
    const winner = compareOpposedOutcomes(
      outcomeLevel,
      request.targetValue,
      opponentOutcome,
      request.opposedBy.targetValue
    );
    opposedResult = {
      opponentRoll: oppD100.rolledValue,
      opponentOutcome,
      winner,
    };
    success = winner === 'actor';
  }

  let sanLost: number | undefined;
  if (request.kind === 'san') {
    const onSuccessFormula = request.sanLossOnSuccess ?? '0';
    const onFailureFormula = request.sanLossOnFailure ?? '1D4';
    let rawLoss: number;
    if (outcomeLevel === 'fumble') {
      rawLoss = Math.max(0, maxDiceExpression(onFailureFormula));
    } else if (success) {
      rawLoss = Math.max(0, rollDiceExpression(onSuccessFormula, rng).total);
    } else {
      rawLoss = Math.max(0, rollDiceExpression(onFailureFormula, rng).total);
    }
    const factor = Math.max(0, Math.min(1, options.sanMitigationFactor ?? 1));
    sanLost = factor < 1 ? Math.floor(rawLoss * factor) : rawLoss;
  }

  return {
    checkId: request.checkId,
    request,
    rolledValue: d100.rolledValue,
    diceDetail: {
      unitsDie: d100.unitsDie,
      tensDice: d100.tensDice,
      chosenTens: d100.chosenTens,
    },
    effectiveThreshold,
    success,
    outcomeLevel,
    luckSpent: 0,
    isPushed: request.isPushed,
    ...(sanLost !== undefined ? { sanLost } : {}),
    ...(opposedResult ? { opposedResult } : {}),
    timestamp,
  };
}

/**
 * Calculates the exact Luck cost required to turn a failed roll into a success at the target difficulty.
 * Returns null if the roll already succeeded, is a fumble, or cannot reach threshold (>= 1).
 */
export function computeLuckCostForSuccess(
  rolledValue: number,
  targetValue: number,
  difficulty: CheckDifficulty = 'regular'
): number | null {
  if (isFumbleRoll(rolledValue, targetValue)) {
    return null;
  }
  const threshold = getEffectiveThreshold(targetValue, difficulty);
  if (threshold < 1) {
    return null;
  }
  if (rolledValue <= threshold) {
    return null;
  }
  return rolledValue - threshold;
}

export type LuckSpendResolution =
  | {
      ok: true;
      result: CheckResult;
      luckSpent: number;
      remainingLuck: number;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Applies CoC 7th Luck spending to a failed check result.
 * Strictly forbidden on:
 * - Fumbles
 * - Luck rolls, SAN rolls, Damage rolls, Custom dice rolls
 * - Checks explicitly marked `canSpendLuck: false`
 * - Cannot reduce a roll to a Critical (01) via Luck
 */
export function applyLuckToCheck(
  previousResult: CheckResult,
  currentLuck: number,
  luckAmount?: number,
  options: { now?: () => string } = {}
): LuckSpendResolution {
  const { request } = previousResult;

  if (previousResult.isPushed || request.isPushed) {
    return { ok: false, error: '孤注一掷后不能再消费幸运。' };
  }
  if (request.kind === 'luck') {
    return { ok: false, error: '幸运检定不允许消耗幸运值买成功。' };
  }
  if (request.kind === 'san') {
    return { ok: false, error: '理智（SAN）检定不允许消耗幸运值买成功。' };
  }
  if (request.kind === 'damage' || request.kind === 'custom_dice') {
    return { ok: false, error: '伤害/自定义掷骰不允许消耗幸运值。' };
  }
  if (!request.canSpendLuck) {
    return { ok: false, error: '该检定规则禁止消耗幸运值。' };
  }
  if (previousResult.outcomeLevel === 'fumble') {
    return { ok: false, error: '大失败结果不可通过消耗幸运值挽回。' };
  }

  const requiredForDifficulty = previousResult.rolledValue - previousResult.effectiveThreshold;
  if (previousResult.effectiveThreshold < 1) {
    return { ok: false, error: '当前难度阈值低于 1，无法通过幸运值达成成功。' };
  }

  const spend = luckAmount ?? requiredForDifficulty;
  if (!Number.isInteger(spend) || spend <= 0) {
    return { ok: false, error: '检定已达成目标或消耗幸运值无效（须为正整数）。' };
  }
  if (spend > currentLuck) {
    return {
      ok: false,
      error: `当前幸运值不足（需要 ${spend} 点，当前仅剩 ${currentLuck} 点）。`,
    };
  }

  const adjustedRoll = previousResult.rolledValue - spend;
  if (adjustedRoll < 1) {
    return { ok: false, error: '消耗幸运值不能将掷骰点数降至 1 以下。' };
  }
  if (adjustedRoll > previousResult.effectiveThreshold) {
    return {
      ok: false,
      error: `消耗 ${spend} 点幸运后点数为 ${adjustedRoll}，仍未达到目标阈值 ${previousResult.effectiveThreshold}。`,
    };
  }

  // CoC 7th rule: Luck can buy Regular/Hard/Extreme success, never a Critical (01).
  let newOutcome = evaluateOutcomeLevel(adjustedRoll, request.targetValue);
  if (newOutcome === 'critical') {
    newOutcome = 'extreme_success';
  }
  let success = doesOutcomeMeetDifficulty(newOutcome, request.difficulty);

  let opposedResult = previousResult.opposedResult;
  if (request.kind === 'opposed' && request.opposedBy && previousResult.opposedResult) {
    const winner = compareOpposedOutcomes(
      newOutcome,
      request.targetValue,
      previousResult.opposedResult.opponentOutcome,
      request.opposedBy.targetValue
    );
    opposedResult = {
      ...previousResult.opposedResult,
      winner,
    };
    success = winner === 'actor';
  }

  const updatedResult: CheckResult = {
    ...previousResult,
    rolledValue: adjustedRoll,
    outcomeLevel: newOutcome,
    success,
    luckSpent: previousResult.luckSpent + spend,
    ...(opposedResult ? { opposedResult } : {}),
    timestamp: (options.now ?? (() => new Date().toISOString()))(),
  };

  return {
    ok: true,
    result: updatedResult,
    luckSpent: spend,
    remainingLuck: currentLuck - spend,
  };
}

export type PushRollResolution =
  | { ok: true; result: CheckResult }
  | { ok: false; error: string };

/**
 * Executes a CoC 7th Push Roll (孤注一掷).
 * Forbidden if the previous roll succeeded, was already pushed, is not pushable,
 * or is a Luck / SAN / damage / custom dice roll.
 */
export function performPushRoll(
  previousResult: CheckResult,
  options: PerformCheckOptions & { pushJustification?: string } = {}
): PushRollResolution {
  const { request } = previousResult;

  if (previousResult.outcomeLevel === 'fumble') {
    return { ok: false, error: '大失败不可孤注一掷。' };
  }
  if (previousResult.success) {
    return { ok: false, error: '检定已经成功，无需孤注一掷。' };
  }
  if (previousResult.isPushed || request.isPushed) {
    return { ok: false, error: '同一检定只能孤注一掷一次。' };
  }
  if (!request.pushable) {
    return { ok: false, error: '该检定类型（如战斗、闪避或特殊检定）不允许孤注一掷。' };
  }
  if (
    request.kind === 'luck' ||
    request.kind === 'san' ||
    request.kind === 'damage' ||
    request.kind === 'custom_dice'
  ) {
    return { ok: false, error: `${request.kind} 检定不允许孤注一掷。` };
  }

  const pushedRequest: CheckRequest = {
    ...request,
    isPushed: true,
    pushable: false,
    reason: options.pushJustification
      ? `${request.reason}（孤注一掷：${options.pushJustification}）`
      : `${request.reason}（孤注一掷）`,
  };

  const result = performCheck(pushedRequest, options);
  return { ok: true, result };
}
