import {
  CheckRequestSchema,
  KpStatePatchSchema,
  type CheckRequest,
  type KpStatePatch,
  type KpTurnEnvelope,
} from '@coc-kp/shared';
import type { LlmToolCall, OpenAiToolDef } from './types.js';

// ============================================================================
// Multi-Channel KP Output Parser (Native Tools + Structured XML Tags Fallback)
// ============================================================================

export const KP_NATIVE_TOOLS: OpenAiToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'apply_state_patch',
      description:
        'Update deterministic game state (clock, location, flags, clues, items, HP/MP/SAN deltas, NPC states, companion trust).',
      parameters: {
        type: 'object',
        properties: {
          advanceMinutes: { type: 'integer', minimum: 0, maximum: 720 },
          moveToLocationId: { type: 'string' },
          moveToSubAreaId: { type: 'string' },
          setFlags: { type: 'object', additionalProperties: { type: 'boolean' } },
          incCounters: { type: 'object', additionalProperties: { type: 'number' } },
          deltaTrackers: { type: 'object', additionalProperties: { type: 'number' } },
          grantClueIds: { type: 'array', items: { type: 'string' } },
          grantItemIds: { type: 'array', items: { type: 'string' } },
          grantCustomItems: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                category: {
                  type: 'string',
                  enum: ['weapon', 'tool', 'document', 'key', 'consumable', 'relic', 'misc'],
                },
              },
              required: ['name'],
            },
          },
          removeItemIds: { type: 'array', items: { type: 'string' } },
          unlockLocationIds: { type: 'array', items: { type: 'string' } },
          revealSubAreaIds: { type: 'array', items: { type: 'string' } },
          revealMapOverlayIds: { type: 'array', items: { type: 'string' } },
          completeEventIds: { type: 'array', items: { type: 'string' } },
          hpDelta: { type: 'integer' },
          mpDelta: { type: 'integer' },
          sanDelta: { type: 'integer' },
          companionTrustDelta: { type: 'object', additionalProperties: { type: 'integer' } },
          dynamicNote: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'request_public_check',
      description:
        'Pause the turn and ask the player to roll a visible CoC 7th check (skill, attribute, luck, or SAN).',
      parameters: {
        type: 'object',
        required: ['actorId', 'actorName', 'kind', 'skillName', 'targetValue', 'reason'],
        properties: {
          actorId: { type: 'string' },
          actorName: { type: 'string' },
          kind: {
            type: 'string',
            enum: ['skill', 'attribute', 'luck', 'san', 'opposed', 'damage', 'custom_dice'],
          },
          skillId: { type: 'string' },
          skillName: { type: 'string' },
          targetValue: { type: 'integer' },
          difficulty: { type: 'string', enum: ['regular', 'hard', 'extreme'] },
          bonusDice: { type: 'integer', minimum: 0, maximum: 2 },
          penaltyDice: { type: 'integer', minimum: 0, maximum: 2 },
          pushable: { type: 'boolean' },
          canSpendLuck: { type: 'boolean' },
          reason: { type: 'string' },
          sanLossOnSuccess: { type: 'string' },
          sanLossOnFailure: { type: 'string' },
          diceFormula: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'perform_secret_check',
      description:
        'Roll a hidden CoC 7th check on the server (e.g. Psychology, hidden Spot Hidden, stealth opposition). Player will NOT see the number.',
      parameters: {
        type: 'object',
        required: ['actorId', 'actorName', 'kind', 'skillName', 'targetValue', 'reason'],
        properties: {
          actorId: { type: 'string' },
          actorName: { type: 'string' },
          kind: {
            type: 'string',
            enum: ['skill', 'attribute', 'luck', 'san', 'opposed', 'damage', 'custom_dice'],
          },
          skillId: { type: 'string' },
          skillName: { type: 'string' },
          targetValue: { type: 'integer' },
          difficulty: { type: 'string', enum: ['regular', 'hard', 'extreme'] },
          bonusDice: { type: 'integer', minimum: 0, maximum: 2 },
          penaltyDice: { type: 'integer', minimum: 0, maximum: 2 },
          reason: { type: 'string' },
        },
      },
    },
  },
];

type PendingCheckInput = Omit<CheckRequest, 'checkId'>;

const PendingCheckInputSchema = CheckRequestSchema.omit({ checkId: true });

function extractTag(text: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = text.match(re);
  return match?.[1]?.trim() ?? null;
}

function stripKnownTags(text: string): string {
  return text
    .replace(/<kp_thought>[\s\S]*?<\/kp_thought>/gi, '')
    .replace(/<kp_actions>[\s\S]*?<\/kp_actions>/gi, '')
    .replace(/<state_patch>[\s\S]*?<\/state_patch>/gi, '')
    .replace(/<suggested_actions>[\s\S]*?<\/suggested_actions>/gi, '')
    .replace(/<\/?narrative>/gi, '')
    .replace(/<\/?pl1_narrative>/gi, '')
    .trim();
}

function safeJsonParse(raw: string): unknown | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    // Attempt extracting outermost JSON object or array
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      try {
        return JSON.parse(cleaned.slice(objStart, objEnd + 1));
      } catch {
        return null;
      }
    }
    const arrStart = cleaned.indexOf('[');
    const arrEnd = cleaned.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart) {
      try {
        return JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeCheckCandidate(
  candidate: unknown,
  defaultVisibility: 'public' | 'secret'
): PendingCheckInput | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const obj = candidate as Record<string, unknown>;
  const normalized = {
    actorId: typeof obj.actorId === 'string' ? obj.actorId : 'investigator_1',
    actorName: typeof obj.actorName === 'string' ? obj.actorName : '调查员',
    kind: typeof obj.kind === 'string' ? obj.kind : 'skill',
    skillId: typeof obj.skillId === 'string' ? obj.skillId : undefined,
    skillName: typeof obj.skillName === 'string' ? obj.skillName : '检定',
    targetValue: Number.isFinite(Number(obj.targetValue)) ? Math.round(Number(obj.targetValue)) : 50,
    difficulty: obj.difficulty ?? 'regular',
    bonusDice: Number.isFinite(Number(obj.bonusDice)) ? Number(obj.bonusDice) : 0,
    penaltyDice: Number.isFinite(Number(obj.penaltyDice)) ? Number(obj.penaltyDice) : 0,
    visibility: defaultVisibility,
    pushable: typeof obj.pushable === 'boolean' ? obj.pushable : defaultVisibility === 'public',
    canSpendLuck:
      typeof obj.canSpendLuck === 'boolean'
        ? obj.canSpendLuck
        : defaultVisibility === 'public' && obj.kind !== 'san' && obj.kind !== 'luck',
    isPushed: false,
    reason: typeof obj.reason === 'string' && obj.reason.trim() ? obj.reason : '局势检定',
    sanLossOnSuccess: typeof obj.sanLossOnSuccess === 'string' ? obj.sanLossOnSuccess : undefined,
    sanLossOnFailure: typeof obj.sanLossOnFailure === 'string' ? obj.sanLossOnFailure : undefined,
    diceFormula: typeof obj.diceFormula === 'string' ? obj.diceFormula : undefined,
    opposedBy: obj.opposedBy,
  };
  const parsed = PendingCheckInputSchema.safeParse(normalized);
  return parsed.success ? parsed.data : null;
}

export interface ParsedKpOutput extends KpTurnEnvelope {
  /** True when the model produced no usable narrative text (e.g. tool-call-only response). */
  narrativeMissing: boolean;
}

export function parseKpOutput(
  content: string,
  toolCalls: LlmToolCall[] = []
): ParsedKpOutput {
  let kpThought = extractTag(content, 'kp_thought') ?? '';
  let statePatch: KpStatePatch | undefined;
  let requestPublicCheck: PendingCheckInput | undefined;
  const requestSecretChecks: PendingCheckInput[] = [];
  let suggestedActions: string[] | undefined;

  // 1. Parse native tool calls if present
  for (const call of toolCalls) {
    const args = safeJsonParse(call.argumentsJson);
    if (!args) continue;

    if (call.name === 'apply_state_patch') {
      const parsedPatch = KpStatePatchSchema.safeParse(args);
      if (parsedPatch.success) {
        statePatch = mergePatches(statePatch, parsedPatch.data);
      }
    } else if (call.name === 'request_public_check') {
      const check = normalizeCheckCandidate(args, 'public');
      if (check) requestPublicCheck = check;
    } else if (call.name === 'perform_secret_check') {
      const check = normalizeCheckCandidate(args, 'secret');
      if (check) requestSecretChecks.push(check);
    }
  }

  // 2. Parse structured <state_patch> tag
  const patchRaw = extractTag(content, 'state_patch');
  if (patchRaw) {
    const parsedJson = safeJsonParse(patchRaw);
    const parsedPatch = KpStatePatchSchema.safeParse(parsedJson);
    if (parsedPatch.success) {
      statePatch = mergePatches(statePatch, parsedPatch.data);
    }
  }

  // 3. Parse structured <kp_actions> tag (supports publicCheck / secretChecks / checks array)
  const actionsRaw = extractTag(content, 'kp_actions');
  if (actionsRaw) {
    const parsedJson = safeJsonParse(actionsRaw);
    if (parsedJson && typeof parsedJson === 'object') {
      const obj = parsedJson as Record<string, unknown>;
      if (obj.requestPublicCheck || obj.publicCheck) {
        const check = normalizeCheckCandidate(
          obj.requestPublicCheck ?? obj.publicCheck,
          'public'
        );
        if (check) requestPublicCheck = check;
      }
      const secrets = obj.requestSecretChecks ?? obj.secretChecks;
      if (Array.isArray(secrets)) {
        for (const item of secrets) {
          const check = normalizeCheckCandidate(item, 'secret');
          if (check) requestSecretChecks.push(check);
        }
      }
      if (obj.statePatch) {
        const parsedPatch = KpStatePatchSchema.safeParse(obj.statePatch);
        if (parsedPatch.success) {
          statePatch = mergePatches(statePatch, parsedPatch.data);
        }
      }
    }
  }

  // 4. Parse <suggested_actions>
  const suggestedRaw = extractTag(content, 'suggested_actions');
  if (suggestedRaw) {
    const parsedJson = safeJsonParse(suggestedRaw);
    if (Array.isArray(parsedJson)) {
      suggestedActions = parsedJson
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, 5);
    }
  }

  // 5. Extract narrative (or fallback to stripped raw content / pure JSON envelope)
  let playerNarrative =
    extractTag(content, 'narrative') ?? extractTag(content, 'pl1_narrative') ?? '';

  if (!playerNarrative) {
    // Some models return a pure JSON object matching KpTurnEnvelope
    const maybeEnvelope = safeJsonParse(content);
    if (maybeEnvelope && typeof maybeEnvelope === 'object' && !Array.isArray(maybeEnvelope)) {
      const obj = maybeEnvelope as Record<string, unknown>;
      if (typeof obj.kpThought === 'string' && !kpThought) kpThought = obj.kpThought;
      if (typeof obj.playerNarrative === 'string') {
        playerNarrative = obj.playerNarrative;
      } else if (typeof obj.narrative === 'string') {
        playerNarrative = obj.narrative;
      }
      if (obj.statePatch) {
        const p = KpStatePatchSchema.safeParse(obj.statePatch);
        if (p.success) statePatch = mergePatches(statePatch, p.data);
      }
      if (obj.requestPublicCheck && !requestPublicCheck) {
        const c = normalizeCheckCandidate(obj.requestPublicCheck, 'public');
        if (c) requestPublicCheck = c;
      }
      if (Array.isArray(obj.requestSecretChecks)) {
        for (const item of obj.requestSecretChecks) {
          const c = normalizeCheckCandidate(item, 'secret');
          if (c) requestSecretChecks.push(c);
        }
      }
      if (Array.isArray(obj.suggestedActions) && !suggestedActions) {
        suggestedActions = obj.suggestedActions
          .filter((x): x is string => typeof x === 'string')
          .slice(0, 5);
      }
    }
  }

  if (!playerNarrative) {
    playerNarrative = stripKnownTags(content);
  }

  const narrativeMissing = !playerNarrative;
  if (!playerNarrative) {
    playerNarrative = requestPublicCheck
      ? `请进行一次【${requestPublicCheck.skillName}】检定（${requestPublicCheck.reason}）。`
      : '';
  }

  return {
    kpThought,
    statePatch,
    requestPublicCheck,
    requestSecretChecks: requestSecretChecks.length > 0 ? requestSecretChecks : undefined,
    playerNarrative,
    suggestedActions,
    narrativeMissing,
  };
}

function mergePatches(
  base: KpStatePatch | undefined,
  extra: KpStatePatch
): KpStatePatch {
  if (!base) return extra;
  return {
    ...base,
    ...extra,
    setFlags: { ...(base.setFlags ?? {}), ...(extra.setFlags ?? {}) },
    incCounters: { ...(base.incCounters ?? {}), ...(extra.incCounters ?? {}) },
    deltaTrackers: { ...(base.deltaTrackers ?? {}), ...(extra.deltaTrackers ?? {}) },
    grantClueIds: [...(base.grantClueIds ?? []), ...(extra.grantClueIds ?? [])],
    grantItemIds: [...(base.grantItemIds ?? []), ...(extra.grantItemIds ?? [])],
    grantCustomItems: [...(base.grantCustomItems ?? []), ...(extra.grantCustomItems ?? [])],
    removeItemIds: [...(base.removeItemIds ?? []), ...(extra.removeItemIds ?? [])],
    unlockLocationIds: [
      ...(base.unlockLocationIds ?? []),
      ...(extra.unlockLocationIds ?? []),
    ],
    revealSubAreaIds: [
      ...(base.revealSubAreaIds ?? []),
      ...(extra.revealSubAreaIds ?? []),
    ],
    revealMapOverlayIds: [
      ...(base.revealMapOverlayIds ?? []),
      ...(extra.revealMapOverlayIds ?? []),
    ],
    completeEventIds: [
      ...(base.completeEventIds ?? []),
      ...(extra.completeEventIds ?? []),
    ],
    companionTrustDelta: {
      ...(base.companionTrustDelta ?? {}),
      ...(extra.companionTrustDelta ?? {}),
    },
    npcUpdates: [...(base.npcUpdates ?? []), ...(extra.npcUpdates ?? [])],
  };
}
