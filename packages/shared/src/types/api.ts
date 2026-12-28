import { z } from 'zod';
import {
  CharacterCreationDraftSchema,
  CheckRequestSchema,
  CheckResultSchema,
  InvestigatorSheetSchema,
} from './coc.js';
import {
  LlmConfigSchema,
  NarrativeMessageSchema,
  SaveBranchNodeSchema,
  SessionSummarySchema,
  ToolModeSchema,
} from './engine.js';
import {
  NormalizedPointSchema,
  PlayerCreationGuideSchema,
} from './module.js';

// ============================================================================
// REST + SSE API Contracts (Strict Physical Spoiler Stripping at Type Level)
//
// RULE: No L1-L3 locked data, no kp_thought, no secretCheckResults, and no
// kp_only map paths may ever appear in any Public* DTO defined here.
// ============================================================================

export const PublicModuleSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  version: z.string(),
  author: z.string(),
  license: z.string(),
  ruleset: z.literal('CoC-7th'),
  era: z.string(),
  tags: z.array(z.string()),
  publicSummary: z.string(),
  playerCreationGuide: PlayerCreationGuideSchema,
  playableActsCount: z.number().int().min(1),
  totalActsCount: z.number().int().min(1),
  supportedFeatures: z.object({
    hasInteractiveMaps: z.boolean(),
    hasCompanions: z.boolean(),
    hasMultiWorldLayers: z.boolean(),
    hasLoopMechanics: z.boolean(),
    hasCinemaCombatOption: z.boolean(),
  }),
});
export type PublicModuleSummary = z.infer<typeof PublicModuleSummarySchema>;

export const PublicLlmConfigViewSchema = z.object({
  configured: z.boolean(),
  baseUrl: z.string(),
  apiKeyMasked: z.string(), // e.g. 'sk-****1234', NEVER plaintext key
  kpModel: z.string(),
  companionModel: z.string().optional(),
  summarizerModel: z.string().optional(),
  toolMode: ToolModeSchema,
  temperature: z.number(),
  maxTokens: z.number().int(),
  timeoutMs: z.number().int(),
  stateSyncIntervalTurns: z.number().int().min(0).max(50).optional(),
});
export type PublicLlmConfigView = z.infer<typeof PublicLlmConfigViewSchema>;

export const UpdateLlmConfigRequestSchema = LlmConfigSchema.partial().extend({
  apiKey: z.string().optional(), // optional when updating non-key fields if already saved
});
export type UpdateLlmConfigRequest = z.infer<typeof UpdateLlmConfigRequestSchema>;

export const TestLlmConnectionResponseSchema = z.object({
  ok: z.boolean(),
  latencyMs: z.number().int().min(0),
  modelResponded: z.string().optional(),
  nativeToolsSupported: z.boolean().optional(),
  error: z.string().optional(),
});
export type TestLlmConnectionResponse = z.infer<typeof TestLlmConnectionResponseSchema>;

// ============================================================================
// Player-Projected Views (Maps, Clues, Companions, Game State)
// ============================================================================

export const PublicMapMarkerSchema = z.object({
  locationId: z.string(),
  mapCode: z.string().optional(),
  /** Already resolved by server to publicAlias or true name according to unlock state. */
  displayName: z.string(),
  coord: NormalizedPointSchema,
  visited: z.boolean(),
  isCurrent: z.boolean(),
  hasInteriorMap: z.boolean(),
  estimatedTravelMinutes: z.number().int().min(0),
});
export type PublicMapMarker = z.infer<typeof PublicMapMarkerSchema>;

export const PublicMapOverlaySchema = z.object({
  id: z.string(),
  label: z.string(),
  lines: z.array(
    z.object({
      points: z.array(NormalizedPointSchema),
      stroke: z.string(),
      dashed: z.boolean(),
      label: z.string().optional(),
    })
  ),
  annotations: z.array(
    z.object({
      point: NormalizedPointSchema,
      text: z.string(),
    })
  ),
  playerNote: z.string().optional(),
});
export type PublicMapOverlay = z.infer<typeof PublicMapOverlaySchema>;

export const PublicInteriorMapViewSchema = z.object({
  mapId: z.string(),
  title: z.string(),
  /** Served through /api/modules/:moduleId/maps/:mapId (strictly visibility === 'public'). */
  imageUrl: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  invertForDarkMode: z.boolean(),
  currentSubAreaId: z.string().optional(),
  /** Only unrevealed fog polygons are sent as opaque masks; no hidden labels exposed. */
  activeFogPolygons: z.array(
    z.object({
      id: z.string(),
      polygon: z.array(NormalizedPointSchema),
    })
  ),
  /** Only already-revealed sub-areas are labeled on the map. */
  revealedSubAreas: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      point: NormalizedPointSchema.optional(),
      isCurrent: z.boolean(),
    })
  ),
});
export type PublicInteriorMapView = z.infer<typeof PublicInteriorMapViewSchema>;

export const PublicMapStateSchema = z.object({
  overworld: z
    .object({
      mapId: z.string(),
      title: z.string(),
      imageUrl: z.string(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      markers: z.array(PublicMapMarkerSchema),
      overlays: z.array(PublicMapOverlaySchema),
    })
    .nullable(),
  currentInterior: PublicInteriorMapViewSchema.nullable(),
});
export type PublicMapState = z.infer<typeof PublicMapStateSchema>;

export const PublicClueCardSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.enum(['document', 'testimony', 'physical', 'mythos_tome', 'vision', 'digital', 'misc']),
  summary: z.string(),
  fullText: z.string().optional(),
  relatedClueIds: z.array(z.string()),
});
export type PublicClueCard = z.infer<typeof PublicClueCardSchema>;

export const PublicCompanionViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  roleLabel: z.string(),
  publicPersona: z.string(),
  contactChannel: z.string(),
  trustBand: z.enum(['stranger', 'guarded', 'cooperative', 'trusted']),
  unreadMessageCount: z.number().int().min(0),
  messages: z.array(
    z.object({
      id: z.string(),
      channel: z.string(),
      content: z.string(),
      sentAtLabel: z.string(),
      read: z.boolean(),
    })
  ),
});
export type PublicCompanionView = z.infer<typeof PublicCompanionViewSchema>;

export const PublicTrackerViewSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  value: z.union([z.number(), z.boolean(), z.string(), z.array(z.string())]),
  min: z.number().optional(),
  max: z.number().optional(),
});
export type PublicTrackerView = z.infer<typeof PublicTrackerViewSchema>;

export const DiagnosticErrorCategorySchema = z.enum([
  'network',
  'http_error',
  'timeout',
  'parse_empty',
  'schema_validation',
  'firewall',
  'internal',
]);
export type DiagnosticErrorCategory = z.infer<typeof DiagnosticErrorCategorySchema>;

export const DiagnosticLogEntrySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  kind: z.enum(['kp_turn', 'reroll', 'companion', 'state_sync', 'settings_test']),
  status: z.enum(['ok', 'fallback', 'error']),
  model: z.string(),
  baseUrlHost: z.string(),
  toolModeUsed: z.enum(['native_tools', 'structured_tags', 'none']),
  httpStatus: z.number().int().optional(),
  durationMs: z.number().int().min(0),
  promptTokens: z.number().int().min(0).optional(),
  completionTokens: z.number().int().min(0).optional(),
  messageCount: z.number().int().min(0).optional(),
  errorCategory: DiagnosticErrorCategorySchema.optional(),
  errorSummary: z.string().optional(),
  rawPreviewRedacted: z.string().optional(),
  statePatchSummary: z.string().optional(),
});
export type DiagnosticLogEntry = z.infer<typeof DiagnosticLogEntrySchema>;

export const DiagnosticsResponseSchema = z.object({
  logs: z.array(DiagnosticLogEntrySchema),
});
export type DiagnosticsResponse = z.infer<typeof DiagnosticsResponseSchema>;

export const StateSyncStatusSchema = z.object({
  turnsSinceLastSync: z.number().int().min(0),
  intervalTurns: z.number().int().min(0),
  lastSyncedAt: z.string().optional(),
  lastSyncSummary: z.string().optional(),
});
export type StateSyncStatus = z.infer<typeof StateSyncStatusSchema>;

export const PublicSessionStateSchema = z.object({
  sessionId: z.string(),
  moduleId: z.string(),
  moduleTitle: z.string(),
  currentBranchNodeId: z.string(),
  turnIndex: z.number().int().min(0),
  actPublicTitle: z.string(),
  clock: z.object({
    dateLabel: z.string(),
    timeFormatted: z.string(), // e.g. '21:15'
    timeSlot: z.string(),
  }),
  currentLocationDisplayName: z.string(),
  currentSubAreaDisplayName: z.string().optional(),
  investigator: InvestigatorSheetSchema,
  clues: z.array(PublicClueCardSchema),
  maps: PublicMapStateSchema,
  companions: z.array(PublicCompanionViewSchema),
  visibleTrackers: z.array(PublicTrackerViewSchema),
  pendingRoll: z.object({
    result: CheckResultSchema,
    originalValue: z.number().optional(),
    luckCost: z.number().optional(),
  }).optional(),
  pendingPublicCheck: CheckRequestSchema.nullable(),
  /** Whether the latest KP turn can be cleanly regenerated via POST /reroll. */
  canReroll: z.boolean().optional(),
  /** Periodic / manual silent state-sync housekeeper status. */
  stateSyncStatus: StateSyncStatusSchema.optional(),
  cinemaCombatEnabled: z.boolean(),
  phaseBoundaryReached: z
    .object({
      actId: z.string(),
      notice: z.string(),
    })
    .nullable(),
  messages: z.array(NarrativeMessageSchema),
  branches: z.array(SaveBranchNodeSchema),
});
export type PublicSessionState = z.infer<typeof PublicSessionStateSchema>;

// ============================================================================
// REST Endpoint Request & Response DTOs
// ============================================================================

export const CreateSessionRequestSchema = z.object({
  moduleId: z.string().min(1),
  character: CharacterCreationDraftSchema,
  cinemaCombatEnabled: z.boolean().default(true),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const CreateSessionResponseSchema = z.object({
  session: PublicSessionStateSchema,
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>;

export const ListSessionsResponseSchema = z.object({
  sessions: z.array(SessionSummarySchema),
});
export type ListSessionsResponse = z.infer<typeof ListSessionsResponseSchema>;

export const SendPlayerActionRequestSchema = z.object({
  input: z.string().min(1).max(4000),
  /** Optional explicit target companion ID when initiating pager/phone/direct talk. */
  targetCompanionId: z.string().optional(),
});
export type SendPlayerActionRequest = z.infer<typeof SendPlayerActionRequestSchema>;

export const RerollTurnRequestSchema = z.object({
  /** Optional regeneration hint (e.g. steering tone or phrasing on retry). */
  note: z.string().max(500).optional(),
});
export type RerollTurnRequest = z.infer<typeof RerollTurnRequestSchema>;

export const TravelActionRequestSchema = z.object({
  targetLocationId: z.string().min(1),
  targetSubAreaId: z.string().optional(),
});
export type TravelActionRequest = z.infer<typeof TravelActionRequestSchema>;

export const ResolvePublicCheckRequestSchema = z.object({
  checkId: z.string().min(1),
  action: z.enum(['roll', 'spend_luck', 'push', 'confirm']),
  /** Optional client quote. The server validates the exact cost against the saved roll. */
  luckAmount: z.number().int().min(1).optional(),
  /** Optional player narrative justification when action === 'push'. */
  pushJustification: z.string().max(500).optional(),
});
export type ResolvePublicCheckRequest = z.infer<typeof ResolvePublicCheckRequestSchema>;

export const CreateCheckpointRequestSchema = z.object({
  label: z.string().min(1).max(100),
});
export type CreateCheckpointRequest = z.infer<typeof CreateCheckpointRequestSchema>;

export const RewindBranchRequestSchema = z.object({
  targetBranchNodeId: z.string().min(1),
  forkNewBranch: z.boolean().default(true),
  forkLabel: z.string().max(100).optional(),
});
export type RewindBranchRequest = z.infer<typeof RewindBranchRequestSchema>;

export const StateSyncResponseSchema = z.object({
  session: PublicSessionStateSchema,
  syncSummary: z.string(),
  appliedChanges: z.array(z.string()),
  diagnosticsEntry: DiagnosticLogEntrySchema,
});
export type StateSyncResponse = z.infer<typeof StateSyncResponseSchema>;

// ============================================================================
// SSE Streaming Event Union (Server -> Web Client)
// ============================================================================

export const SseTurnEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('turn_started'),
    turnIndex: z.number().int(),
  }),
  z.object({
    type: z.literal('kp_status'),
    /** Safe status hint without exposing kp_thought, e.g. '守秘人正在推演局势...' or '守秘人在暗处掷了骰子...' */
    message: z.string(),
  }),
  z.object({
    type: z.literal('narrative_delta'),
    speakerName: z.string(),
    speakerRole: z.enum(['kp', 'companion', 'system']),
    delta: z.string(),
  }),
  z.object({
    type: z.literal('public_check_requested'),
    check: CheckRequestSchema,
  }),
  z.object({
    type: z.literal('public_check_resolved'),
    result: CheckResultSchema,
  }),
  z.object({
    type: z.literal('companion_message'),
    companionId: z.string(),
    companionName: z.string(),
    channel: z.string(),
    content: z.string(),
  }),
  z.object({
    type: z.literal('state_synced'),
    state: PublicSessionStateSchema,
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
  z.object({
    type: z.literal('turn_finished'),
    turnIndex: z.number().int(),
  }),
]);
export type SseTurnEvent = z.infer<typeof SseTurnEventSchema>;
