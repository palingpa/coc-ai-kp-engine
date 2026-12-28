import { randomUUID } from 'node:crypto';
import {
  KpStatePatchSchema,
  type DiagnosticLogEntry,
  type GameState,
  type KpStatePatch,
  type LlmConfig,
  type LoadedModulePack,
  type NarrativeMessage,
} from '@coc-kp/shared';
import type { LlmClient } from '../llm/types.js';
import {
  applyKpPatchWithCore,
  formatClockLabel,
  getCurrentMaxKpSpoilerTier,
  isLocationUnlocked,
  isSpoilerTierAllowed,
  resolveLocationDisplayName,
} from '../services/engine-bridge.js';
import {
  classifyLlmError,
  extractBaseUrlHost,
  redactPreviewForDiagnostics,
  type DiagnosticsStore,
} from '../diagnostics/telemetry.js';

// ============================================================================
// Fuzzy Entity Name -> Canonical ID Mapper + Silent State-Sync Housekeeper
// ============================================================================

function normalizeLookupKey(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[\s\-_【】\[\]（）()《》「」"'`.,，。:：;；]/g, '');
}

function findFuzzyMatch<T>(
  raw: string,
  candidates: Array<{ id: string; names: string[]; item: T }>
): { id: string; item: T } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Exact ID match
  for (const c of candidates) {
    if (c.id === trimmed) return { id: c.id, item: c.item };
  }

  const key = normalizeLookupKey(trimmed);
  if (!key) return null;

  // 2. Exact normalized name/alias match
  for (const c of candidates) {
    for (const n of c.names) {
      if (normalizeLookupKey(n) === key) return { id: c.id, item: c.item };
    }
  }

  // 3. Substring containment match (require >= 2 chars to avoid spurious single-char hits)
  if (key.length >= 2) {
    for (const c of candidates) {
      for (const n of c.names) {
        const nk = normalizeLookupKey(n);
        if (nk.length >= 2 && (nk.includes(key) || key.includes(nk))) {
          return { id: c.id, item: c.item };
        }
      }
    }
  }

  return null;
}

/**
 * Normalizes a KP or State-Sync patch by fuzzily mapping Chinese/English names or aliases
 * to canonical module IDs, deduplicating already-acquired clues/items, converting unknown
 * mundane items into `grantCustomItems`, and capping extreme clock jumps.
 */
export function normalizePatchWithFuzzyMatch(
  rawPatch: KpStatePatch,
  state: GameState,
  pack: LoadedModulePack,
  options?: { maxAdvanceMinutes?: number }
): {
  normalizedPatch: KpStatePatch;
  changeSummaryItems: string[];
} {
  const maxAdvance = options?.maxAdvanceMinutes ?? 240;
  const changes: string[] = [];

  const locCandidates = pack.locations.map((loc) => ({
    id: loc.id,
    names: [loc.id, loc.name, ...(loc.publicAlias ? [loc.publicAlias] : [])],
    item: loc,
  }));

  const clueCandidates = pack.clues.map((c) => ({
    id: c.id,
    names: [c.id, c.title],
    item: c,
  }));

  const itemCandidates = pack.items.map((it) => ({
    id: it.id,
    names: [it.id, it.name],
    item: it,
  }));

  const out: KpStatePatch = { ...rawPatch };

  // 1. Clamp advanceMinutes safely
  if (out.advanceMinutes !== undefined) {
    const clamped = Math.max(0, Math.min(maxAdvance, Math.round(out.advanceMinutes)));
    out.advanceMinutes = clamped > 0 ? clamped : undefined;
    if (out.advanceMinutes) {
      changes.push(`时间推进 ${out.advanceMinutes} 分钟`);
    }
  }

  // 2. Fuzzy map moveToLocationId (and auto-unlock if KP moved player there legitimately)
  if (out.moveToLocationId) {
    const matched = findFuzzyMatch(out.moveToLocationId, locCandidates);
    if (matched) {
      out.moveToLocationId = matched.id;
      if (matched.id !== state.currentLocationId) {
        changes.push(`当前地点 → ${resolveLocationDisplayName(matched.item, state)}`);
      }
    } else {
      out.moveToLocationId = undefined;
    }
  }

  // 3. Fuzzy map moveToSubAreaId within target or current location
  if (out.moveToSubAreaId) {
    const locId = out.moveToLocationId ?? state.currentLocationId;
    const loc = pack.locations.find((l) => l.id === locId);
    if (loc) {
      const subMatched = findFuzzyMatch(
        out.moveToSubAreaId,
        loc.subAreas.map((s) => ({
          id: s.id,
          names: [s.id, s.name, ...(s.publicAlias ? [s.publicAlias] : [])],
          item: s,
        }))
      );
      if (subMatched) {
        out.moveToSubAreaId = subMatched.id;
        if (subMatched.id !== state.currentSubAreaId) {
          changes.push(`子区域 → ${subMatched.item.name}`);
        }
      } else {
        out.moveToSubAreaId = undefined;
      }
    }
  }

  // 4. Fuzzy map unlockLocationIds (deduped)
  if (out.unlockLocationIds && out.unlockLocationIds.length > 0) {
    const mapped: string[] = [];
    for (const rawLoc of out.unlockLocationIds) {
      const m = findFuzzyMatch(rawLoc, locCandidates);
      if (m && !state.unlockedLocationIds.includes(m.id) && !mapped.includes(m.id)) {
        mapped.push(m.id);
        changes.push(`解锁地点：${resolveLocationDisplayName(m.item, state)}`);
      }
    }
    out.unlockLocationIds = mapped.length > 0 ? mapped : undefined;
  }

  // 5. Fuzzy map grantClueIds (strictly deduped)
  if (out.grantClueIds && out.grantClueIds.length > 0) {
    const mapped: string[] = [];
    for (const rawClue of out.grantClueIds) {
      const m = findFuzzyMatch(rawClue, clueCandidates);
      if (m && !state.acquiredClueIds.includes(m.id) && !mapped.includes(m.id)) {
        mapped.push(m.id);
        changes.push(`新增线索：${m.item.title}`);
      }
    }
    out.grantClueIds = mapped.length > 0 ? mapped : undefined;
  }

  // 6. Fuzzy map grantItemIds; unknown mundane items gracefully become grantCustomItems (deduped)
  const ownedTemplateIds = new Set(
    state.investigator.inventory.flatMap((i) => [i.id, i.templateId].filter(Boolean) as string[])
  );
  const ownedNamesNorm = new Set(
    state.investigator.inventory.map((i) => normalizeLookupKey(i.name))
  );
  const customItems = [...(out.grantCustomItems ?? [])];

  if (out.grantItemIds && out.grantItemIds.length > 0) {
    const mapped: string[] = [];
    for (const rawItem of out.grantItemIds) {
      const m = findFuzzyMatch(rawItem, itemCandidates);
      if (m) {
        if (!ownedTemplateIds.has(m.id) && !mapped.includes(m.id)) {
          mapped.push(m.id);
          ownedTemplateIds.add(m.id);
          ownedNamesNorm.add(normalizeLookupKey(m.item.name));
          changes.push(`获得物品：${m.item.name}`);
        }
      } else {
        // Treat unrecognized non-ID-looking Chinese/English item label as custom mundane item
        const trimmed = rawItem.trim();
        const looksLikeMissingInternalId = /^[a-z0-9_]+$/i.test(trimmed) && trimmed.includes('_');
        if (trimmed.length >= 2 && !looksLikeMissingInternalId) {
          customItems.push({ name: trimmed, description: '探索过程中随身携带的物品。', category: 'misc' });
        }
      }
    }
    out.grantItemIds = mapped.length > 0 ? mapped : undefined;
  }

  // Deduplicate custom items against current inventory & module catalog
  const dedupedCustom: NonNullable<KpStatePatch['grantCustomItems']> = [];
  for (const ci of customItems) {
    const nk = normalizeLookupKey(ci.name);
    if (!nk || ownedNamesNorm.has(nk)) continue;
    // Check if it actually matches a catalog item first
    const matchedCatalog = findFuzzyMatch(ci.name, itemCandidates);
    if (matchedCatalog) {
      if (!ownedTemplateIds.has(matchedCatalog.id)) {
        out.grantItemIds = [...(out.grantItemIds ?? []), matchedCatalog.id];
        ownedTemplateIds.add(matchedCatalog.id);
        ownedNamesNorm.add(normalizeLookupKey(matchedCatalog.item.name));
        changes.push(`获得物品：${matchedCatalog.item.name}`);
      }
      continue;
    }
    ownedNamesNorm.add(nk);
    dedupedCustom.push(ci);
    changes.push(`获得物品：${ci.name}`);
  }
  out.grantCustomItems = dedupedCustom.length > 0 ? dedupedCustom : undefined;

  // 7. Fuzzy map removeItemIds
  if (out.removeItemIds && out.removeItemIds.length > 0) {
    const invCandidates = state.investigator.inventory.map((i) => ({
      id: i.id,
      names: [i.id, ...(i.templateId ? [i.templateId] : []), i.name],
      item: i,
    }));
    const mapped: string[] = [];
    for (const rawRem of out.removeItemIds) {
      const m = findFuzzyMatch(rawRem, invCandidates);
      if (m && !mapped.includes(m.id)) {
        mapped.push(m.id);
        changes.push(`移除物品：${m.item.name}`);
      }
    }
    out.removeItemIds = mapped.length > 0 ? mapped : undefined;
  }

  // 8. Vital deltas summary
  if (out.hpDelta) changes.push(`HP ${out.hpDelta > 0 ? '+' : ''}${out.hpDelta}`);
  if (out.mpDelta) changes.push(`MP ${out.mpDelta > 0 ? '+' : ''}${out.mpDelta}`);
  if (out.sanDelta) changes.push(`SAN ${out.sanDelta > 0 ? '+' : ''}${out.sanDelta}`);

  return { normalizedPatch: out, changeSummaryItems: changes };
}

/**
 * Applies a normalized KpStatePatch to GameState including `grantCustomItems`.
 */
export function applyNormalizedPatchToState(
  state: GameState,
  rawPatch: KpStatePatch,
  pack: LoadedModulePack,
  options?: { maxAdvanceMinutes?: number }
): {
  nextState: GameState;
  changeSummaryItems: string[];
  kpDirectives: string[];
  newlyDeliveredCompanionMessages: Array<{
    companionId: string;
    hookId: string;
    channel: string;
    content: string;
  }>;
} {
  const { normalizedPatch, changeSummaryItems } = normalizePatchWithFuzzyMatch(
    rawPatch,
    state,
    pack,
    options
  );

  // If moving to a known location that wasn't explicitly unlocked yet, unlock it so map stays synced
  if (
    normalizedPatch.moveToLocationId &&
    !state.unlockedLocationIds.includes(normalizedPatch.moveToLocationId)
  ) {
    normalizedPatch.unlockLocationIds = Array.from(
      new Set([...(normalizedPatch.unlockLocationIds ?? []), normalizedPatch.moveToLocationId])
    );
  }

  const coreApplied = applyKpPatchWithCore(state, normalizedPatch, pack);
  const nextState = coreApplied.state;

  // Append deduped custom items directly into investigator inventory
  if (normalizedPatch.grantCustomItems && normalizedPatch.grantCustomItems.length > 0) {
    const existingNames = new Set(
      nextState.investigator.inventory.map((i) => normalizeLookupKey(i.name))
    );
    for (const ci of normalizedPatch.grantCustomItems) {
      const nk = normalizeLookupKey(ci.name);
      if (!nk || existingNames.has(nk)) continue;
      existingNames.add(nk);
      nextState.investigator.inventory.push({
        id: `custom_${randomUUID().slice(0, 8)}`,
        name: ci.name,
        category: ci.category ?? 'misc',
        quantity: 1,
        description: ci.description || '随身携带的物品。',
        tags: [],
        equipped: false,
      });
    }
  }

  return {
    nextState,
    changeSummaryItems,
    kpDirectives: coreApplied.kpDirectives,
    newlyDeliveredCompanionMessages: coreApplied.newlyDeliveredCompanionMessages,
  };
}

// ============================================================================
// Independent Silent State-Sync Housekeeper
// ============================================================================

export interface SilentStateSyncResult {
  nextState: GameState;
  syncSummary: string;
  appliedChanges: string[];
  diagnosticsEntry: DiagnosticLogEntry;
  usage: { promptTokens: number; completionTokens: number; cachedTokens: number };
}

function extractJsonObject(text: string): unknown | null {
  const cleaned = text
    .trim()
    .replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function runSilentStateSync(params: {
  sessionId: string;
  state: GameState;
  messages: NarrativeMessage[];
  pack: LoadedModulePack;
  llmClient: LlmClient;
  llmConfig: LlmConfig;
  diagnostics: DiagnosticsStore;
  sinceTurnIndex: number;
}): Promise<SilentStateSyncResult> {
  const { sessionId, state, messages, pack, llmClient, llmConfig, diagnostics, sinceTurnIndex } =
    params;
  const started = Date.now();
  const modelUsed =
    llmConfig.summarizerModel?.trim() || llmConfig.companionModel?.trim() || llmConfig.kpModel;
  const baseUrlHost = extractBaseUrlHost(llmConfig.baseUrl);
  const maxTier = getCurrentMaxKpSpoilerTier(pack, state);

  // Build strictly spoiler-bounded catalog (ONLY L0 / current-tier discoverable entities)
  const visibleLocations = pack.locations
    .filter((l) => isSpoilerTierAllowed(l.spoilerTier, maxTier) || isLocationUnlocked(l, state))
    .map((l) => {
      const displayName = resolveLocationDisplayName(l, state);
      const subText = l.subAreas.length
        ? ` (子区域: ${l.subAreas.map((s) => `${s.id}:${s.name}`).join(', ')})`
        : '';
      return `- ${l.id}: ${displayName}${subText}`;
    })
    .join('\n');

  const unacquiredClues = pack.clues
    .filter(
      (c) =>
        !state.acquiredClueIds.includes(c.id) && isSpoilerTierAllowed(c.spoilerTier, maxTier)
    )
    .map((c) => `- ${c.id}: ${c.title}（${c.playerSummary.slice(0, 48)}）`)
    .join('\n');

  const ownedIds = new Set(
    state.investigator.inventory.flatMap((i) => [i.id, i.templateId].filter(Boolean) as string[])
  );
  const unownedItems = pack.items
    .filter((it) => !ownedIds.has(it.id) && isSpoilerTierAllowed(it.spoilerTier, maxTier))
    .map((it) => `- ${it.id}: ${it.name}`)
    .join('\n');

  const recentPublicMessages = messages
    .filter((m) => m.turnIndex >= sinceTurnIndex && !m.isFallback)
    .slice(-24);

  if (recentPublicMessages.length === 0) {
    const entry = diagnostics.record(sessionId, {
      kind: 'state_sync',
      status: 'ok',
      model: modelUsed,
      baseUrlHost,
      toolModeUsed: 'none',
      durationMs: Date.now() - started,
      messageCount: 0,
      statePatchSummary: '无新增对话需要同步',
    });
    return {
      nextState: state,
      syncSummary: '当前状态已是最新，无需同步。',
      appliedChanges: [],
      diagnosticsEntry: entry,
      usage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 },
    };
  }

  const transcript = recentPublicMessages
    .map((m) => `[T${m.turnIndex} ${m.speakerName}]: ${m.content.slice(0, 600)}`)
    .join('\n');

  const currentLoc = pack.locations.find((l) => l.id === state.currentLocationId);
  const currentLocName = currentLoc
    ? resolveLocationDisplayName(currentLoc, state)
    : state.currentLocationId;

  const systemPrompt = `你是 CoC 7th 跑团引擎的独立「状态同步管家」。你的唯一职责是：对照【当前系统记录状态】与【近期公开对话】，补录剧情中已经发生、但系统面板尚未更新的增量变化（时间流逝、当前地点变化、新拿到/携带的物品、新确认的线索、HP/MP/SAN 变动、新知晓的地点）。

【严格规则】
1. 只输出一个纯 JSON 对象，绝不输出任何解释文字、Markdown 标题或额外剧情。
2. 严禁重复添加【当前已有物品】或【当前已有线索】中已经存在的条目！
3. 如果剧情里只是提到或还没拿到，不要入包；只有明确已获得/随身携带/已读完确认的才记录。
4. 如果剧情里调查员已经移动到另一处地点（例如开车回到住处），必须在 moveToLocationId 填写对应地点 ID（或准确中文名），并估算这段未计入的合理流逝分钟数 advanceMinutes（上限 180 分钟；若时间基本准确则填 0）。
5. 若剧情中调查员拿起了【可选模组物品目录】之外的普通随身物品（如旅游手册、笔记、车票等），放入 grantCustomItems: [{"name":"物品名","description":"简短描述","category":"document|tool|key|misc"}]。
6. 如果所有面板均已准确无需修改，输出 {}。

【允许的 JSON 字段】
{
  "advanceMinutes": 0,
  "moveToLocationId": "地点ID（仅在位置确实变更时填写）",
  "moveToSubAreaId": "子区域ID（可选）",
  "unlockLocationIds": ["新知晓的地点ID"],
  "grantClueIds": ["新确认的线索ID"],
  "grantItemIds": ["新获得的模组物品ID"],
  "grantCustomItems": [{"name": "普通随身物品名", "description": "一句话说明", "category": "document"}],
  "removeItemIds": ["已消耗或丢弃的物品ID或名称"],
  "hpDelta": 0,
  "mpDelta": 0,
  "sanDelta": 0,
  "dynamicNote": "一句话总结本次同步核对结果"
}`;

  const userPrompt = `【当前系统记录状态】
- 当前时钟：${formatClockLabel(state.clock)}
- 当前地点：${currentLocName} (${state.currentLocationId})
- 当前子区域：${state.currentSubAreaId ?? '无'}
- 调查员状态：HP ${state.investigator.derived.hp}/${state.investigator.derived.hpMax} | MP ${state.investigator.derived.mp}/${state.investigator.derived.mpMax} | SAN ${state.investigator.derived.san}/${state.investigator.derived.sanMax}
- 当前已有物品：${state.investigator.inventory.map((i) => `${i.name}(${i.templateId ?? i.id})`).join('、') || '无'}
- 当前已有线索：${state.acquiredClueIds.map((id) => `${pack.clues.find((c) => c.id === id)?.title ?? id}(${id})`).join('、') || '无'}

【当前可选地点目录】
${visibleLocations || '（无）'}

【当前尚未获取的可选线索目录】
${unacquiredClues || '（无）'}

【当前尚未持有的可选模组物品目录】
${unownedItems || '（无）'}

【近期公开对话（自第 ${sinceTurnIndex} 回合起）】
${transcript}

请输出严格的增量状态 JSON：`;

  try {
    const requestSync = (maxTokens: number) => llmClient.complete(llmConfig, {
      purpose: 'summarizer',
      temperature: 0.15,
      maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });

    // Reasoning tokens may exhaust the completion budget before any JSON is emitted.
    const budget = Math.max(2048, Math.min(llmConfig.maxTokens, 4096));
    let res = await requestSync(budget);
    let parsedRaw = extractJsonObject(res.content);
    if (res.truncated || (!parsedRaw && res.usage.completionTokens >= budget)) {
      const retry = await requestSync(budget * 2);
      res = {
        ...retry,
        usage: {
          promptTokens: res.usage.promptTokens + retry.usage.promptTokens,
          completionTokens: res.usage.completionTokens + retry.usage.completionTokens,
          cachedTokens: res.usage.cachedTokens + retry.usage.cachedTokens,
        },
      };
      parsedRaw = retry.truncated ? null : extractJsonObject(retry.content);
    }
    if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
      const entry = diagnostics.record(sessionId, {
        kind: 'state_sync',
        status: 'error',
        model: res.model,
        baseUrlHost,
        toolModeUsed: 'none',
        durationMs: Date.now() - started,
        promptTokens: res.usage.promptTokens,
        completionTokens: res.usage.completionTokens,
        messageCount: recentPublicMessages.length,
        errorCategory: 'schema_validation',
        errorSummary: res.truncated ? '状态同步在重试后仍被截断' : '状态同步返回内容不是有效 JSON 对象',
        rawPreviewRedacted: redactPreviewForDiagnostics(res.content, state, pack),
      });
      return {
        nextState: state,
        syncSummary: '状态同步未能解析出有效 JSON，本次未修改状态。',
        appliedChanges: [],
        diagnosticsEntry: entry,
        usage: res.usage,
      };
    }

    const validated = KpStatePatchSchema.safeParse(parsedRaw);
    if (!validated.success) {
      const entry = diagnostics.record(sessionId, {
        kind: 'state_sync',
        status: 'error',
        model: res.model,
        baseUrlHost,
        toolModeUsed: 'none',
        durationMs: Date.now() - started,
        promptTokens: res.usage.promptTokens,
        completionTokens: res.usage.completionTokens,
        messageCount: recentPublicMessages.length,
        errorCategory: 'schema_validation',
        errorSummary: validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 180),
        rawPreviewRedacted: redactPreviewForDiagnostics(res.content, state, pack),
      });
      return {
        nextState: state,
        syncSummary: '状态同步字段校验未通过，本次未修改状态。',
        appliedChanges: [],
        diagnosticsEntry: entry,
        usage: res.usage,
      };
    }

    const applied = applyNormalizedPatchToState(state, validated.data, pack, {
      maxAdvanceMinutes: 180,
    });
    const syncSummary =
      applied.changeSummaryItems.length > 0
        ? `已同步：${applied.changeSummaryItems.join('、')}`
        : '当前状态已是最新，无新增变更。';

    const entry = diagnostics.record(sessionId, {
      kind: 'state_sync',
      status: 'ok',
      model: res.model,
      baseUrlHost,
      toolModeUsed: 'none',
      durationMs: Date.now() - started,
      promptTokens: res.usage.promptTokens,
      completionTokens: res.usage.completionTokens,
      messageCount: recentPublicMessages.length,
      statePatchSummary: syncSummary,
    });

    return {
      nextState: applied.nextState,
      syncSummary,
      appliedChanges: applied.changeSummaryItems,
      diagnosticsEntry: entry,
      usage: res.usage,
    };
  } catch (err) {
    const classified = classifyLlmError(err);
    const entry = diagnostics.record(sessionId, {
      kind: 'state_sync',
      status: 'error',
      model: modelUsed,
      baseUrlHost,
      toolModeUsed: 'none',
      httpStatus: classified.httpStatus,
      durationMs: Date.now() - started,
      messageCount: recentPublicMessages.length,
      errorCategory: classified.category,
      errorSummary: classified.summary,
    });
    return {
      nextState: state,
      syncSummary: `状态同步暂时失败：${classified.summary}`,
      appliedChanges: [],
      diagnosticsEntry: entry,
      usage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 },
    };
  }
}
