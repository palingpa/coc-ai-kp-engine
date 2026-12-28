import { z } from 'zod';

// ============================================================================
// CoC 7th Core Attributes, Derived Stats, Character Sheet & Dice Contracts
// ============================================================================

export const AttributeKeySchema = z.enum([
  'STR',
  'CON',
  'SIZ',
  'DEX',
  'APP',
  'INT',
  'POW',
  'EDU',
]);
export type AttributeKey = z.infer<typeof AttributeKeySchema>;

export const AttributesSchema = z.object({
  STR: z.number().int().min(1).max(999),
  CON: z.number().int().min(1).max(999),
  SIZ: z.number().int().min(1).max(999),
  DEX: z.number().int().min(1).max(999),
  APP: z.number().int().min(1).max(999),
  INT: z.number().int().min(1).max(999),
  POW: z.number().int().min(1).max(999),
  EDU: z.number().int().min(1).max(999),
});
export type Attributes = z.infer<typeof AttributesSchema>;

export const DamageBonusSchema = z.enum([
  '-2',
  '-1',
  '0',
  '+1D4',
  '+1D6',
  '+2D6',
  '+3D6',
  '+4D6',
  '+5D6',
]);
export type DamageBonus = z.infer<typeof DamageBonusSchema>;

export const DerivedStatsSchema = z.object({
  hp: z.number().int().min(0),
  hpMax: z.number().int().min(1),
  mp: z.number().int().min(0),
  mpMax: z.number().int().min(0),
  san: z.number().int().min(0).max(99),
  sanMax: z.number().int().min(0).max(99),
  sanStartOfDay: z.number().int().min(0).max(99),
  luck: z.number().int().min(0).max(99),
  mov: z.number().int().min(1).max(20),
  build: z.number().int().min(-2).max(20),
  db: z.string(), // e.g. '-2', '-1', '0', '+1D4', '+1D6', '+2D6'
});
export type DerivedStats = z.infer<typeof DerivedStatsSchema>;

export const InsanityStateSchema = z.enum([
  'sane',
  'bout_of_madness',
  'underlying_temporary',
  'indefinite',
  'permanent',
]);
export type InsanityState = z.infer<typeof InsanityStateSchema>;

export const HealthConditionSchema = z.object({
  majorWound: z.boolean().default(false),
  dying: z.boolean().default(false),
  unconscious: z.boolean().default(false),
  dead: z.boolean().default(false),
  insanityState: InsanityStateSchema.default('sane'),
  temporaryInsanityRemainingRounds: z.number().int().min(0).default(0),
  phobias: z.array(z.string()).default([]),
  manias: z.array(z.string()).default([]),
  dailySanLoss: z.number().int().min(0).default(0),
  mythosHardened: z.boolean().default(false),
});
export type HealthCondition = z.infer<typeof HealthConditionSchema>;

export const InvestigatorBackstorySchema = z.object({
  personalDescription: z.string().default(''),
  ideologyBeliefs: z.string().default(''),
  significantPeople: z.string().default(''),
  meaningfulLocations: z.string().default(''),
  treasuredPossessions: z.string().default(''),
  traits: z.string().default(''),
  injuriesScars: z.string().default(''),
  notes: z.string().default(''),
});
export type InvestigatorBackstory = z.infer<typeof InvestigatorBackstorySchema>;

export const InventoryItemSchema = z.object({
  id: z.string().min(1),
  templateId: z.string().optional(),
  name: z.string().min(1),
  category: z.enum(['weapon', 'tool', 'document', 'key', 'consumable', 'relic', 'misc']).default('misc'),
  quantity: z.number().int().min(1).default(1),
  description: z.string().default(''),
  damage: z.string().optional(), // e.g. "1D10"
  range: z.string().optional(),
  ammo: z.number().int().min(0).optional(),
  ammoMax: z.number().int().min(0).optional(),
  tags: z.array(z.string()).default([]), // e.g. ['enchanted', 'firearm']
  equipped: z.boolean().default(false),
});
export type InventoryItem = z.infer<typeof InventoryItemSchema>;

export const InvestigatorSheetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  playerSlotId: z.string().default('investigator_1'),
  gender: z.string().default(''),
  age: z.number().int().min(15).max(90).default(28),
  residence: z.string().default(''),
  birthplace: z.string().default(''),
  occupationId: z.string().min(1),
  occupationName: z.string().min(1),
  creditRating: z.number().int().min(0).max(99).default(15),
  attributes: AttributesSchema,
  derived: DerivedStatsSchema,
  condition: HealthConditionSchema,
  /** Skill dictionary keyed by canonical skillId (e.g. 'spot_hidden', 'library_use', 'firearms_handgun'). */
  skills: z.record(z.string(), z.number().int().min(0).max(99)),
  /** Skills marked for investigator development check after a successful roll. */
  checkedSkills: z.array(z.string()).default([]),
  backstory: InvestigatorBackstorySchema,
  inventory: z.array(InventoryItemSchema).default([]),
  knownSpells: z.array(z.string()).default([]),
  armor: z.number().int().min(0).default(0),
  /** Optional custom attribute modifiers granted by module rule hooks (e.g. buffs/curses). */
  customModifiers: z.record(z.string(), z.number()).default({}),
});
export type InvestigatorSheet = z.infer<typeof InvestigatorSheetSchema>;

// ============================================================================
// CoC 7th Check & Dice Resolution Contracts
// ============================================================================

export const CheckDifficultySchema = z.enum(['regular', 'hard', 'extreme']);
export type CheckDifficulty = z.infer<typeof CheckDifficultySchema>;

export const CheckOutcomeLevelSchema = z.enum([
  'critical',
  'extreme_success',
  'hard_success',
  'regular_success',
  'failure',
  'fumble',
]);
export type CheckOutcomeLevel = z.infer<typeof CheckOutcomeLevelSchema>;

export const CheckVisibilitySchema = z.enum(['public', 'secret']);
export type CheckVisibility = z.infer<typeof CheckVisibilitySchema>;

export const CheckRequestSchema = z.object({
  checkId: z.string().min(1),
  actorId: z.string().min(1), // investigatorId or npcId
  actorName: z.string().min(1),
  kind: z.enum(['skill', 'attribute', 'luck', 'san', 'opposed', 'damage', 'custom_dice']),
  skillId: z.string().optional(),
  skillName: z.string().min(1),
  targetValue: z.number().int().min(0).max(999),
  difficulty: CheckDifficultySchema.default('regular'),
  bonusDice: z.number().int().min(0).max(2).default(0),
  penaltyDice: z.number().int().min(0).max(2).default(0),
  visibility: CheckVisibilitySchema.default('public'),
  pushable: z.boolean().default(true),
  canSpendLuck: z.boolean().default(true),
  isPushed: z.boolean().default(false),
  reason: z.string().min(1),
  /** For SAN checks: dice formulas on success / failure, e.g. '0' / '1D6' */
  sanLossOnSuccess: z.string().optional(),
  sanLossOnFailure: z.string().optional(),
  /** For damage / custom dice: e.g. '1D10', '1D3+1D4' */
  diceFormula: z.string().optional(),
  /** Optional opponent reference for opposed checks */
  opposedBy: z
    .object({
      actorId: z.string(),
      actorName: z.string(),
      skillName: z.string(),
      targetValue: z.number().int().min(0).max(999),
    })
    .optional(),
});
export type CheckRequest = z.infer<typeof CheckRequestSchema>;

export const CheckResultSchema = z.object({
  checkId: z.string().min(1),
  request: CheckRequestSchema,
  /** Final chosen 1D100 value (or summed total for damage/custom_dice). */
  rolledValue: z.number().int(),
  /** Individual tens/units/dice values for transparent UI rendering. */
  diceDetail: z.object({
    unitsDie: z.number().int().optional(),
    tensDice: z.array(z.number().int()).optional(),
    chosenTens: z.number().int().optional(),
    rawRolls: z.array(z.number().int()).optional(),
    formula: z.string().optional(),
  }),
  effectiveThreshold: z.number().int(),
  success: z.boolean(),
  outcomeLevel: CheckOutcomeLevelSchema,
  luckSpent: z.number().int().min(0).default(0),
  isPushed: z.boolean().default(false),
  sanLost: z.number().int().min(0).optional(),
  triggeredInsanity: z.enum(['none', 'temporary', 'indefinite', 'permanent']).optional(),
  opposedResult: z
    .object({
      opponentRoll: z.number().int(),
      opponentOutcome: CheckOutcomeLevelSchema,
      winner: z.enum(['actor', 'opponent', 'tie']),
    })
    .optional(),
  timestamp: z.string(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const CharacterCreationDraftSchema = z.object({
  name: z.string().min(1).max(60),
  gender: z.string().max(20).default(''),
  age: z.number().int().min(15).max(90).default(28),
  residence: z.string().max(80).default(''),
  birthplace: z.string().max(80).default(''),
  occupationId: z.string().min(1),
  attributes: AttributesSchema,
  luck: z.number().int().min(15).max(99),
  /** Allocation of occupation skill points: skillId -> added points above base */
  occupationSkillPoints: z.record(z.string(), z.number().int().min(0)),
  /** Allocation of personal interest skill points: skillId -> added points above base */
  interestSkillPoints: z.record(z.string(), z.number().int().min(0)),
  creditRating: z.number().int().min(0).max(99),
  backstory: InvestigatorBackstorySchema.partial().default({}),
});
export type CharacterCreationDraft = z.infer<typeof CharacterCreationDraftSchema>;
