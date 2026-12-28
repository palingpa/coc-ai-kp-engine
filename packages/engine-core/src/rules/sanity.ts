import type { CheckResult, InvestigatorSheet } from '@coc-kp/shared';
import {
  cryptoRandomInt,
  maxDiceExpression,
  rollDiceExpression,
  type RngFn,
} from './dice.js';
import { performCheck } from './checks.js';

// ============================================================================
// CoC 7th Sanity Checks, Insanity States & 10-Item Bout of Madness Tables
// ============================================================================

export interface MadnessSymptomEntry {
  roll: number;
  id: string;
  titleZh: string;
  titleEn: string;
  description: string;
}

/** Standard CoC 7th Edition Bout of Madness — Real-Time (1D10) */
export const BOUT_OF_MADNESS_REALTIME: readonly MadnessSymptomEntry[] = [
  {
    roll: 1,
    id: 'amnesia',
    titleZh: '失忆',
    titleEn: 'Amnesia',
    description: '调查员会发现自己只记得最后身处的安全地点，却没有任何来到这里的记忆。',
  },
  {
    roll: 2,
    id: 'psychosomatic_disability',
    titleZh: '假性残疾',
    titleEn: 'Psychosomatic Disability',
    description: '调查员陷入心理性的失明、失聪或躯体缺失感之中。',
  },
  {
    roll: 3,
    id: 'violence',
    titleZh: '暴力倾向',
    titleEn: 'Violence',
    description: '调查员沉浸于狂暴情绪，不分敌我地攻击周围的人与物。',
  },
  {
    roll: 4,
    id: 'paranoia',
    titleZh: '偏执',
    titleEn: 'Paranoia',
    description: '调查员陷入严重妄想，认为所有人都在密谋加害或监视自己，无人可信。',
  },
  {
    roll: 5,
    id: 'significant_person',
    titleZh: '重要之人',
    titleEn: 'Significant Person',
    description: '调查员将现场某人错认为自己背景故事中的重要之人，并按对应关系采取行动。',
  },
  {
    roll: 6,
    id: 'faint',
    titleZh: '昏厥',
    titleEn: 'Faint',
    description: '调查员当场昏倒，在发作持续期间失去意识。',
  },
  {
    roll: 7,
    id: 'flee_in_panic',
    titleZh: '逃避行为',
    titleEn: 'Flee in Panic',
    description: '调查员不顾一切地用尽办法远离当前恐怖源与现场。',
  },
  {
    roll: 8,
    id: 'physical_hysterics',
    titleZh: '竭斯底里或情绪爆发',
    titleEn: 'Physical Hysterics or Emotional Outburst',
    description: '调查员陷入无法自控的大笑、痛哭、尖叫或剧烈颤抖，难以正常行动。',
  },
  {
    roll: 9,
    id: 'phobia',
    titleZh: '恐惧症状',
    titleEn: 'Phobia',
    description: '调查员获得一项新的非理性恐惧症，面对相关事物时所有检定附加惩罚骰。',
  },
  {
    roll: 10,
    id: 'mania',
    titleZh: '狂躁症状',
    titleEn: 'Mania',
    description: '调查员获得一项新的强迫或狂躁症状，在发作期执拗地沉溺于该行为。',
  },
] as const;

/** Standard CoC 7th Edition Bout of Madness — Summary (1D10) */
export const BOUT_OF_MADNESS_SUMMARY: readonly MadnessSymptomEntry[] = [
  {
    roll: 1,
    id: 'summary_amnesia',
    titleZh: '失忆',
    titleEn: 'Amnesia',
    description: '调查员清醒后身处陌生之处，完全遗忘了此前数小时内发生的事情。',
  },
  {
    roll: 2,
    id: 'summary_robbed',
    titleZh: '被劫掠',
    titleEn: 'Robbed',
    description: '调查员恢复神智时未受致命伤，但随身财物或某件重要物品不知去向。',
  },
  {
    roll: 3,
    id: 'summary_battered',
    titleZh: '遍体鳞伤',
    titleEn: 'Battered',
    description: '调查员醒来时浑身淤青擦伤，生命值降至此前的一半，却记不清与谁起过冲突。',
  },
  {
    roll: 4,
    id: 'summary_violence',
    titleZh: '暴力行为',
    titleEn: 'Violence',
    description: '调查员在发狂期间酿成了血腥或破坏性的暴力后果，清醒时仍残存痕迹。',
  },
  {
    roll: 5,
    id: 'summary_ideology',
    titleZh: '思想与信念扭曲',
    titleEn: 'Ideology / Beliefs',
    description: '调查员的某条核心信念变得极端偏执，并以此主导了失控期间的言行。',
  },
  {
    roll: 6,
    id: 'summary_significant_person',
    titleZh: '重要之人',
    titleEn: 'Significant Person',
    description: '调查员清醒时发现自己正守在某位重要之人身边或刚对其做出极端举动。',
  },
  {
    roll: 7,
    id: 'summary_institutionalized',
    titleZh: '被收容或拘留',
    titleEn: 'Institutionalized',
    description: '调查员清醒时已身处精神病院、诊所或派出所拘留室，需设法脱身。',
  },
  {
    roll: 8,
    id: 'summary_flee_in_panic',
    titleZh: '逃避行为',
    titleEn: 'Flee in Panic',
    description: '调查员清醒时已逃出很远，身处郊外、车站或另一片陌生的街区。',
  },
  {
    roll: 9,
    id: 'summary_phobia',
    titleZh: '恐惧症状',
    titleEn: 'Phobia',
    description: '调查员获得了一项挥之不去的恐惧症，并在恢复意识前做出了相应的防御举动。',
  },
  {
    roll: 10,
    id: 'summary_mania',
    titleZh: '狂躁症状',
    titleEn: 'Mania',
    description: '调查员获得了一项新的狂躁症，并在失控期间沉浸于相关执念之中。',
  },
] as const;

export interface BoutOfMadnessResult {
  mode: 'realtime' | 'summary';
  symptom: MadnessSymptomEntry;
  durationValue: number;
  durationUnit: 'rounds' | 'hours';
}

export function rollBoutOfMadness(
  mode: 'realtime' | 'summary' = 'realtime',
  rng: RngFn = cryptoRandomInt
): BoutOfMadnessResult {
  const table = mode === 'realtime' ? BOUT_OF_MADNESS_REALTIME : BOUT_OF_MADNESS_SUMMARY;
  const idx = rng(1, 10) - 1;
  const durationValue = rng(1, 10);
  return {
    mode,
    symptom: table[idx]!,
    durationValue,
    durationUnit: mode === 'realtime' ? 'rounds' : 'hours',
  };
}

export interface SanCheckInput {
  checkId?: string;
  lossOnSuccess: string;
  lossOnFailure: string;
  reason: string;
  /** Optional elastic mitigation coefficient from module rules (0..1, default 1.0). */
  mitigationFactor?: number;
  bonusDice?: number;
  penaltyDice?: number;
  visibility?: 'public' | 'secret';
  boutMode?: 'realtime' | 'summary';
  /** Automatically perform INT check when single loss >= 5 (default true). */
  autoIntRoll?: boolean;
}

export interface SanCheckResolution {
  investigator: InvestigatorSheet;
  sanCheckResult: CheckResult;
  rawSanLost: number;
  mitigationFactor: number;
  finalSanLost: number;
  sanBefore: number;
  sanAfter: number;
  dailySanLossAfter: number;
  indefiniteThreshold: number;
  triggeredInsanity: 'none' | 'temporary' | 'indefinite' | 'permanent';
  intCheckResult?: CheckResult;
  boutOfMadness?: BoutOfMadnessResult;
}

/**
 * Resolves a complete CoC 7th Sanity check:
 * - Rolls 1D100 vs current SAN (fumble inflicts maximum lossOnFailure)
 * - Applies optional module-configured elastic SAN mitigation factor
 * - Evaluates Permanent (SAN <= 0), Indefinite (daily loss >= 20% of sanStartOfDay),
 *   and Temporary (single loss >= 5 + successful INT check -> Bout of Madness)
 */
export function resolveSanCheck(
  investigator: InvestigatorSheet,
  input: SanCheckInput,
  options: { rng?: RngFn; now?: () => string } = {}
): SanCheckResolution {
  const rng = options.rng ?? cryptoRandomInt;
  const now = options.now ?? (() => new Date().toISOString());
  const mitigationFactor = Math.max(0, Math.min(1, input.mitigationFactor ?? 1));

  const checkId = input.checkId ?? `san_${Date.now()}`;
  const sanBefore = investigator.derived.san;

  const baseCheck = performCheck(
    {
      checkId,
      actorId: investigator.id,
      actorName: investigator.name,
      kind: 'san',
      skillId: 'SAN',
      skillName: '理智检定',
      targetValue: sanBefore,
      difficulty: 'regular',
      bonusDice: input.bonusDice ?? 0,
      penaltyDice: input.penaltyDice ?? 0,
      visibility: input.visibility ?? 'public',
      pushable: false,
      canSpendLuck: false,
      isPushed: false,
      reason: input.reason,
      sanLossOnSuccess: input.lossOnSuccess,
      sanLossOnFailure: input.lossOnFailure,
    },
    { rng, now, sanMitigationFactor: 1 }
  );

  // Determine exact raw loss (fumble uses max possible of lossOnFailure; performCheck already rolled it)
  let rawSanLost: number;
  if (baseCheck.sanLost !== undefined) {
    rawSanLost = baseCheck.sanLost;
  } else if (baseCheck.outcomeLevel === 'fumble') {
    rawSanLost = Math.max(0, maxDiceExpression(input.lossOnFailure));
  } else if (baseCheck.success) {
    rawSanLost = Math.max(0, rollDiceExpression(input.lossOnSuccess, rng).total);
  } else {
    rawSanLost = Math.max(0, rollDiceExpression(input.lossOnFailure, rng).total);
  }

  const finalSanLost = mitigationFactor < 1 ? Math.floor(rawSanLost * mitigationFactor) : rawSanLost;
  const sanAfter = Math.max(0, sanBefore - finalSanLost);
  const dailySanLossAfter = investigator.condition.dailySanLoss + finalSanLost;

  // CoC 7th indefinite insanity threshold: losing >= 1/5 (20%) of start-of-day SAN in one day
  const startOfDay = investigator.derived.sanStartOfDay;
  const indefiniteThreshold = Math.max(1, Math.floor(startOfDay / 5));

  const nextCondition = {
    ...investigator.condition,
    dailySanLoss: dailySanLossAfter,
  };

  let triggeredInsanity: 'none' | 'temporary' | 'indefinite' | 'permanent' = 'none';
  let intCheckResult: CheckResult | undefined;
  let boutOfMadness: BoutOfMadnessResult | undefined;

  if (sanAfter <= 0) {
    triggeredInsanity = 'permanent';
    nextCondition.insanityState = 'permanent';
  } else if (dailySanLossAfter >= indefiniteThreshold && finalSanLost > 0) {
    triggeredInsanity = 'indefinite';
    nextCondition.insanityState = 'indefinite';
    boutOfMadness = rollBoutOfMadness(input.boutMode ?? 'realtime', rng);
    if (boutOfMadness.durationUnit === 'rounds') {
      nextCondition.temporaryInsanityRemainingRounds = boutOfMadness.durationValue;
    }
  } else if (finalSanLost >= 5 && (input.autoIntRoll ?? true)) {
    // CoC 7th: single loss >= 5 triggers INT check; SUCCESS means investigator comprehends horror -> Temporary Insanity!
    intCheckResult = performCheck(
      {
        checkId: `${checkId}_int`,
        actorId: investigator.id,
        actorName: investigator.name,
        kind: 'attribute',
        skillId: 'INT',
        skillName: '智力（临时疯狂判定）',
        targetValue: investigator.attributes.INT,
        difficulty: 'regular',
        bonusDice: 0,
        penaltyDice: 0,
        visibility: input.visibility ?? 'public',
        pushable: false,
        canSpendLuck: false,
        isPushed: false,
        reason: `单次损失 ${finalSanLost} 点理智，判定是否理解恐怖并陷入临时疯狂`,
      },
      { rng, now }
    );

    if (intCheckResult.success) {
      triggeredInsanity = 'temporary';
      nextCondition.insanityState = 'bout_of_madness';
      boutOfMadness = rollBoutOfMadness(input.boutMode ?? 'realtime', rng);
      if (boutOfMadness.durationUnit === 'rounds') {
        nextCondition.temporaryInsanityRemainingRounds = boutOfMadness.durationValue;
      }
    }
  }

  const finalCheckResult: CheckResult = {
    ...baseCheck,
    sanLost: finalSanLost,
    triggeredInsanity,
  };

  const updatedInvestigator: InvestigatorSheet = {
    ...investigator,
    derived: {
      ...investigator.derived,
      san: sanAfter,
    },
    condition: nextCondition,
  };

  return {
    investigator: updatedInvestigator,
    sanCheckResult: finalCheckResult,
    rawSanLost,
    mitigationFactor,
    finalSanLost,
    sanBefore,
    sanAfter,
    dailySanLossAfter,
    indefiniteThreshold,
    triggeredInsanity,
    ...(intCheckResult ? { intCheckResult } : {}),
    ...(boutOfMadness ? { boutOfMadness } : {}),
  };
}

/**
 * Resets the investigator's start-of-day SAN baseline and daily loss counter at day rollover.
 */
export function resetDailySanTracker(investigator: InvestigatorSheet): InvestigatorSheet {
  return {
    ...investigator,
    derived: {
      ...investigator.derived,
      sanStartOfDay: investigator.derived.san,
    },
    condition: {
      ...investigator.condition,
      dailySanLoss: 0,
    },
  };
}
