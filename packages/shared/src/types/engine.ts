import { z } from 'zod';
import { CheckRequestSchema, CheckResultSchema, InvestigatorSheetSchema } from './coc.js';

// ============================================================================
// Engine Runtime State, World Clock, Save Tree, LLM Config & KP Output Protocol
// ============================================================================

export const ToolModeSchema = z.enum(['auto', 'native_tools', 'structured_tags']);
export type ToolMode = z.infer<typeof ToolModeSchema>;

export const LlmConfigSchema = z.object({
  baseUrl: z.string().url().default('https://api.openai.com/v1'),
  apiKey: z.string().min(1),
  kpModel: z.string().min(1).default('gpt-4o'),
  companionModel: z.string().optional(),
  summarizerModel: z.string().optional(),
  toolMode: ToolModeSchema.default('auto'),
  temperature: z.number().min(0).max(2).default(0.75),
  maxTokens: z.number().int().min(256).max(16384).default(2400),
  timeoutMs: z.number().int().min(5000).max(300000).default(90000),
  /** Periodic silent state-sync interval in player turns (0 = manual only, default 10). */
  stateSyncIntervalTurns: z.number().int().min(0).max(50).default(10),
});
export type LlmConfig = z.infer<typeof LlmConfigSchema>;

export const WorldClockSchema = z.object({
  actId: z.string().min(1),
  day: z.number().int().min(0),
  dateLabel: z.string().min(1),
  minuteOfDay: z.number().int().min(0).max(1439),
  timeSlot: z.enum(['late_night', 'dawn', 'morning', 'noon', 'afternoon', 'evening', 'night']),
  worldLayer: z.string().default('default'),
  loopCount: z.number().int().min(0).default(0),
});
export type WorldClock = z.infer<typeof WorldClockSchema>;

export const CompanionRuntimeStateSchema = z.object({
  companionId: z.string().min(1),
  trust: z.number().int().min(0).max(100),
  currentLocationId: z.string().optional(),
  alive: z.boolean().default(true),
  triggeredBeatIds: z.array(z.string()).default([]),
  triggeredHookIds: z.array(z.string()).default([]),
  revealedSecretIds: z.array(z.string()).default([]),
  /** Chronological private memories visible ONLY to this companion sub-agent. */
  privateLog: z.array(z.string()).default([]),
  /** Unread messages sent to the player via pager/phone/etc. */
  pendingMessages: z
    .array(
      z.object({
        id: z.string(),
        channel: z.string(),
        content: z.string(),
        sentAtLabel: z.string(),
        read: z.boolean().default(false),
        hookId: z.string().optional(),
      })
    )
    .default([]),
});
export type CompanionRuntimeState = z.infer<typeof CompanionRuntimeStateSchema>;

export const NarrativeMessageSchema = z.object({
  id: z.string().min(1),
  turnIndex: z.number().int().min(0),
  role: z.enum(['player', 'kp', 'companion', 'system']),
  speakerName: z.string().min(1),
  speakerId: z.string().optional(),
  content: z.string(),
  timestamp: z.string(),
  clockLabel: z.string().optional(),
  locationId: z.string().optional(),
  /** Public roll results attached to this turn (secret rolls are NEVER attached here). */
  publicCheckResults: z.array(CheckResultSchema).default([]),
  /** True when this KP reply is a fallback placeholder produced due to API disconnection/error. */
  isFallback: z.boolean().optional(),
  /** Sanitized short technical reason for fallback placeholder (spoiler-free). */
  fallbackReason: z.string().optional(),
});
export type NarrativeMessage = z.infer<typeof NarrativeMessageSchema>;

/** Server-only hidden KP log entry. Strictly prohibited in any player-facing DTO. */
export const HiddenKpLogEntrySchema = z.object({
  id: z.string().min(1),
  turnIndex: z.number().int().min(0),
  timestamp: z.string(),
  kpThought: z.string().default(''),
  appliedStatePatch: z.record(z.string(), z.unknown()).optional(),
  secretCheckResults: z.array(CheckResultSchema).default([]),
  firewallAlerts: z.array(z.string()).default([]),
  tokenUsage: z
    .object({
      promptTokens: z.number().int().min(0),
      completionTokens: z.number().int().min(0),
      cachedTokens: z.number().int().min(0).optional(),
    })
    .optional(),
});
export type HiddenKpLogEntry = z.infer<typeof HiddenKpLogEntrySchema>;

export const EpisodicMemoryEntrySchema = z.object({
  id: z.string().min(1),
  actId: z.string(),
  day: z.number().int(),
  clockRangeLabel: z.string(),
  locationIds: z.array(z.string()).default([]),
  summary: z.string().min(1),
  keyWitnessFacts: z.array(z.string()).default([]),
  createdAtTurn: z.number().int().min(0),
});
export type EpisodicMemoryEntry = z.infer<typeof EpisodicMemoryEntrySchema>;

export const GameStateSchema = z.object({
  sessionId: z.string().min(1),
  moduleId: z.string().min(1),
  moduleVersion: z.string().min(1),
  currentBranchNodeId: z.string().min(1),
  turnIndex: z.number().int().min(0).default(0),
  clock: WorldClockSchema,
  currentLocationId: z.string().min(1),
  currentSubAreaId: z.string().optional(),
  investigator: InvestigatorSheetSchema,
  flags: z.record(z.string(), z.boolean()).default({}),
  counters: z.record(z.string(), z.number()).default({}),
  customTrackers: z.record(z.string(), z.union([z.number(), z.boolean(), z.string(), z.array(z.string())])).default({}),
  unlockedLocationIds: z.array(z.string()).default([]),
  visitedLocationIds: z.array(z.string()).default([]),
  revealedSubAreaIds: z.array(z.string()).default([]),
  revealedMapOverlayIds: z.array(z.string()).default([]),
  acquiredClueIds: z.array(z.string()).default([]),
  triggeredEventIds: z.array(z.string()).default([]),
  completedEventIds: z.array(z.string()).default([]),
  npcStates: z
    .record(
      z.string(),
      z.object({
        alive: z.boolean().default(true),
        currentLocationId: z.string().optional(),
        attitudeDelta: z.number().int().default(0),
        metByPlayer: z.boolean().default(false),
        notes: z.array(z.string()).default([]),
      })
    )
    .default({}),
  companions: z.record(z.string(), CompanionRuntimeStateSchema).default({}),
  /** Pending public check awaiting player roll / luck / push confirmation. */
  pendingRoll: z.object({
    result: CheckResultSchema,
    directives: z.array(z.string()),
    pushJustification: z.string().optional(),
    originalValue: z.number().optional(),
    luckCost: z.number().optional(),
  }).optional(),
  pendingPublicCheck: CheckRequestSchema.nullable().default(null),
  /** If cinema combat is toggled on, minor mobs resolve narratively. */
  cinemaCombatEnabled: z.boolean().default(true),
  /** Set when player reaches the end of the currently playable phase (e.g. Phase 1 MVP). */
  phaseBoundaryReached: z
    .object({
      actId: z.string(),
      notice: z.string(),
    })
    .nullable()
    .default(null),
  episodicMemories: z.array(EpisodicMemoryEntrySchema).default([]),
});
export type GameState = z.infer<typeof GameStateSchema>;

export const SaveBranchNodeSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  parentNodeId: z.string().nullable(),
  label: z.string().min(1),
  kind: z.enum(['manual', 'auto_turn', 'act_milestone', 'loop_snapshot', 'branch_fork']),
  turnIndex: z.number().int().min(0),
  clockLabel: z.string(),
  locationName: z.string(),
  createdAt: z.string(),
});
export type SaveBranchNode = z.infer<typeof SaveBranchNodeSchema>;

export const SessionSummarySchema = z.object({
  sessionId: z.string().min(1),
  moduleId: z.string().min(1),
  moduleTitle: z.string().min(1),
  investigatorName: z.string().min(1),
  occupationName: z.string().min(1),
  turnIndex: z.number().int().min(0),
  clockLabel: z.string(),
  locationLabel: z.string(),
  updatedAt: z.string(),
  createdAt: z.string(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

// ============================================================================
// Structured KP Turn Output Contract (Multi-Channel Isolation)
// ============================================================================

export const KpStatePatchSchema = z.object({
  advanceMinutes: z.number().int().min(0).max(720).optional(),
  moveToLocationId: z.string().optional(),
  moveToSubAreaId: z.string().optional(),
  setFlags: z.record(z.string(), z.boolean()).optional(),
  incCounters: z.record(z.string(), z.number()).optional(),
  deltaTrackers: z.record(z.string(), z.number()).optional(),
  grantClueIds: z.array(z.string()).optional(),
  grantItemIds: z.array(z.string()).optional(),
  grantCustomItems: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().default(''),
        category: z
          .enum(['weapon', 'tool', 'document', 'key', 'consumable', 'relic', 'misc'])
          .default('misc'),
      })
    )
    .optional(),
  removeItemIds: z.array(z.string()).optional(),
  unlockLocationIds: z.array(z.string()).optional(),
  revealSubAreaIds: z.array(z.string()).optional(),
  revealMapOverlayIds: z.array(z.string()).optional(),
  completeEventIds: z.array(z.string()).optional(),
  hpDelta: z.number().int().optional(),
  mpDelta: z.number().int().optional(),
  sanDelta: z.number().int().optional(),
  npcUpdates: z
    .array(
      z.object({
        npcId: z.string(),
        alive: z.boolean().optional(),
        metByPlayer: z.boolean().optional(),
        attitudeDelta: z.number().int().optional(),
        note: z.string().optional(),
      })
    )
    .optional(),
  companionTrustDelta: z.record(z.string(), z.number().int()).optional(),
  dynamicNote: z.string().optional(),
});
export type KpStatePatch = z.infer<typeof KpStatePatchSchema>;

export const KpTurnEnvelopeSchema = z.object({
  /** Private KP reasoning; strictly stripped before reaching the client. */
  kpThought: z.string().default(''),
  /** Whitelisted state mutations validated by engine-core before persistence. */
  statePatch: KpStatePatchSchema.optional(),
  /** Optional public check request pausing narrative until player rolls. */
  requestPublicCheck: CheckRequestSchema.omit({ checkId: true }).optional(),
  /** Optional secret checks resolved immediately on the server without telling the player. */
  requestSecretChecks: z.array(CheckRequestSchema.omit({ checkId: true })).optional(),
  /** Player-visible narrative strictly scoped to investigator POV. */
  playerNarrative: z.string().min(1),
});
export type KpTurnEnvelope = z.infer<typeof KpTurnEnvelopeSchema>;
