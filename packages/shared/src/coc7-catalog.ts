import type { Attributes, DerivedStats } from './types/coc.js';

// ============================================================================
// Standard Call of Cthulhu 7th Edition Skill Catalog & Occupation Templates
// ============================================================================

export interface Coc7SkillDef {
  id: string;
  nameZh: string;
  nameEn: string;
  category: 'investigation' | 'social' | 'knowledge' | 'action' | 'combat' | 'technical' | 'mythos';
  /** Fixed base value, or 'HALF_DEX' (Dodge) / 'EDU' (Own Language). */
  base: number | 'HALF_DEX' | 'EDU';
  uncommon?: boolean;
}

export const COC7_SKILLS: readonly Coc7SkillDef[] = [
  // Investigation
  { id: 'spot_hidden', nameZh: '侦查', nameEn: 'Spot Hidden', category: 'investigation', base: 25 },
  { id: 'listen', nameZh: '聆听', nameEn: 'Listen', category: 'investigation', base: 20 },
  { id: 'library_use', nameZh: '图书馆使用', nameEn: 'Library Use', category: 'investigation', base: 20 },
  { id: 'track', nameZh: '追踪', nameEn: 'Track', category: 'investigation', base: 10 },
  { id: 'appraise', nameZh: '估价', nameEn: 'Appraise', category: 'investigation', base: 5 },
  { id: 'accounting', nameZh: '会计', nameEn: 'Accounting', category: 'investigation', base: 5 },
  { id: 'navigate', nameZh: '导航', nameEn: 'Navigate', category: 'investigation', base: 10 },

  // Social
  { id: 'credit_rating', nameZh: '信用评级', nameEn: 'Credit Rating', category: 'social', base: 0 },
  { id: 'charm', nameZh: '魅惑', nameEn: 'Charm', category: 'social', base: 15 },
  { id: 'fast_talk', nameZh: '话术', nameEn: 'Fast Talk', category: 'social', base: 5 },
  { id: 'intimidate', nameZh: '恐吓', nameEn: 'Intimidate', category: 'social', base: 15 },
  { id: 'persuade', nameZh: '说服', nameEn: 'Persuade', category: 'social', base: 10 },
  { id: 'psychology', nameZh: '心理学', nameEn: 'Psychology', category: 'social', base: 10 },
  { id: 'disguise', nameZh: '乔装', nameEn: 'Disguise', category: 'social', base: 5 },

  // Knowledge
  { id: 'language_own', nameZh: '母语', nameEn: 'Language (Own)', category: 'knowledge', base: 'EDU' },
  { id: 'language_other', nameZh: '外语', nameEn: 'Language (Other)', category: 'knowledge', base: 1 },
  { id: 'history', nameZh: '历史', nameEn: 'History', category: 'knowledge', base: 5 },
  { id: 'archaeology', nameZh: '考古学', nameEn: 'Archaeology', category: 'knowledge', base: 1 },
  { id: 'anthropology', nameZh: '人类学', nameEn: 'Anthropology', category: 'knowledge', base: 1 },
  { id: 'law', nameZh: '法律', nameEn: 'Law', category: 'knowledge', base: 5 },
  { id: 'occult', nameZh: '神秘学', nameEn: 'Occult', category: 'knowledge', base: 5 },
  { id: 'natural_world', nameZh: '博物学', nameEn: 'Natural World', category: 'knowledge', base: 10 },
  { id: 'medicine', nameZh: '医学', nameEn: 'Medicine', category: 'knowledge', base: 1 },
  { id: 'first_aid', nameZh: '急救', nameEn: 'First Aid', category: 'knowledge', base: 30 },
  { id: 'psychoanalysis', nameZh: '精神分析', nameEn: 'Psychoanalysis', category: 'knowledge', base: 1 },
  { id: 'science_biology', nameZh: '科学（生物学）', nameEn: 'Science (Biology)', category: 'knowledge', base: 1 },
  { id: 'science_chemistry', nameZh: '科学（化学）', nameEn: 'Science (Chemistry)', category: 'knowledge', base: 1 },
  { id: 'science_physics', nameZh: '科学（物理学）', nameEn: 'Science (Physics)', category: 'knowledge', base: 1 },
  { id: 'science_forensics', nameZh: '科学（法医学）', nameEn: 'Science (Forensics)', category: 'knowledge', base: 1 },
  { id: 'science_math', nameZh: '科学（数学）', nameEn: 'Science (Mathematics)', category: 'knowledge', base: 1 },
  { id: 'science_pharmacy', nameZh: '科学（药学）', nameEn: 'Science (Pharmacy)', category: 'knowledge', base: 1 },
  { id: 'art_craft', nameZh: '艺术与手艺', nameEn: 'Art/Craft', category: 'knowledge', base: 5 },

  // Action & Physical
  { id: 'dodge', nameZh: '闪避', nameEn: 'Dodge', category: 'action', base: 'HALF_DEX' },
  { id: 'climb', nameZh: '攀爬', nameEn: 'Climb', category: 'action', base: 20 },
  { id: 'jump', nameZh: '跳跃', nameEn: 'Jump', category: 'action', base: 20 },
  { id: 'swim', nameZh: '游泳', nameEn: 'Swim', category: 'action', base: 20 },
  { id: 'stealth', nameZh: '潜行', nameEn: 'Stealth', category: 'action', base: 20 },
  { id: 'sleight_of_hand', nameZh: '妙手', nameEn: 'Sleight of Hand', category: 'action', base: 10 },
  { id: 'throw', nameZh: '投掷', nameEn: 'Throw', category: 'action', base: 20 },
  { id: 'survival', nameZh: '生存', nameEn: 'Survival', category: 'action', base: 10 },
  { id: 'ride', nameZh: '骑术', nameEn: 'Ride', category: 'action', base: 5 },
  { id: 'drive_auto', nameZh: '汽车驾驶', nameEn: 'Drive Auto', category: 'action', base: 20 },
  { id: 'pilot', nameZh: '驾驶（船/飞行器）', nameEn: 'Pilot', category: 'action', base: 1 },

  // Combat
  { id: 'fighting_brawl', nameZh: '格斗（斗殴）', nameEn: 'Fighting (Brawl)', category: 'combat', base: 25 },
  { id: 'firearms_handgun', nameZh: '射击（手枪）', nameEn: 'Firearms (Handgun)', category: 'combat', base: 20 },
  { id: 'firearms_rifle', nameZh: '射击（步枪/霰弹枪）', nameEn: 'Firearms (Rifle/Shotgun)', category: 'combat', base: 25 },

  // Technical
  { id: 'locksmith', nameZh: '锁匠', nameEn: 'Locksmith', category: 'technical', base: 1 },
  { id: 'mechanical_repair', nameZh: '机械维修', nameEn: 'Mechanical Repair', category: 'technical', base: 10 },
  { id: 'electrical_repair', nameZh: '电气维修', nameEn: 'Electrical Repair', category: 'technical', base: 10 },
  { id: 'operate_heavy_machinery', nameZh: '操作重型机械', nameEn: 'Operate Heavy Machinery', category: 'technical', base: 1 },
  { id: 'computer_use', nameZh: '计算机使用', nameEn: 'Computer Use', category: 'technical', base: 5 },
  { id: 'electronics', nameZh: '电子学', nameEn: 'Electronics', category: 'technical', base: 1 },

  // Mythos (cannot be increased by occupation/interest points during standard creation)
  { id: 'cthulhu_mythos', nameZh: '克苏鲁神话', nameEn: 'Cthulhu Mythos', category: 'mythos', base: 0 },
] as const;

export const COC7_SKILL_MAP: ReadonlyMap<string, Coc7SkillDef> = new Map(
  COC7_SKILLS.map((s) => [s.id, s])
);

export type OccupationPointFormula =
  | { type: 'edu_x4' }
  | { type: 'edu_x2_plus_max_x2'; alt: Array<'STR' | 'DEX' | 'APP' | 'POW' | 'INT'> }
  | { type: 'edu_x2_plus_attr_x2'; attr: 'STR' | 'DEX' | 'APP' | 'POW' | 'INT' };

export interface Coc7OccupationTemplate {
  id: string;
  nameZh: string;
  nameEn: string;
  description: string;
  pointFormula: OccupationPointFormula;
  pointFormulaLabel: string;
  creditRatingRange: [number, number];
  /** Fixed occupation skill IDs (excluding credit_rating, which is always an occupation skill). */
  occupationSkills: string[];
  /** Number of free-choice personal/era specialty slots included in this occupation. */
  freeChoiceSlots: number;
}

export const COC7_OCCUPATIONS: readonly Coc7OccupationTemplate[] = [
  {
    id: 'private_investigator',
    nameZh: '私家侦探',
    nameEn: 'Private Investigator',
    description: '擅长跟踪、取证、审视谎言与应对街头突发的独立调查者。',
    pointFormula: { type: 'edu_x2_plus_max_x2', alt: ['STR', 'DEX'] },
    pointFormulaLabel: 'EDU×2 + (STR或DEX)×2',
    creditRatingRange: [9, 30],
    occupationSkills: ['art_craft', 'disguise', 'law', 'library_use', 'psychology', 'spot_hidden', 'fast_talk'],
    freeChoiceSlots: 1,
  },
  {
    id: 'journalist',
    nameZh: '记者',
    nameEn: 'Journalist',
    description: '追踪社会热点与黑幕的调查记者，嗅觉敏锐、人脉广泛。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [9, 30],
    occupationSkills: ['art_craft', 'history', 'library_use', 'language_own', 'psychology', 'persuade', 'fast_talk'],
    freeChoiceSlots: 1,
  },
  {
    id: 'police_detective',
    nameZh: '刑警 / 警探',
    nameEn: 'Police Detective',
    description: '受过刑侦与武器训练的执法人员，熟悉卷宗调查与现场勘查。',
    pointFormula: { type: 'edu_x2_plus_max_x2', alt: ['STR', 'DEX'] },
    pointFormulaLabel: 'EDU×2 + (STR或DEX)×2',
    creditRatingRange: [20, 50],
    occupationSkills: ['firearms_handgun', 'law', 'listen', 'psychology', 'spot_hidden', 'intimidate', 'drive_auto'],
    freeChoiceSlots: 1,
  },
  {
    id: 'doctor',
    nameZh: '医生',
    nameEn: 'Doctor of Medicine',
    description: '具备专业临床诊断、创伤救治与基础生物学知识的医务工作者。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [30, 80],
    occupationSkills: ['first_aid', 'medicine', 'language_other', 'psychology', 'science_biology', 'science_pharmacy'],
    freeChoiceSlots: 2,
  },
  {
    id: 'professor',
    nameZh: '大学教授 / 学者',
    nameEn: 'Professor',
    description: '深耕学术典籍与考据的学者，具备扎实的文献检索与外语能力。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [20, 70],
    occupationSkills: ['library_use', 'language_other', 'language_own', 'psychology', 'history', 'persuade'],
    freeChoiceSlots: 2,
  },
  {
    id: 'engineer',
    nameZh: '工程师',
    nameEn: 'Engineer',
    description: '熟悉厂房设备、机械电气结构与物理原理的技术专家。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [30, 60],
    occupationSkills: ['art_craft', 'electrical_repair', 'library_use', 'mechanical_repair', 'operate_heavy_machinery', 'science_physics', 'science_chemistry'],
    freeChoiceSlots: 1,
  },
  {
    id: 'occultist',
    nameZh: '神秘学家',
    nameEn: 'Occultist',
    description: '研究民俗禁忌、失落信仰与古代仪轨的边缘研究者。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [9, 65],
    occupationSkills: ['anthropology', 'history', 'library_use', 'occult', 'language_other', 'persuade', 'science_math'],
    freeChoiceSlots: 1,
  },
  {
    id: 'veteran',
    nameZh: '退伍军人',
    nameEn: 'Soldier / Veteran',
    description: '经历过严苛军事训练的战斗老手，临危不乱、擅长枪械与野外求生。',
    pointFormula: { type: 'edu_x2_plus_max_x2', alt: ['STR', 'DEX'] },
    pointFormulaLabel: 'EDU×2 + (STR或DEX)×2',
    creditRatingRange: [9, 30],
    occupationSkills: ['climb', 'dodge', 'fighting_brawl', 'firearms_rifle', 'stealth', 'survival', 'first_aid', 'mechanical_repair'],
    freeChoiceSlots: 0,
  },
  {
    id: 'lawyer',
    nameZh: '律师',
    nameEn: 'Lawyer',
    description: '精通条文、财务账目与庭辩交锋的法律顾问。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [30, 80],
    occupationSkills: ['accounting', 'law', 'library_use', 'persuade', 'fast_talk', 'psychology'],
    freeChoiceSlots: 2,
  },
  {
    id: 'criminal_gangster',
    nameZh: '帮派成员 / 江湖人',
    nameEn: 'Gangster / Underworld',
    description: '混迹码头与地下市场的狠角色，深谙潜规则、开锁与街头搏斗。',
    pointFormula: { type: 'edu_x2_plus_max_x2', alt: ['STR', 'DEX'] },
    pointFormulaLabel: 'EDU×2 + (STR或DEX)×2',
    creditRatingRange: [5, 50],
    occupationSkills: ['fighting_brawl', 'firearms_handgun', 'drive_auto', 'intimidate', 'locksmith', 'psychology', 'spot_hidden', 'stealth'],
    freeChoiceSlots: 0,
  },
  {
    id: 'antiquarian',
    nameZh: '古董商 / 收藏家',
    nameEn: 'Antiquarian',
    description: '游走于旧货市场与博物馆之间的行家，精于鉴宝与古籍考证。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [30, 70],
    occupationSkills: ['appraise', 'art_craft', 'history', 'library_use', 'language_other', 'persuade', 'spot_hidden'],
    freeChoiceSlots: 1,
  },
  {
    id: 'hacker_programmer',
    nameZh: '程序员 / 电子技术员',
    nameEn: 'Programmer / Electronics Tech',
    description: '通晓计算机系统、电路信号与编码逻辑的现代技术人才。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [10, 70],
    occupationSkills: ['computer_use', 'electrical_repair', 'electronics', 'library_use', 'science_math', 'spot_hidden', 'fast_talk'],
    freeChoiceSlots: 1,
  },
  {
    id: 'author',
    nameZh: '作家',
    nameEn: 'Author',
    description: '以笔洞察人性与城市暗面的创作者，善于采风与档案梳理。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [9, 30],
    occupationSkills: ['art_craft', 'history', 'library_use', 'natural_world', 'language_other', 'language_own', 'psychology'],
    freeChoiceSlots: 1,
  },
  {
    id: 'clergy',
    nameZh: '神职人员 / 宗教学者',
    nameEn: 'Clergy',
    description: '熟悉宗教经典与人心安抚，面对非常理现象仍保有坚定意志。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [9, 60],
    occupationSkills: ['accounting', 'history', 'library_use', 'listen', 'language_other', 'persuade', 'psychology'],
    freeChoiceSlots: 1,
  },
  {
    id: 'drifter',
    nameZh: '流浪者 / 自由职业者',
    nameEn: 'Drifter',
    description: '居无定所却阅历丰富的城市边缘人，擅长藏匿、倾听与街头生存。',
    pointFormula: { type: 'edu_x2_plus_max_x2', alt: ['APP', 'DEX', 'STR'] },
    pointFormulaLabel: 'EDU×2 + (APP/DEX/STR取高)×2',
    creditRatingRange: [0, 9],
    occupationSkills: ['climb', 'jump', 'listen', 'navigate', 'stealth', 'fast_talk'],
    freeChoiceSlots: 2,
  },
  {
    id: 'business_executive',
    nameZh: '企业经理 / 商界人士',
    nameEn: 'Business Executive',
    description: '活跃在改革开放浪潮与商战谈判中的实干派，精于财务与交际。',
    pointFormula: { type: 'edu_x4' },
    pointFormulaLabel: 'EDU×4',
    creditRatingRange: [30, 85],
    occupationSkills: ['accounting', 'fast_talk', 'law', 'persuade', 'psychology', 'spot_hidden', 'drive_auto'],
    freeChoiceSlots: 1,
  },
] as const;

export const COC7_OCCUPATION_MAP: ReadonlyMap<string, Coc7OccupationTemplate> = new Map(
  COC7_OCCUPATIONS.map((o) => [o.id, o])
);

// ============================================================================
// Standard CoC 7th Calculation Helpers (Shared Between Engine & Character UI)
// ============================================================================

export function computeSkillBase(skill: Coc7SkillDef, attributes: Attributes): number {
  if (skill.base === 'HALF_DEX') return Math.floor(attributes.DEX / 2);
  if (skill.base === 'EDU') return attributes.EDU;
  return skill.base;
}

export function buildBaseSkills(attributes: Attributes): Record<string, number> {
  const skills: Record<string, number> = {};
  for (const skill of COC7_SKILLS) {
    skills[skill.id] = computeSkillBase(skill, attributes);
  }
  return skills;
}

export function computeOccupationPoints(
  occupation: Coc7OccupationTemplate,
  attributes: Attributes
): number {
  const f = occupation.pointFormula;
  if (f.type === 'edu_x4') return attributes.EDU * 4;
  if (f.type === 'edu_x2_plus_attr_x2') return attributes.EDU * 2 + attributes[f.attr] * 2;
  const maxAlt = Math.max(...f.alt.map((k) => attributes[k]));
  return attributes.EDU * 2 + maxAlt * 2;
}

export function computeInterestPoints(attributes: Attributes): number {
  return attributes.INT * 2;
}

export function computeDamageBonusAndBuild(str: number, siz: number): { db: string; build: number } {
  const sum = str + siz;
  if (sum <= 64) return { db: '-2', build: -2 };
  if (sum <= 84) return { db: '-1', build: -1 };
  if (sum <= 124) return { db: '0', build: 0 };
  if (sum <= 164) return { db: '+1D4', build: 1 };
  if (sum <= 204) return { db: '+1D6', build: 2 };
  if (sum <= 284) return { db: '+2D6', build: 3 };
  if (sum <= 364) return { db: '+3D6', build: 4 };
  if (sum <= 444) return { db: '+4D6', build: 5 };
  return { db: '+5D6', build: 6 };
}

export function computeMov(attributes: Attributes, age: number): number {
  let mov = 8;
  if (attributes.DEX < attributes.SIZ && attributes.STR < attributes.SIZ) {
    mov = 7;
  } else if (attributes.DEX > attributes.SIZ && attributes.STR > attributes.SIZ) {
    mov = 9;
  }
  if (age >= 80) mov -= 5;
  else if (age >= 70) mov -= 4;
  else if (age >= 60) mov -= 3;
  else if (age >= 50) mov -= 2;
  else if (age >= 40) mov -= 1;
  return Math.max(1, mov);
}

export function computeInitialDerivedStats(
  attributes: Attributes,
  luck: number,
  age: number,
  cthulhuMythos = 0
): DerivedStats {
  const hpMax = Math.max(1, Math.floor((attributes.CON + attributes.SIZ) / 10));
  const mpMax = Math.floor(attributes.POW / 5);
  const sanMax = Math.max(0, 99 - cthulhuMythos);
  const san = Math.min(sanMax, attributes.POW);
  const { db, build } = computeDamageBonusAndBuild(attributes.STR, attributes.SIZ);
  const mov = computeMov(attributes, age);

  return {
    hp: hpMax,
    hpMax,
    mp: mpMax,
    mpMax,
    san,
    sanMax,
    sanStartOfDay: san,
    luck,
    mov,
    build,
    db,
  };
}
