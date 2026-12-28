import { z } from 'zod';

// ============================================================================
// Generic Module Pack Schema (100% Scenario-Agnostic & Decoupled)
// ============================================================================

/**
 * Information security & spoiler isolation tiers:
 * - L0: Public pre-game / player-safe info (can always be shown to the player)
 * - L1: Discoverable in-play info (revealed only once unlocked via flags/clues)
 * - L2: Deep campaign truth / hidden NPC agendas (KP-only until specific act/flag)
 * - L3: Ultimate meta-truth / end-game twist (physically stripped from KP context
 *       during early acts to prevent implicit tone spoilers)
 */
export const SpoilerTierSchema = z.enum(['L0', 'L1', 'L2', 'L3']);
export type SpoilerTier = z.infer<typeof SpoilerTierSchema>;

export const MapVisibilitySchema = z.enum(['public', 'kp_only']);
export type MapVisibility = z.infer<typeof MapVisibilitySchema>;

/**
 * Declarative multi-dimensional state condition.
 * Supports multi-act campaigns, multi-day timelines, time slots, alternate world layers,
 * loops/iterations, boolean flags, numeric counters, clues, items, and custom trackers.
 */
export const StateConditionSchema = z.object({
  actId: z.union([z.string(), z.array(z.string())]).optional(),
  day: z.union([z.number().int(), z.array(z.number().int())]).optional(),
  dayGte: z.number().int().optional(),
  dayLte: z.number().int().optional(),
  timeSlot: z.union([z.string(), z.array(z.string())]).optional(),
  minuteGte: z.number().int().min(0).max(1439).optional(),
  minuteLte: z.number().int().min(0).max(1439).optional(),
  worldLayer: z.union([z.string(), z.array(z.string())]).optional(),
  loopCount: z.number().int().min(0).optional(),
  loopCountGte: z.number().int().min(0).optional(),
  loopCountLte: z.number().int().min(0).optional(),
  flagsAll: z.array(z.string()).optional(),
  flagsAny: z.array(z.string()).optional(),
  flagsNone: z.array(z.string()).optional(),
  cluesAll: z.array(z.string()).optional(),
  cluesNone: z.array(z.string()).optional(),
  itemsAll: z.array(z.string()).optional(),
  locationIs: z.union([z.string(), z.array(z.string())]).optional(),
  countersGte: z.record(z.string(), z.number()).optional(),
  countersLte: z.record(z.string(), z.number()).optional(),
  trackersGte: z.record(z.string(), z.number()).optional(),
  trackersLte: z.record(z.string(), z.number()).optional(),
  npcAlive: z.array(z.string()).optional(),
  npcDead: z.array(z.string()).optional(),
  companionTrustGte: z.record(z.string(), z.number()).optional(),
});
export type StateCondition = z.infer<typeof StateConditionSchema>;

export const StateEffectSchema = z.object({
  setFlags: z.record(z.string(), z.boolean()).optional(),
  incCounters: z.record(z.string(), z.number()).optional(),
  setCounters: z.record(z.string(), z.number()).optional(),
  deltaTrackers: z.record(z.string(), z.number()).optional(),
  setTrackers: z.record(z.string(), z.number()).optional(),
  grantClues: z.array(z.string()).optional(),
  grantItems: z.array(z.string()).optional(),
  removeItems: z.array(z.string()).optional(),
  unlockLocations: z.array(z.string()).optional(),
  revealMapOverlays: z.array(z.string()).optional(),
  revealSubAreas: z.array(z.string()).optional(),
  advanceMinutes: z.number().int().optional(),
  setWorldLayer: z.string().optional(),
  setActId: z.string().optional(),
  setDay: z.number().int().optional(),
  incLoopCount: z.number().int().optional(),
  setLocationId: z.string().optional(),
  setSubAreaId: z.string().optional(),
  deltaCompanionTrust: z.record(z.string(), z.number()).optional(),
  sanDelta: z.number().int().optional(),
  hpDelta: z.number().int().optional(),
  mpDelta: z.number().int().optional(),
});
export type StateEffect = z.infer<typeof StateEffectSchema>;

// ============================================================================
// Custom Trackers & Declarative Rule Hooks
// ============================================================================

export const CustomTrackerDefSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().default(''),
  valueType: z.enum(['number', 'boolean', 'enum', 'list']).default('number'),
  initialValue: z.union([z.number(), z.boolean(), z.string(), z.array(z.string())]),
  min: z.number().optional(),
  max: z.number().optional(),
  enumValues: z.array(z.string()).optional(),
  spoilerTier: SpoilerTierSchema.default('L1'),
  visibleToPlayer: z.boolean().default(false),
  unlockCondition: StateConditionSchema.optional(),
  /** Thresholds that automatically trigger alerts, dice penalties, or KP directives. */
  thresholds: z
    .array(
      z.object({
        valueGte: z.number(),
        label: z.string(),
        kpDirective: z.string(),
        effects: StateEffectSchema.optional(),
      })
    )
    .default([]),
});
export type CustomTrackerDef = z.infer<typeof CustomTrackerDefSchema>;

export const RuleHookTriggerSchema = z.enum([
  'on_turn_start',
  'on_time_advance',
  'on_location_enter',
  'on_check_before',
  'on_check_after',
  'on_damage_before',
  'on_player_death',
  'on_san_loss',
  'on_item_use',
  'on_act_transition',
  'on_loop_reset',
]);
export type RuleHookTrigger = z.infer<typeof RuleHookTriggerSchema>;

export const RuleHookDefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  trigger: RuleHookTriggerSchema,
  spoilerTier: SpoilerTierSchema.default('L2'),
  condition: StateConditionSchema.optional(),
  /**
   * Generic declarative rule action types:
   * - periodic_penalty: e.g. hourly escalating check/SAN/attribute penalty timer
   * - death_interceptor: e.g. intercept lethal state, apply SAN roll, trigger timeline/loop branch
   * - damage_resistance: e.g. require specific weapon tag (such as 'enchanted') or halve damage
   * - check_modifier: e.g. impose bonus/penalty dice or elevate required difficulty
   * - ending_switch: e.g. record a major branch flag affecting late-game outcomes
   * - custom_directive: inject a deterministic KP rule reminder when condition holds
   */
  actionType: z.enum([
    'periodic_penalty',
    'death_interceptor',
    'damage_resistance',
    'check_modifier',
    'ending_switch',
    'custom_directive',
  ]),
  params: z.record(z.string(), z.unknown()).default({}),
  kpDirective: z.string().optional(),
  effects: StateEffectSchema.optional(),
});
export type RuleHookDef = z.infer<typeof RuleHookDefSchema>;

// ============================================================================
// Maps & Spatial Topology (Visual Assets + Pure-Text Spatial Graph for LLM)
// ============================================================================

export const NormalizedPointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});
export type NormalizedPoint = z.infer<typeof NormalizedPointSchema>;

export const MapFogZoneSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** Polygon vertices in normalized [0..1] coordinates relative to the map image. */
  polygon: z.array(NormalizedPointSchema).min(3),
  revealCondition: StateConditionSchema.optional(),
  revealedByDefault: z.boolean().default(false),
});
export type MapFogZone = z.infer<typeof MapFogZoneSchema>;

export const MapOverlayLayerSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  spoilerTier: SpoilerTierSchema.default('L1'),
  unlockCondition: StateConditionSchema,
  /** Optional SVG polyline / polygon geometry drawn over the public map image. */
  lines: z
    .array(
      z.object({
        points: z.array(NormalizedPointSchema).min(2),
        stroke: z.string().default('#ef4444'),
        dashed: z.boolean().default(false),
        label: z.string().optional(),
      })
    )
    .default([]),
  annotations: z
    .array(
      z.object({
        point: NormalizedPointSchema,
        text: z.string(),
        unlockCondition: StateConditionSchema.optional(),
      })
    )
    .default([]),
  playerNote: z.string().optional(),
});
export type MapOverlayLayer = z.infer<typeof MapOverlayLayerSchema>;

export const MapAssetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(['overworld', 'region', 'interior']),
  /** Relative path under module pack's assets/maps/ (e.g. 'public/city_pl.jpg'). */
  filePath: z.string().min(1),
  visibility: MapVisibilitySchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Whether the frontend should apply dark-mode blueprint inversion filter (ideal for black-on-white floorplans). */
  invertForDarkMode: z.boolean().default(false),
  fogZones: z.array(MapFogZoneSchema).default([]),
  overlayLayers: z.array(MapOverlayLayerSchema).default([]),
});
export type MapAsset = z.infer<typeof MapAssetSchema>;

export const SubAreaNodeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  publicAlias: z.string().optional(),
  /** Spatial topology text consumed by the KP LLM (because LLMs cannot directly see rendered frontend maps). */
  spatialDescription: z.string().min(1),
  connectedSubAreaIds: z.array(z.string()).default([]),
  lockRule: z.string().optional(),
  requiredItemIds: z.array(z.string()).default([]),
  mapPosition: NormalizedPointSchema.optional(),
  fogZoneId: z.string().optional(),
  clueIds: z.array(z.string()).default([]),
  stateOverrides: z
    .array(
      z.object({
        when: StateConditionSchema,
        spatialDescription: z.string().optional(),
        lockRule: z.string().optional(),
        clueIds: z.array(z.string()).optional(),
        kpNote: z.string().optional(),
      })
    )
    .default([]),
});
export type SubAreaNode = z.infer<typeof SubAreaNodeSchema>;

export const MapLocationSchema = z.object({
  id: z.string().min(1),
  /** Optional numeric/code marker index on the overworld map (e.g. '1', '20'). */
  mapCode: z.string().optional(),
  /** Canonical name (shown only after reveal, or immediately if no publicAlias). */
  name: z.string().min(1),
  /** Spoiler-safe initial label before investigation confirms true identity. */
  publicAlias: z.string().optional(),
  revealTrueNameCondition: StateConditionSchema.optional(),
  spoilerTier: SpoilerTierSchema.default('L0'),
  unlockedByDefault: z.boolean().default(false),
  unlockCondition: StateConditionSchema.optional(),
  /** Coordinates on the overworld map in normalized [0..1] space. */
  overworldCoord: NormalizedPointSchema.optional(),
  /** Optional linked region/interior map asset ID (multiple locations may reuse one template map). */
  interiorMapAssetId: z.string().optional(),
  interiorDisplayTitle: z.string().optional(),
  /** Travel time in minutes from city center or default travel cost. */
  defaultTravelMinutes: z.number().int().min(0).default(20),
  connectedLocationIds: z.array(z.string()).default([]),
  baseDescription: z.string().min(1),
  accessRules: z.string().optional(),
  kpNotes: z.string().optional(),
  subAreas: z.array(SubAreaNodeSchema).default([]),
  clueIds: z.array(z.string()).default([]),
  defaultNpcIds: z.array(z.string()).default([]),
  stateOverrides: z
    .array(
      z.object({
        when: StateConditionSchema,
        description: z.string().optional(),
        accessRules: z.string().optional(),
        kpNotes: z.string().optional(),
        npcIdsPresent: z.array(z.string()).optional(),
        clueIds: z.array(z.string()).optional(),
      })
    )
    .default([]),
});
export type MapLocation = z.infer<typeof MapLocationSchema>;

// ============================================================================
// Entities: NPCs, Clues, Items, Spells, Events, Companions
// ============================================================================

export const NpcCombatStatsSchema = z.object({
  STR: z.number().int().optional(),
  CON: z.number().int().optional(),
  SIZ: z.number().int().optional(),
  DEX: z.number().int().optional(),
  APP: z.number().int().optional(),
  INT: z.number().int().optional(),
  POW: z.number().int().optional(),
  EDU: z.number().int().optional(),
  hp: z.number().int().optional(),
  mp: z.number().int().optional(),
  san: z.number().int().optional(),
  mov: z.number().int().optional(),
  build: z.number().int().optional(),
  db: z.string().optional(),
  armor: z.union([z.number().int(), z.string()]).optional(),
  skills: z.record(z.string(), z.number().int()).default({}),
  attacks: z
    .array(
      z.object({
        name: z.string(),
        skillValue: z.number().int(),
        damage: z.string(),
        notes: z.string().optional(),
      })
    )
    .default([]),
  sanLossFormula: z.string().optional(),
  specialAbilities: z.array(z.string()).default([]),
});
export type NpcCombatStats = z.infer<typeof NpcCombatStatsSchema>;

export const NpcEntitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  faction: z.string().default('neutral'),
  role: z.string().default(''),
  isCreature: z.boolean().default(false),
  spoilerTier: SpoilerTierSchema.default('L1'),
  publicAppearance: z.string().min(1),
  signatureQuote: z.string().optional(),
  personalityAndVoice: z.string().default(''),
  attitudeToPlayer: z.string().default(''),
  /** Specific rule overrides when interacting with this NPC (e.g. 'Psychology requires Hard success'). */
  interactionRuleNotes: z.array(z.string()).default([]),
  hiddenAgenda: z.string().default(''),
  hiddenAgendaSpoilerTier: SpoilerTierSchema.default('L2'),
  secrets: z
    .array(
      z.object({
        id: z.string(),
        content: z.string(),
        spoilerTier: SpoilerTierSchema.default('L2'),
        unlockCondition: StateConditionSchema.optional(),
      })
    )
    .default([]),
  schedule: z
    .array(
      z.object({
        when: StateConditionSchema,
        locationId: z.string(),
        subAreaId: z.string().optional(),
        activity: z.string(),
        accessibleToPlayer: z.boolean().default(true),
      })
    )
    .default([]),
  stats: NpcCombatStatsSchema.optional(),
});
export type NpcEntity = z.infer<typeof NpcEntitySchema>;

export const ClueEntitySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: z.enum(['document', 'testimony', 'physical', 'mythos_tome', 'vision', 'digital', 'misc']).default('physical'),
  spoilerTier: SpoilerTierSchema.default('L1'),
  /** Short player-safe title & summary shown on the Clue Board once acquired. */
  playerSummary: z.string().min(1),
  playerFullText: z.string().optional(),
  /** KP-only context explaining what this clue implies or connects to. */
  kpContext: z.string().default(''),
  discoveryCheck: z
    .object({
      skillId: z.string(),
      skillName: z.string(),
      difficulty: z.enum(['regular', 'hard', 'extreme']).default('regular'),
      autoSuccessIf: StateConditionSchema.optional(),
    })
    .optional(),
  studyRules: z
    .object({
      timeMinutes: z.number().int().min(0).default(0),
      sanLossFormula: z.string().optional(),
      mythosGainInitial: z.number().int().min(0).optional(),
      mythosGainFull: z.number().int().min(0).optional(),
      grantsSpellIds: z.array(z.string()).default([]),
    })
    .optional(),
  onAcquireEffects: StateEffectSchema.optional(),
  relatedClueIds: z.array(z.string()).default([]),
  relatedLocationIds: z.array(z.string()).default([]),
});
export type ClueEntity = z.infer<typeof ClueEntitySchema>;

export const ItemEntitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(['weapon', 'tool', 'document', 'key', 'consumable', 'relic', 'misc']).default('misc'),
  spoilerTier: SpoilerTierSchema.default('L1'),
  playerDescription: z.string().min(1),
  kpHiddenProperties: z.string().default(''),
  damage: z.string().optional(),
  range: z.string().optional(),
  ammoMax: z.number().int().min(0).optional(),
  tags: z.array(z.string()).default([]),
  onUseEffects: StateEffectSchema.optional(),
});
export type ItemEntity = z.infer<typeof ItemEntitySchema>;

export const SpellEntitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  spoilerTier: SpoilerTierSchema.default('L2'),
  mpCost: z.string().default('0'),
  sanCost: z.string().default('0'),
  castingTime: z.string().default('1 round'),
  learnDifficulty: z.enum(['regular', 'hard', 'extreme']).default('hard'),
  learnTimeDice: z.string().default('1D3 hours'),
  effectDescription: z.string().min(1),
  kpWarnings: z.string().optional(),
});
export type SpellEntity = z.infer<typeof SpellEntitySchema>;

export const SceneEventSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  actId: z.string().min(1),
  kind: z.enum(['opening', 'mandatory_beat', 'crisis', 'side_quest', 'interlude', 'transition', 'ending']),
  spoilerTier: SpoilerTierSchema.default('L1'),
  triggerCondition: StateConditionSchema,
  onceOnly: z.boolean().default(true),
  priority: z.number().int().default(50),
  /** Narrative guidance injected into KP prompt when this event activates. */
  kpDirective: z.string().min(1),
  /** Optional verbatim opening/read-aloud text for high-precision key beats. */
  readAloudText: z.string().optional(),
  onTriggerEffects: StateEffectSchema.optional(),
  completionFlag: z.string().optional(),
});
export type SceneEvent = z.infer<typeof SceneEventSchema>;

// ============================================================================
// AI Companion Profile (Isolated-POV Sub-Agents for Multi-HO Solo Play)
// ============================================================================

export const CompanionProfileSchema = z.object({
  id: z.string().min(1),
  slotId: z.string().min(1), // e.g. 'investigator_2'
  name: z.string().min(1),
  roleLabel: z.string().default('同行调查员'),
  /** Public persona visible to the player and used when introducing the companion. */
  publicPersona: z.string().min(1),
  speechStyle: z.string().default(''),
  contactChannel: z.string().default('BP机 / 电话'),
  initialTrust: z.number().int().min(0).max(100).default(30),
  /** Strict isolated knowledge that ONLY this companion sub-agent may read. */
  privateKnowledge: z.array(z.string()).default([]),
  /** Secrets the companion intentionally conceals until trust/condition thresholds are met. */
  privateSecrets: z
    .array(
      z.object({
        id: z.string(),
        summary: z.string(),
        minTrustToHint: z.number().int().min(0).max(100).default(50),
        minTrustToReveal: z.number().int().min(0).max(100).default(80),
        revealCondition: StateConditionSchema.optional(),
      })
    )
    .default([]),
  /** Explicit boundary: truths this companion does NOT know and must NEVER mention. */
  forbiddenKnowledge: z.array(z.string()).default([]),
  /** Background progression beats executed deterministically as world clock advances. */
  offlineBeats: z
    .array(
      z.object({
        id: z.string(),
        when: StateConditionSchema,
        privateProgressSummary: z.string(),
        shareableSummary: z.string().optional(),
        effects: StateEffectSchema.optional(),
      })
    )
    .default([]),
  /** Active cooperative hooks (e.g. pager/phone invites) that pull the solo player into this companion's arc. */
  cooperativeHooks: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        when: StateConditionSchema,
        channel: z.string().default('BP机留言'),
        incomingMessage: z.string().min(1),
        targetLocationId: z.string().optional(),
        kpSceneGuidance: z.string().min(1),
        rewardTrustDelta: z.number().int().default(15),
        completionFlag: z.string().optional(),
      })
    )
    .default([]),
  stats: NpcCombatStatsSchema.optional(),
});
export type CompanionProfile = z.infer<typeof CompanionProfileSchema>;

// ============================================================================
// Module Manifest & Full Pack Container
// ============================================================================

export const ActDefinitionSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().min(0),
  title: z.string().min(1),
  /** Spoiler-safe player-facing act label (e.g. '序幕', '第一幕'). */
  publicTitle: z.string().min(1),
  /** Whether this act is compiled & playable in the current pack distribution. */
  playable: z.boolean().default(true),
  /** Highest spoiler tier allowed inside the KP prompt during this act (physically crops L3 in Act 0/1). */
  maxKpSpoilerTier: SpoilerTierSchema.default('L2'),
  kpActOverview: z.string().default(''),
  /** Terms physically blocked from narrative output unless corresponding unlock flag is set. */
  redactRules: z
    .array(
      z.object({
        terms: z.array(z.string().min(1)).min(1),
        allowIfFlag: z.string().optional(),
        allowIfCondition: StateConditionSchema.optional(),
      })
    )
    .default([]),
  /** Optional milestone text displayed when the player finishes the final playable act of an incremental release. */
  phaseEndNotice: z.string().optional(),
});
export type ActDefinition = z.infer<typeof ActDefinitionSchema>;

export const PlayerCreationGuideSchema = z.object({
  /** L0-only public intro shown to the player before creating their investigator. */
  publicHook: z.string().min(1),
  eraAndSetting: z.string().min(1),
  recommendedOccupations: z.array(z.string()).default([]),
  recommendedSkills: z.array(z.string()).default([]),
  creationConstraints: z.array(z.string()).default([]),
  defaultResidence: z.string().optional(),
  /** Optional starting items automatically added at game start (L0-safe or revealed at opening scene). */
  startingItemIds: z.array(z.string()).default([]),
});
export type PlayerCreationGuide = z.infer<typeof PlayerCreationGuideSchema>;

export const ModuleManifestSchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  id: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  version: z.string().min(1),
  author: z.string().default(''),
  license: z.string().default(''),
  ruleset: z.literal('CoC-7th'),
  era: z.string().min(1),
  tags: z.array(z.string()).default([]),
  /** L0 spoiler-free summary safe to render in the module selector UI. */
  publicSummary: z.string().min(1),
  playerCreationGuide: PlayerCreationGuideSchema,
  initialClock: z.object({
    actId: z.string().min(1),
    day: z.number().int().min(0),
    dateLabel: z.string().min(1),
    minuteOfDay: z.number().int().min(0).max(1439),
    worldLayer: z.string().default('default'),
    loopCount: z.number().int().min(0).default(0),
  }),
  initialLocationId: z.string().min(1),
  initialSubAreaId: z.string().optional(),
  supportedFeatures: z.object({
    hasInteractiveMaps: z.boolean().default(true),
    hasCompanions: z.boolean().default(false),
    hasMultiWorldLayers: z.boolean().default(false),
    hasLoopMechanics: z.boolean().default(false),
    hasCinemaCombatOption: z.boolean().default(true),
  }),
  acts: z.array(ActDefinitionSchema).min(1),
  /** Relative JSON data file references within the module pack directory. */
  dataFiles: z.object({
    maps: z.string().default('data/maps.json'),
    locations: z.string().default('data/locations.json'),
    npcs: z.string().default('data/npcs.json'),
    clues: z.string().default('data/clues.json'),
    items: z.string().default('data/items.json'),
    spells: z.string().default('data/spells.json'),
    events: z.string().default('data/events.json'),
    companions: z.string().default('data/companions.json'),
    rules: z.string().default('data/rules.json'),
    background: z.string().default('data/background.json'),
  }),
});
export type ModuleManifest = z.infer<typeof ModuleManifestSchema>;

export const ModuleBackgroundSliceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  spoilerTier: SpoilerTierSchema,
  actIds: z.array(z.string()).default([]), // empty means eligible whenever spoilerTier permits
  unlockCondition: StateConditionSchema.optional(),
  content: z.string().min(1),
});
export type ModuleBackgroundSlice = z.infer<typeof ModuleBackgroundSliceSchema>;

export const ModuleRulesFileSchema = z.object({
  customTrackers: z.array(CustomTrackerDefSchema).default([]),
  ruleHooks: z.array(RuleHookDefSchema).default([]),
  kpStyleGuidelines: z.array(z.string()).default([]),
  globalRedactRules: z
    .array(
      z.object({
        terms: z.array(z.string().min(1)).min(1),
        allowIfFlag: z.string().optional(),
        allowIfCondition: StateConditionSchema.optional(),
      })
    )
    .default([]),
});
export type ModuleRulesFile = z.infer<typeof ModuleRulesFileSchema>;

export const LoadedModulePackSchema = z.object({
  manifest: ModuleManifestSchema,
  maps: z.array(MapAssetSchema),
  locations: z.array(MapLocationSchema),
  npcs: z.array(NpcEntitySchema),
  clues: z.array(ClueEntitySchema),
  items: z.array(ItemEntitySchema),
  spells: z.array(SpellEntitySchema),
  events: z.array(SceneEventSchema),
  companions: z.array(CompanionProfileSchema),
  rules: ModuleRulesFileSchema,
  backgroundSlices: z.array(ModuleBackgroundSliceSchema),
});
export type LoadedModulePack = z.infer<typeof LoadedModulePackSchema>;
