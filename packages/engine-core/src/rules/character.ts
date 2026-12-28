import { randomUUID } from 'node:crypto';
import {
  buildBaseSkills,
  CharacterCreationDraftSchema,
  COC7_OCCUPATION_MAP,
  COC7_SKILL_MAP,
  computeInitialDerivedStats,
  computeInterestPoints,
  computeOccupationPoints,
  InvestigatorSheetSchema,
  type Attributes,
  type CharacterCreationDraft,
  type DerivedStats,
  type InventoryItem,
  type InvestigatorSheet,
} from '@coc-kp/shared';
import {
  cryptoRandomInt,
  rollDiceExpression,
  type DiceRollResult,
  type RngFn,
} from './dice.js';

// ============================================================================
// CoC 7th Investigator Creation, Validation, Builder & JSON Export/Import
// ============================================================================

export interface RolledAttributesResult {
  attributes: Attributes;
  luck: number;
  rolls: Record<keyof Attributes | 'LUCK', DiceRollResult>;
  totalWithoutLuck: number;
  totalWithLuck: number;
}

/**
 * Rolls standard CoC 7th investigator attributes using CSPRNG:
 * - STR, CON, DEX, APP, POW, LUCK: 3D6 * 5
 * - SIZ, INT, EDU: (2D6 + 6) * 5
 */
export function rollInvestigatorAttributes(
  options: { rng?: RngFn } = {}
): RolledAttributesResult {
  const rng = options.rng ?? cryptoRandomInt;

  const strRoll = rollDiceExpression('3d6*5', rng);
  const conRoll = rollDiceExpression('3d6*5', rng);
  const sizRoll = rollDiceExpression('(2d6+6)*5', rng);
  const dexRoll = rollDiceExpression('3d6*5', rng);
  const appRoll = rollDiceExpression('3d6*5', rng);
  const intRoll = rollDiceExpression('(2d6+6)*5', rng);
  const powRoll = rollDiceExpression('3d6*5', rng);
  const eduRoll = rollDiceExpression('(2d6+6)*5', rng);
  const luckRoll = rollDiceExpression('3d6*5', rng);

  const attributes: Attributes = {
    STR: strRoll.total,
    CON: conRoll.total,
    SIZ: sizRoll.total,
    DEX: dexRoll.total,
    APP: appRoll.total,
    INT: intRoll.total,
    POW: powRoll.total,
    EDU: eduRoll.total,
  };

  const totalWithoutLuck =
    attributes.STR +
    attributes.CON +
    attributes.SIZ +
    attributes.DEX +
    attributes.APP +
    attributes.INT +
    attributes.POW +
    attributes.EDU;

  return {
    attributes,
    luck: luckRoll.total,
    rolls: {
      STR: strRoll,
      CON: conRoll,
      SIZ: sizRoll,
      DEX: dexRoll,
      APP: appRoll,
      INT: intRoll,
      POW: powRoll,
      EDU: eduRoll,
      LUCK: luckRoll,
    },
    totalWithoutLuck,
    totalWithLuck: totalWithoutLuck + luckRoll.total,
  };
}

export interface CharacterValidationOptions {
  /** Maximum skill value allowed at character creation (default 99). */
  maxSkillCap?: number;
  /** Whether creditRating outside occupation's recommended range is an error (default true). */
  strictCreditRating?: boolean;
  /** Whether human attribute range (15..99) is strictly enforced (default true). */
  strictHumanAttributes?: boolean;
}

export interface CharacterValidationSummary {
  occupationName: string;
  occupationPointsBudget: number;
  occupationPointsSpent: number;
  occupationPointsRemaining: number;
  interestPointsBudget: number;
  interestPointsSpent: number;
  interestPointsRemaining: number;
  freeChoiceSlotsUsed: number;
  freeChoiceSlotsMax: number;
  computedDerived: DerivedStats;
  finalSkills: Record<string, number>;
}

export interface CharacterValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  summary?: CharacterValidationSummary;
}

/**
 * Validates a CoC 7th character creation draft against official rules:
 * - Attribute & Luck bounds
 * - Occupation template existence & occupation skill point budget
 * - Credit Rating within occupation range (counted toward occupation points without double-counting)
 * - Non-occupation skills bounded by occupation freeChoiceSlots
 * - Personal interest points <= INT * 2 (forbidden on cthulhu_mythos and credit_rating)
 * - No creation points allowed on cthulhu_mythos
 * - Final skill values <= maxSkillCap (default 99)
 */
export function validateCharacterCreationDraft(
  draftInput: CharacterCreationDraft,
  options: CharacterValidationOptions = {}
): CharacterValidationResult {
  const maxSkillCap = options.maxSkillCap ?? 99;
  const strictCreditRating = options.strictCreditRating ?? true;
  const strictHumanAttributes = options.strictHumanAttributes ?? true;

  const parsed = CharacterCreationDraftSchema.safeParse(draftInput);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'draft'}: ${i.message}`),
      warnings: [],
    };
  }

  const draft = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];

  const occupation = COC7_OCCUPATION_MAP.get(draft.occupationId);
  if (!occupation) {
    errors.push(`未知职业模板 ID: "${draft.occupationId}"`);
    return { valid: false, errors, warnings };
  }

  // Validate attributes for human investigator
  const attrEntries = Object.entries(draft.attributes) as Array<[keyof Attributes, number]>;
  for (const [key, val] of attrEntries) {
    if (strictHumanAttributes && (val < 15 || val > 99)) {
      errors.push(`属性 ${key} 数值 ${val} 超出标准人类调查员范围 [15, 99]`);
    } else if (val > 99) {
      warnings.push(`属性 ${key} 数值 ${val} 超过常规上限 99`);
    }
  }

  const baseSkills = buildBaseSkills(draft.attributes);
  const occupationPointsBudget = computeOccupationPoints(occupation, draft.attributes);
  const interestPointsBudget = computeInterestPoints(draft.attributes);

  const [crMin, crMax] = occupation.creditRatingRange;
  if (draft.creditRating < crMin || draft.creditRating > crMax) {
    const msg = `信用评级 ${draft.creditRating} 超出职业「${occupation.nameZh}」推荐区间 [${crMin}, ${crMax}]`;
    if (strictCreditRating) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  // Normalize occupation skill point accounting (handle both explicit credit_rating in map and top-level creditRating)
  const explicitCrInOcc = draft.occupationSkillPoints['credit_rating'];
  if (explicitCrInOcc !== undefined && explicitCrInOcc !== draft.creditRating) {
    errors.push(
      `occupationSkillPoints.credit_rating (${explicitCrInOcc}) 与 creditRating (${draft.creditRating}) 不一致`
    );
  }

  const allowedOccSet = new Set<string>([...occupation.occupationSkills, 'credit_rating']);
  let occupationPointsSpent = draft.creditRating;
  let freeChoiceSlotsUsed = 0;

  for (const [skillId, added] of Object.entries(draft.occupationSkillPoints)) {
    if (added < 0) {
      errors.push(`本职技能 "${skillId}" 分配点数不能为负数`);
      continue;
    }
    if (added === 0) continue;

    if (skillId === 'cthulhu_mythos') {
      errors.push('车卡阶段禁止向「克苏鲁神话」分配本职技能点');
      continue;
    }
    if (skillId === 'credit_rating') {
      // Already counted via draft.creditRating
      continue;
    }
    if (!COC7_SKILL_MAP.has(skillId)) {
      warnings.push(`本职技能 "${skillId}" 不在标准 CoC 7th 技能目录中，将按基础值 0 处理`);
    }
    if (!allowedOccSet.has(skillId)) {
      freeChoiceSlotsUsed += 1;
    }
    occupationPointsSpent += added;
  }

  if (freeChoiceSlotsUsed > occupation.freeChoiceSlots) {
    errors.push(
      `职业「${occupation.nameZh}」仅允许 ${occupation.freeChoiceSlots} 个自选本职技能栏位，当前选择了 ${freeChoiceSlotsUsed} 个非本职技能`
    );
  }

  if (occupationPointsSpent > occupationPointsBudget) {
    errors.push(
      `本职技能点超支：已分配 ${occupationPointsSpent}（含信用评级 ${draft.creditRating}），上限为 ${occupationPointsBudget}`
    );
  }

  let interestPointsSpent = 0;
  for (const [skillId, added] of Object.entries(draft.interestSkillPoints)) {
    if (added < 0) {
      errors.push(`兴趣技能 "${skillId}" 分配点数不能为负数`);
      continue;
    }
    if (added === 0) continue;

    if (skillId === 'cthulhu_mythos') {
      errors.push('车卡阶段禁止向「克苏鲁神话」分配个人兴趣点');
      continue;
    }
    if (skillId === 'credit_rating') {
      errors.push('标准 CoC 7th 规则不允许使用个人兴趣点提升信用评级');
      continue;
    }
    if (!COC7_SKILL_MAP.has(skillId)) {
      warnings.push(`兴趣技能 "${skillId}" 不在标准 CoC 7th 技能目录中，将按基础值 0 处理`);
    }
    interestPointsSpent += added;
  }

  if (interestPointsSpent > interestPointsBudget) {
    errors.push(
      `个人兴趣点超支：已分配 ${interestPointsSpent}，上限为 ${interestPointsBudget}（INT×2）`
    );
  }

  // Merge final skills
  const finalSkills: Record<string, number> = { ...baseSkills };
  finalSkills['credit_rating'] = draft.creditRating;

  for (const [skillId, added] of Object.entries(draft.occupationSkillPoints)) {
    if (skillId === 'credit_rating' || added <= 0) continue;
    finalSkills[skillId] = (finalSkills[skillId] ?? 0) + added;
  }
  for (const [skillId, added] of Object.entries(draft.interestSkillPoints)) {
    if (added <= 0) continue;
    finalSkills[skillId] = (finalSkills[skillId] ?? 0) + added;
  }

  for (const [skillId, value] of Object.entries(finalSkills)) {
    if (value > maxSkillCap) {
      const label = COC7_SKILL_MAP.get(skillId)?.nameZh ?? skillId;
      errors.push(`技能「${label}」最终值 ${value} 超过上限 ${maxSkillCap}`);
    }
  }

  const computedDerived = computeInitialDerivedStats(
    draft.attributes,
    draft.luck,
    draft.age,
    finalSkills['cthulhu_mythos'] ?? 0
  );

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      occupationName: occupation.nameZh,
      occupationPointsBudget,
      occupationPointsSpent,
      occupationPointsRemaining: occupationPointsBudget - occupationPointsSpent,
      interestPointsBudget,
      interestPointsSpent,
      interestPointsRemaining: interestPointsBudget - interestPointsSpent,
      freeChoiceSlotsUsed,
      freeChoiceSlotsMax: occupation.freeChoiceSlots,
      computedDerived,
      finalSkills,
    },
  };
}

export interface BuildInvestigatorOptions extends CharacterValidationOptions {
  id?: string;
  playerSlotId?: string;
  startingInventory?: InventoryItem[];
}

/**
 * Builds a fully validated CoC 7th InvestigatorSheet from a CharacterCreationDraft.
 * Throws an Error with detailed reasons if validation fails.
 */
export function buildInvestigatorSheet(
  draft: CharacterCreationDraft,
  options: BuildInvestigatorOptions = {}
): InvestigatorSheet {
  const validation = validateCharacterCreationDraft(draft, options);
  if (!validation.valid || !validation.summary) {
    throw new Error(`调查员车卡校验失败:\n- ${validation.errors.join('\n- ')}`);
  }

  const parsedDraft = CharacterCreationDraftSchema.parse(draft);

  const sheet: InvestigatorSheet = InvestigatorSheetSchema.parse({
    id: options.id ?? `inv_${randomUUID().slice(0, 8)}`,
    name: parsedDraft.name,
    playerSlotId: options.playerSlotId ?? 'investigator_1',
    gender: parsedDraft.gender,
    age: parsedDraft.age,
    residence: parsedDraft.residence,
    birthplace: parsedDraft.birthplace,
    occupationId: parsedDraft.occupationId,
    occupationName: validation.summary.occupationName,
    creditRating: parsedDraft.creditRating,
    attributes: parsedDraft.attributes,
    derived: validation.summary.computedDerived,
    condition: {
      majorWound: false,
      dying: false,
      unconscious: false,
      dead: false,
      insanityState: 'sane',
      temporaryInsanityRemainingRounds: 0,
      phobias: [],
      manias: [],
      dailySanLoss: 0,
      mythosHardened: false,
    },
    skills: validation.summary.finalSkills,
    checkedSkills: [],
    backstory: {
      personalDescription: parsedDraft.backstory.personalDescription ?? '',
      ideologyBeliefs: parsedDraft.backstory.ideologyBeliefs ?? '',
      significantPeople: parsedDraft.backstory.significantPeople ?? '',
      meaningfulLocations: parsedDraft.backstory.meaningfulLocations ?? '',
      treasuredPossessions: parsedDraft.backstory.treasuredPossessions ?? '',
      traits: parsedDraft.backstory.traits ?? '',
      injuriesScars: parsedDraft.backstory.injuriesScars ?? '',
      notes: parsedDraft.backstory.notes ?? '',
    },
    inventory: options.startingInventory ?? [],
    knownSpells: [],
    armor: 0,
    customModifiers: {},
  });

  return sheet;
}

export function exportInvestigatorSheetJson(sheet: InvestigatorSheet): string {
  const validated = InvestigatorSheetSchema.parse(sheet);
  return JSON.stringify(validated, null, 2);
}

export function importInvestigatorSheetJson(jsonText: string): InvestigatorSheet {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`人物卡 JSON 解析失败: ${(err as Error).message}`);
  }
  const parsed = InvestigatorSheetSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`人物卡 Schema 校验失败: ${details}`);
  }
  return parsed.data;
}
