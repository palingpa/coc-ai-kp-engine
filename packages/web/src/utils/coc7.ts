import {
  COC7_OCCUPATIONS,
  COC7_OCCUPATION_MAP,
  COC7_SKILLS,
  COC7_SKILL_MAP,
  buildBaseSkills,
  computeInitialDerivedStats,
  computeInterestPoints,
  computeOccupationPoints,
  computeSkillBase,
  type AttributeKey,
  type Attributes,
  type CharacterCreationDraft,
  type CheckDifficulty,
  type CheckOutcomeLevel,
  type Coc7OccupationTemplate,
  type Coc7SkillDef,
} from '@coc-kp/shared';

export const ATTRIBUTE_META: ReadonlyArray<{
  key: AttributeKey;
  labelZh: string;
  rollFormula: '3d6x5' | '2d6p6x5';
  formulaText: string;
}> = [
  { key: 'STR', labelZh: '力量', rollFormula: '3d6x5', formulaText: '3D6×5' },
  { key: 'CON', labelZh: '体质', rollFormula: '3d6x5', formulaText: '3D6×5' },
  { key: 'SIZ', labelZh: '体型', rollFormula: '2d6p6x5', formulaText: '(2D6+6)×5' },
  { key: 'DEX', labelZh: '敏捷', rollFormula: '3d6x5', formulaText: '3D6×5' },
  { key: 'APP', labelZh: '外貌', rollFormula: '3d6x5', formulaText: '3D6×5' },
  { key: 'INT', labelZh: '智力', rollFormula: '2d6p6x5', formulaText: '(2D6+6)×5' },
  { key: 'POW', labelZh: '意志', rollFormula: '3d6x5', formulaText: '3D6×5' },
  { key: 'EDU', labelZh: '教育', rollFormula: '2d6p6x5', formulaText: '(2D6+6)×5' },
];

export const SKILL_CATEGORY_LABELS: Record<Coc7SkillDef['category'], string> = {
  investigation: '调查',
  social: '交涉',
  knowledge: '学识',
  action: '行动',
  combat: '战斗',
  technical: '技术',
  mythos: '神话',
};

function rollDie(sides: number): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return ((buf[0] ?? 0) % sides) + 1;
}

export function roll3D6x5(): number {
  return (rollDie(6) + rollDie(6) + rollDie(6)) * 5;
}

export function roll2D6Plus6x5(): number {
  return (rollDie(6) + rollDie(6) + 6) * 5;
}

export function rollAttribute(key: AttributeKey): number {
  const meta = ATTRIBUTE_META.find((a) => a.key === key);
  return meta?.rollFormula === '2d6p6x5' ? roll2D6Plus6x5() : roll3D6x5();
}

export function rollAllAttributes(): { attributes: Attributes; luck: number } {
  return {
    attributes: {
      STR: roll3D6x5(),
      CON: roll3D6x5(),
      SIZ: roll2D6Plus6x5(),
      DEX: roll3D6x5(),
      APP: roll3D6x5(),
      INT: roll2D6Plus6x5(),
      POW: roll3D6x5(),
      EDU: roll2D6Plus6x5(),
    },
    luck: roll3D6x5(),
  };
}

export function getSkillNameZh(skillId: string): string {
  return COC7_SKILL_MAP.get(skillId)?.nameZh ?? skillId;
}

export function getOccupationById(occupationId: string): Coc7OccupationTemplate {
  return COC7_OCCUPATION_MAP.get(occupationId) ?? COC7_OCCUPATIONS[0]!;
}

export function computeDraftBudgets(draft: CharacterCreationDraft) {
  const occupation = getOccupationById(draft.occupationId);
  const occMax = computeOccupationPoints(occupation, draft.attributes);
  const intMax = computeInterestPoints(draft.attributes);

  const occSkillSpent = Object.entries(draft.occupationSkillPoints).reduce(
    (sum, [id, pts]) => (id === 'credit_rating' ? sum : sum + Math.max(0, pts)),
    0
  );
  // Credit rating is paid from occupation points in CoC 7th
  const occSpent = occSkillSpent + Math.max(0, draft.creditRating);
  const intSpent = Object.values(draft.interestSkillPoints).reduce(
    (sum, pts) => sum + Math.max(0, pts),
    0
  );

  return {
    occupation,
    occMax,
    occSpent,
    occRemaining: occMax - occSpent,
    intMax,
    intSpent,
    intRemaining: intMax - intSpent,
  };
}

export function computeFinalSkillsFromDraft(draft: CharacterCreationDraft): Record<string, number> {
  const base = buildBaseSkills(draft.attributes);
  const result: Record<string, number> = { ...base };
  result.credit_rating = Math.min(99, Math.max(0, draft.creditRating));

  for (const skill of COC7_SKILLS) {
    if (skill.id === 'credit_rating' || skill.id === 'cthulhu_mythos') continue;
    const added =
      (draft.occupationSkillPoints[skill.id] ?? 0) + (draft.interestSkillPoints[skill.id] ?? 0);
    result[skill.id] = Math.min(99, computeSkillBase(skill, draft.attributes) + added);
  }
  return result;
}

/**
 * Converts a direct final-skill map (used in Quick Entry mode or external JSON import)
 * into clean occupationSkillPoints + interestSkillPoints deltas relative to base values.
 */
export function buildDraftAllocationsFromFinalSkills(
  attributes: Attributes,
  occupationId: string,
  creditRating: number,
  finalSkills: Record<string, number>
): {
  occupationSkillPoints: Record<string, number>;
  interestSkillPoints: Record<string, number>;
} {
  const occupation = getOccupationById(occupationId);
  const occBudget = Math.max(0, computeOccupationPoints(occupation, attributes) - creditRating);
  const occSkillSet = new Set(occupation.occupationSkills);

  const occupationSkillPoints: Record<string, number> = {};
  const interestSkillPoints: Record<string, number> = {};
  let occUsed = 0;

  // First allocate occupation skills to occupation pool up to occBudget
  for (const skill of COC7_SKILLS) {
    if (skill.id === 'credit_rating' || skill.id === 'cthulhu_mythos') continue;
    const base = computeSkillBase(skill, attributes);
    const target = Math.min(99, Math.max(base, Math.round(finalSkills[skill.id] ?? base)));
    const delta = target - base;
    if (delta <= 0) continue;

    if (occSkillSet.has(skill.id) && occUsed < occBudget) {
      const toOcc = Math.min(delta, occBudget - occUsed);
      if (toOcc > 0) {
        occupationSkillPoints[skill.id] = toOcc;
        occUsed += toOcc;
      }
      const rem = delta - toOcc;
      if (rem > 0) {
        interestSkillPoints[skill.id] = rem;
      }
    } else {
      interestSkillPoints[skill.id] = delta;
    }
  }

  // If occupation budget still has room (e.g. free choice slots), shift largest interest deltas into occ
  if (occUsed < occBudget) {
    const entries = Object.entries(interestSkillPoints).sort((a, b) => b[1] - a[1]);
    for (const [skillId, pts] of entries) {
      if (occUsed >= occBudget) break;
      const move = Math.min(pts, occBudget - occUsed);
      occupationSkillPoints[skillId] = (occupationSkillPoints[skillId] ?? 0) + move;
      occUsed += move;
      const left = pts - move;
      if (left <= 0) delete interestSkillPoints[skillId];
      else interestSkillPoints[skillId] = left;
    }
  }

  return { occupationSkillPoints, interestSkillPoints };
}

export interface ExportedCharacterFile {
  format: 'coc-ai-kp-character-v1';
  exportedAt: string;
  draft: CharacterCreationDraft;
  derivedPreview: ReturnType<typeof computeInitialDerivedStats>;
  finalSkills: Record<string, number>;
}

export function createExportedCharacterPayload(draft: CharacterCreationDraft): ExportedCharacterFile {
  return {
    format: 'coc-ai-kp-character-v1',
    exportedAt: new Date().toISOString(),
    draft,
    derivedPreview: computeInitialDerivedStats(draft.attributes, draft.luck, draft.age),
    finalSkills: computeFinalSkillsFromDraft(draft),
  };
}

/**
 * Parses either our native ExportedCharacterFile, a raw CharacterCreationDraft,
 * or a generic external CoC 7th sheet JSON (with attributes + skills map).
 */
export function parseImportedCharacterJson(raw: unknown): CharacterCreationDraft {
  if (!raw || typeof raw !== 'object') {
    throw new Error('JSON 格式无效：必须为对象');
  }
  const obj = raw as Record<string, unknown>;
  const source =
    obj.format === 'coc-ai-kp-character-v1' && obj.draft && typeof obj.draft === 'object'
      ? (obj.draft as Record<string, unknown>)
      : obj;

  const rawAttrs = (source.attributes ?? {}) as Record<string, unknown>;
  const attributes: Attributes = {
    STR: clampInt(rawAttrs.STR, 15, 99, 50),
    CON: clampInt(rawAttrs.CON, 15, 99, 50),
    SIZ: clampInt(rawAttrs.SIZ, 15, 99, 60),
    DEX: clampInt(rawAttrs.DEX, 15, 99, 50),
    APP: clampInt(rawAttrs.APP, 15, 99, 50),
    INT: clampInt(rawAttrs.INT, 15, 99, 65),
    POW: clampInt(rawAttrs.POW, 15, 99, 55),
    EDU: clampInt(rawAttrs.EDU, 15, 99, 65),
  };

  const occupationIdRaw = typeof source.occupationId === 'string' ? source.occupationId : '';
  const occupationId = COC7_OCCUPATION_MAP.has(occupationIdRaw)
    ? occupationIdRaw
    : COC7_OCCUPATIONS[0]!.id;

  const creditRating = clampInt(
    source.creditRating ??
      (source.skills && typeof source.skills === 'object'
        ? (source.skills as Record<string, unknown>).credit_rating
        : undefined),
    0,
    99,
    15
  );

  const luck = clampInt(
    source.luck ??
      (source.derived && typeof source.derived === 'object'
        ? (source.derived as Record<string, unknown>).luck
        : undefined),
    15,
    99,
    50
  );

  let occupationSkillPoints: Record<string, number> = {};
  let interestSkillPoints: Record<string, number> = {};

  if (
    source.occupationSkillPoints &&
    typeof source.occupationSkillPoints === 'object' &&
    source.interestSkillPoints &&
    typeof source.interestSkillPoints === 'object'
  ) {
    occupationSkillPoints = sanitizePointRecord(source.occupationSkillPoints);
    interestSkillPoints = sanitizePointRecord(source.interestSkillPoints);
  } else if (source.skills && typeof source.skills === 'object') {
    const finalSkills = sanitizePointRecord(source.skills);
    const converted = buildDraftAllocationsFromFinalSkills(
      attributes,
      occupationId,
      creditRating,
      finalSkills
    );
    occupationSkillPoints = converted.occupationSkillPoints;
    interestSkillPoints = converted.interestSkillPoints;
  }

  const backstoryRaw = (source.backstory ?? {}) as Record<string, unknown>;

  return {
    name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 60) : '未命名调查员',
    gender: typeof source.gender === 'string' ? source.gender.slice(0, 20) : '',
    age: clampInt(source.age, 15, 90, 28),
    residence: typeof source.residence === 'string' ? source.residence.slice(0, 80) : '',
    birthplace: typeof source.birthplace === 'string' ? source.birthplace.slice(0, 80) : '',
    occupationId,
    attributes,
    luck,
    creditRating,
    occupationSkillPoints,
    interestSkillPoints,
    backstory: {
      personalDescription: asString(backstoryRaw.personalDescription),
      ideologyBeliefs: asString(backstoryRaw.ideologyBeliefs),
      significantPeople: asString(backstoryRaw.significantPeople),
      meaningfulLocations: asString(backstoryRaw.meaningfulLocations),
      treasuredPossessions: asString(backstoryRaw.treasuredPossessions),
      traits: asString(backstoryRaw.traits),
      injuriesScars: asString(backstoryRaw.injuriesScars),
      notes: asString(backstoryRaw.notes),
    },
  };
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function asString(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function sanitizePointRecord(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) {
      out[k] = Math.min(99, Math.round(n));
    }
  }
  return out;
}

export function getDifficultyLabel(difficulty: CheckDifficulty): string {
  switch (difficulty) {
    case 'extreme':
      return '极难 (⅕)';
    case 'hard':
      return '困难 (½)';
    default:
      return '常规';
  }
}

export function getEffectiveThreshold(targetValue: number, difficulty: CheckDifficulty): number {
  if (difficulty === 'extreme') return Math.floor(targetValue / 5);
  if (difficulty === 'hard') return Math.floor(targetValue / 2);
  return targetValue;
}

export function getOutcomeDisplay(outcome: CheckOutcomeLevel): {
  label: string;
  badgeClass: string;
} {
  switch (outcome) {
    case 'critical':
      return {
        label: '大成功',
        badgeClass: 'bg-[#c9a66b]/25 text-[#f4d799] border-[#c9a66b]/70',
      };
    case 'extreme_success':
      return {
        label: '极难成功',
        badgeClass: 'bg-emerald-950/80 text-emerald-300 border-emerald-500/50',
      };
    case 'hard_success':
      return {
        label: '困难成功',
        badgeClass: 'bg-teal-950/80 text-teal-300 border-teal-500/50',
      };
    case 'regular_success':
      return {
        label: '常规成功',
        badgeClass: 'bg-sky-950/80 text-sky-300 border-sky-500/45',
      };
    case 'fumble':
      return {
        label: '大失败',
        badgeClass: 'bg-[#5a121b]/90 text-[#ff8b94] border-[#c43b47]/80',
      };
    default:
      return {
        label: '检定失败',
        badgeClass: 'bg-zinc-900/90 text-rose-300/90 border-rose-500/40',
      };
  }
}

export function getTimeSlotLabel(slot: string): string {
  const map: Record<string, string> = {
    late_night: '深夜',
    dawn: '黎明',
    morning: '清晨',
    noon: '正午',
    afternoon: '午后',
    evening: '傍晚',
    night: '夜晚',
  };
  return map[slot] ?? slot;
}

export function getTrustBandDisplay(
  band: 'stranger' | 'guarded' | 'cooperative' | 'trusted'
): { label: string; className: string } {
  switch (band) {
    case 'trusted':
      return { label: '信赖', className: 'text-[#38e08e] border-[#38e08e]/45 bg-[#38e08e]/10' };
    case 'cooperative':
      return { label: '合作', className: 'text-[#55b2c2] border-[#55b2c2]/45 bg-[#55b2c2]/10' };
    case 'guarded':
      return { label: '戒备', className: 'text-[#c9a66b] border-[#c9a66b]/45 bg-[#c9a66b]/10' };
    default:
      return { label: '陌生', className: 'text-zinc-400 border-zinc-600/50 bg-zinc-800/50' };
  }
}

export function getInsanityLabel(
  state: 'sane' | 'bout_of_madness' | 'underlying_temporary' | 'indefinite' | 'permanent'
): string {
  switch (state) {
    case 'bout_of_madness':
      return '疯狂发作中';
    case 'underlying_temporary':
      return '潜在临时疯狂';
    case 'indefinite':
      return '不定性疯狂';
    case 'permanent':
      return '永久疯狂';
    default:
      return '神智清明';
  }
}

export function getClueCategoryLabel(
  category: 'document' | 'testimony' | 'physical' | 'mythos_tome' | 'vision' | 'digital' | 'misc'
): string {
  const map = {
    document: '文书档案',
    testimony: '证词笔录',
    physical: '物证样本',
    mythos_tome: '秘典残页',
    vision: '幻视记录',
    digital: '电子讯息',
    misc: '杂项线索',
  };
  return map[category] ?? '线索';
}

export function getItemCategoryLabel(
  category: 'weapon' | 'tool' | 'document' | 'key' | 'consumable' | 'relic' | 'misc'
): string {
  const map = {
    weapon: '武器',
    tool: '工具',
    document: '证件/文书',
    key: '钥匙',
    consumable: '消耗品',
    relic: '异常物件',
    misc: '随身物品',
  };
  return map[category] ?? '物品';
}
