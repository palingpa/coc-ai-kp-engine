import type { InvestigatorSheet } from '@coc-kp/shared';
import {
  cryptoRandomInt,
  maxDiceExpression,
  rollDiceExpression,
  type RngFn,
} from './dice.js';
import { performCheck } from './checks.js';

// ============================================================================
// CoC 7th Combat, Damage, Armor Penetration, Major Wound & Dying Resolution
// ============================================================================

export interface DamageInput {
  /** Direct flat damage amount (if provided, takes precedence over formula). */
  amount?: number;
  /** Dice formula such as '1D10', '1D6+2'. */
  formula?: string;
  /** Optional melee damage bonus string (e.g. '+1D4', '-1', '0'). */
  damageBonus?: string;
  /** Weapon tags such as ['enchanted', 'firearm', 'impaling']. */
  weaponTags?: string[];
  /** Armor points ignored by penetration. */
  armorPiercing?: number;
  /** Completely ignores target armor (e.g. enchanted weapon bypassing magical ward). */
  ignoreArmor?: boolean;
  /** Extreme success impale: adds maximum weapon dice + bonus roll. */
  impale?: boolean;
  /** Override target armor value instead of reading investigator.armor. */
  targetArmorOverride?: number;
  /** Optional armor tags on target (e.g. ['flesh_ward']). */
  targetArmorTags?: string[];
  /** If target requires specific weapon tags to take full damage (e.g. ['enchanted']). */
  requiredWeaponTags?: string[];
  /** Multiplier applied when requiredWeaponTags are NOT satisfied (e.g. 0 = immune, 0.5 = half). */
  nonMatchingDamageMultiplier?: number;
  /** If target armor tag is bypassed when weapon has bypassWeaponTag (e.g. 'enchanted' bypasses 'flesh_ward'). */
  armorBypassRule?: {
    targetArmorTag: string;
    requiredWeaponTag: string;
  };
}

export interface DamageResolution {
  investigator: InvestigatorSheet;
  rawDamage: number;
  damageAfterResistance: number;
  resistanceApplied: boolean;
  effectiveArmor: number;
  armorBlocked: number;
  armorBypassed: boolean;
  finalDamage: number;
  hpBefore: number;
  hpAfter: number;
  majorWoundThreshold: number;
  triggeredMajorWound: boolean;
  triggeredUnconscious: boolean;
  triggeredDying: boolean;
  triggeredInstantDeath: boolean;
  requiresConRollForConsciousness: boolean;
  notes: string[];
}

export interface DyingCheckResolution {
  investigator: InvestigatorSheet;
  rolledValue: number;
  targetCon: number;
  survivedRound: boolean;
  died: boolean;
}

/**
 * Computes CoC 7th Major Wound threshold: floor(hpMax / 2), minimum 1.
 */
export function getMajorWoundThreshold(hpMax: number): number {
  return Math.max(1, Math.floor(hpMax / 2));
}

/**
 * Applies damage to an investigator immutably, computing armor, penetration,
 * weapon-tag resistance/bypass, Major Wound, Unconsciousness, Dying, and Instant Death.
 */
export function applyDamage(
  investigator: InvestigatorSheet,
  input: DamageInput,
  options: { rng?: RngFn } = {}
): DamageResolution {
  const rng = options.rng ?? cryptoRandomInt;
  const notes: string[] = [];

  let rawDamage = 0;
  if (typeof input.amount === 'number') {
    rawDamage = Math.max(0, Math.trunc(input.amount));
  } else {
    const formula = input.formula ?? '1D4';
    const rolled = rollDiceExpression(formula, rng);
    rawDamage = rolled.total;
    if (input.impale) {
      const maxVal = maxDiceExpression(formula);
      rawDamage += maxVal;
      notes.push(`贯穿极难伤害（附加武器最大骰值 +${maxVal}）`);
    }
    if (input.damageBonus && input.damageBonus !== '0') {
      const dbRoll = rollDiceExpression(input.damageBonus, rng);
      rawDamage += dbRoll.total;
    }
    rawDamage = Math.max(0, rawDamage);
  }

  const weaponTags = new Set(input.weaponTags ?? []);
  const targetArmorTags = new Set(input.targetArmorTags ?? []);

  let resistanceApplied = false;
  let damageAfterResistance = rawDamage;
  if (input.requiredWeaponTags && input.requiredWeaponTags.length > 0) {
    const hasRequired = input.requiredWeaponTags.some((tag) => weaponTags.has(tag));
    if (!hasRequired) {
      const mult = Math.max(0, input.nonMatchingDamageMultiplier ?? 0);
      damageAfterResistance = Math.floor(rawDamage * mult);
      resistanceApplied = true;
      notes.push(
        `目标对非 [${input.requiredWeaponTags.join('/')}] 武器具有抗性，伤害系数 ×${mult}`
      );
    }
  }

  let armorBypassed = Boolean(input.ignoreArmor);
  if (
    !armorBypassed &&
    input.armorBypassRule &&
    targetArmorTags.has(input.armorBypassRule.targetArmorTag) &&
    weaponTags.has(input.armorBypassRule.requiredWeaponTag)
  ) {
    armorBypassed = true;
    notes.push(
      `武器标签 [${input.armorBypassRule.requiredWeaponTag}] 穿透了 [${input.armorBypassRule.targetArmorTag}] 护甲`
    );
  }

  const baseArmor = Math.max(0, input.targetArmorOverride ?? investigator.armor ?? 0);
  const effectiveArmor = armorBypassed
    ? 0
    : Math.max(0, baseArmor - Math.max(0, Math.trunc(input.armorPiercing ?? 0)));

  const armorBlocked = Math.min(damageAfterResistance, effectiveArmor);
  const finalDamage = Math.max(0, damageAfterResistance - effectiveArmor);

  const hpBefore = investigator.derived.hp;
  const hpMax = investigator.derived.hpMax;
  const hpAfter = Math.max(0, hpBefore - finalDamage);

  const majorWoundThreshold = getMajorWoundThreshold(hpMax);
  const triggeredMajorWound = finalDamage >= majorWoundThreshold;
  const triggeredInstantDeath = finalDamage >= hpMax;

  const nextCondition = { ...investigator.condition };

  if (triggeredMajorWound) {
    nextCondition.majorWound = true;
    notes.push(`单次伤害 ${finalDamage} >= 重伤线 ${majorWoundThreshold}，陷入重伤`);
  }

  let triggeredUnconscious = false;
  let triggeredDying = false;
  let requiresConRollForConsciousness = false;

  if (triggeredInstantDeath) {
    nextCondition.dead = true;
    nextCondition.dying = false;
    nextCondition.unconscious = true;
    triggeredUnconscious = true;
    notes.push(`单次伤害 ${finalDamage} >= 最大生命值 ${hpMax}，触发即死判定`);
  } else if (hpAfter === 0) {
    nextCondition.unconscious = true;
    triggeredUnconscious = true;
    if (nextCondition.majorWound) {
      nextCondition.dying = true;
      triggeredDying = true;
      notes.push('重伤状态下 HP 归零，进入濒死状态（每轮需进行 CON 检定）');
    } else {
      notes.push('HP 归零，陷入昏迷（非重伤，未进入濒死）');
    }
  } else if (triggeredMajorWound) {
    requiresConRollForConsciousness = true;
    notes.push('遭受重伤，须立刻进行一次体质（CON）检定，失败将陷入昏迷');
  }

  const updated: InvestigatorSheet = {
    ...investigator,
    derived: {
      ...investigator.derived,
      hp: hpAfter,
    },
    condition: nextCondition,
  };

  return {
    investigator: updated,
    rawDamage,
    damageAfterResistance,
    resistanceApplied,
    effectiveArmor,
    armorBlocked,
    armorBypassed,
    finalDamage,
    hpBefore,
    hpAfter,
    majorWoundThreshold,
    triggeredMajorWound,
    triggeredUnconscious,
    triggeredDying,
    triggeredInstantDeath,
    requiresConRollForConsciousness,
    notes,
  };
}

/**
 * Resolves a CoC 7th Dying CON check at the end of a round when `condition.dying === true`.
 * Failure results in death (caller/state engine may still run `on_player_death` interceptors).
 */
export function resolveDyingConCheck(
  investigator: InvestigatorSheet,
  options: { rng?: RngFn; now?: () => string } = {}
): DyingCheckResolution {
  const conTarget = investigator.attributes.CON;
  const check = performCheck(
    {
      checkId: `dying_con_${Date.now()}`,
      actorId: investigator.id,
      actorName: investigator.name,
      kind: 'attribute',
      skillId: 'CON',
      skillName: '体质（濒死检定）',
      targetValue: conTarget,
      difficulty: 'regular',
      bonusDice: 0,
      penaltyDice: 0,
      visibility: 'public',
      pushable: false,
      canSpendLuck: false,
      isPushed: false,
      reason: '濒死状态每轮体质检定',
    },
    options
  );

  const survivedRound = check.success;
  const updated: InvestigatorSheet = {
    ...investigator,
    condition: {
      ...investigator.condition,
      dead: survivedRound ? investigator.condition.dead : true,
      dying: survivedRound ? investigator.condition.dying : false,
    },
  };

  return {
    investigator: updated,
    rolledValue: check.rolledValue,
    targetCon: conTarget,
    survivedRound,
    died: !survivedRound,
  };
}
