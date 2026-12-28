import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type {
  LoadedModulePack,
  NormalizedPoint,
  StateCondition,
  StateEffect,
} from '@coc-kp/shared';

// ============================================================================
// Static Module Pack Validator (References, Coords, Isolation, L0 Safety, Flow)
// ============================================================================

export interface ValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export interface ModulePackStats {
  acts: number;
  playableActs: number;
  maps: number;
  publicMaps: number;
  kpOnlyMaps: number;
  locations: number;
  subAreas: number;
  npcs: number;
  clues: number;
  items: number;
  spells: number;
  events: number;
  companions: number;
  customTrackers: number;
  ruleHooks: number;
  reachableLocations: number;
}

export interface ModuleValidationReport {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  stats: ModulePackStats;
}

function isNormalizedPointValid(pt: NormalizedPoint): boolean {
  return (
    Number.isFinite(pt.x) &&
    Number.isFinite(pt.y) &&
    pt.x >= 0 &&
    pt.x <= 1 &&
    pt.y >= 0 &&
    pt.y <= 1
  );
}

function normalizeSlash(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Performs deep static integrity, security, anti-spoiler, coordinate, and reachability validation
 * on a loaded `LoadedModulePack`. When `packDir` is provided, also checks on-disk map asset
 * existence and physical `public/` directory isolation.
 */
export function validateModulePack(
  pack: LoadedModulePack,
  packDir?: string
): ModuleValidationReport {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const addError = (code: string, issuePath: string, message: string) => {
    errors.push({ code, severity: 'error', path: issuePath, message });
  };
  const addWarning = (code: string, issuePath: string, message: string) => {
    warnings.push({ code, severity: 'warning', path: issuePath, message });
  };

  // --------------------------------------------------------------------------
  // 1. Collect IDs & Check Duplicates
  // --------------------------------------------------------------------------
  function collectUniqueIds<T extends { id: string }>(
    list: T[],
    collectionName: string
  ): Set<string> {
    const ids = new Set<string>();
    for (let i = 0; i < list.length; i += 1) {
      const id = list[i]!.id;
      if (ids.has(id)) {
        addError('DUPLICATE_ID', `${collectionName}[${i}].id`, `重复的 ID: "${id}"`);
      }
      ids.add(id);
    }
    return ids;
  }

  const actIds = collectUniqueIds(pack.manifest.acts, 'manifest.acts');
  const mapIds = collectUniqueIds(pack.maps, 'maps');
  const locationIds = collectUniqueIds(pack.locations, 'locations');
  const npcIds = collectUniqueIds(pack.npcs, 'npcs');
  const clueIds = collectUniqueIds(pack.clues, 'clues');
  const itemIds = collectUniqueIds(pack.items, 'items');
  const spellIds = collectUniqueIds(pack.spells, 'spells');
  const eventIds = collectUniqueIds(pack.events, 'events');
  const companionIds = collectUniqueIds(pack.companions, 'companions');
  collectUniqueIds(pack.rules.customTrackers, 'rules.customTrackers');
  collectUniqueIds(pack.rules.ruleHooks, 'rules.ruleHooks');
  collectUniqueIds(pack.backgroundSlices, 'backgroundSlices');

  const mapById = new Map(pack.maps.map((m) => [m.id, m]));
  const locationById = new Map(pack.locations.map((l) => [l.id, l]));

  // Sub-area IDs per location
  const subAreasByLocation = new Map<string, Set<string>>();
  let totalSubAreas = 0;
  for (const loc of pack.locations) {
    const subSet = new Set<string>();
    for (let i = 0; i < loc.subAreas.length; i += 1) {
      const sid = loc.subAreas[i]!.id;
      if (subSet.has(sid)) {
        addError(
          'DUPLICATE_SUBAREA_ID',
          `locations.${loc.id}.subAreas[${i}]`,
          `地点 "${loc.id}" 内存在重复子区域 ID: "${sid}"`
        );
      }
      subSet.add(sid);
      totalSubAreas += 1;
    }
    subAreasByLocation.set(loc.id, subSet);
  }

  // Helper to validate embedded StateCondition & StateEffect references
  const validateConditionRefs = (cond: StateCondition | undefined, basePath: string) => {
    if (!cond) return;
    const checkAct = (aid: string) => {
      if (!actIds.has(aid)) {
        addError('REF_MISSING_ACT', `${basePath}.actId`, `引用了不存在的幕 ID: "${aid}"`);
      }
    };
    if (typeof cond.actId === 'string') checkAct(cond.actId);
    else if (Array.isArray(cond.actId)) cond.actId.forEach(checkAct);

    const checkLoc = (lid: string) => {
      if (!locationIds.has(lid)) {
        addError('REF_MISSING_LOCATION', `${basePath}.locationIs`, `引用了不存在的地点 ID: "${lid}"`);
      }
    };
    if (typeof cond.locationIs === 'string') checkLoc(cond.locationIs);
    else if (Array.isArray(cond.locationIs)) cond.locationIs.forEach(checkLoc);

    for (const cid of cond.cluesAll ?? []) {
      if (!clueIds.has(cid)) {
        addError('REF_MISSING_CLUE', `${basePath}.cluesAll`, `引用了不存在的线索 ID: "${cid}"`);
      }
    }
    for (const cid of cond.cluesNone ?? []) {
      if (!clueIds.has(cid)) {
        addError('REF_MISSING_CLUE', `${basePath}.cluesNone`, `引用了不存在的线索 ID: "${cid}"`);
      }
    }
    for (const iid of cond.itemsAll ?? []) {
      if (!itemIds.has(iid)) {
        addError('REF_MISSING_ITEM', `${basePath}.itemsAll`, `引用了不存在的物品 ID: "${iid}"`);
      }
    }
    for (const nid of [...(cond.npcAlive ?? []), ...(cond.npcDead ?? [])]) {
      if (!npcIds.has(nid)) {
        addError('REF_MISSING_NPC', `${basePath}.npc`, `引用了不存在的 NPC ID: "${nid}"`);
      }
    }
    for (const compId of Object.keys(cond.companionTrustGte ?? {})) {
      if (!companionIds.has(compId)) {
        addError(
          'REF_MISSING_COMPANION',
          `${basePath}.companionTrustGte`,
          `引用了不存在的队友 ID: "${compId}"`
        );
      }
    }
  };

  const validateEffectRefs = (eff: StateEffect | undefined, basePath: string) => {
    if (!eff) return;
    if (eff.setActId && !actIds.has(eff.setActId)) {
      addError('REF_MISSING_ACT', `${basePath}.setActId`, `引用了不存在的幕 ID: "${eff.setActId}"`);
    }
    if (eff.setLocationId && !locationIds.has(eff.setLocationId)) {
      addError(
        'REF_MISSING_LOCATION',
        `${basePath}.setLocationId`,
        `引用了不存在的地点 ID: "${eff.setLocationId}"`
      );
    }
    for (const lid of eff.unlockLocations ?? []) {
      if (!locationIds.has(lid)) {
        addError(
          'REF_MISSING_LOCATION',
          `${basePath}.unlockLocations`,
          `引用了不存在的地点 ID: "${lid}"`
        );
      }
    }
    for (const cid of eff.grantClues ?? []) {
      if (!clueIds.has(cid)) {
        addError('REF_MISSING_CLUE', `${basePath}.grantClues`, `引用了不存在的线索 ID: "${cid}"`);
      }
    }
    for (const iid of [...(eff.grantItems ?? []), ...(eff.removeItems ?? [])]) {
      if (!itemIds.has(iid)) {
        addError('REF_MISSING_ITEM', `${basePath}.items`, `引用了不存在的物品 ID: "${iid}"`);
      }
    }
    for (const compId of Object.keys(eff.deltaCompanionTrust ?? {})) {
      if (!companionIds.has(compId)) {
        addError(
          'REF_MISSING_COMPANION',
          `${basePath}.deltaCompanionTrust`,
          `引用了不存在的队友 ID: "${compId}"`
        );
      }
    }
  };

  // --------------------------------------------------------------------------
  // 2. Manifest References & Initial State Sanity
  // --------------------------------------------------------------------------
  if (!actIds.has(pack.manifest.initialClock.actId)) {
    addError(
      'REF_MISSING_ACT',
      'manifest.initialClock.actId',
      `初始幕 ID "${pack.manifest.initialClock.actId}" 不存在于 manifest.acts`
    );
  }
  const initialAct = pack.manifest.acts.find((a) => a.id === pack.manifest.initialClock.actId);
  if (initialAct && !initialAct.playable) {
    addError(
      'INITIAL_ACT_NOT_PLAYABLE',
      'manifest.initialClock.actId',
      `初始幕 "${initialAct.id}" 的 playable 必须为 true`
    );
  }
  const playableActs = pack.manifest.acts.filter((a) => a.playable);
  if (playableActs.length === 0) {
    addError('NO_PLAYABLE_ACTS', 'manifest.acts', '模组包必须至少包含一个 playable=true 的幕');
  }

  if (!locationIds.has(pack.manifest.initialLocationId)) {
    addError(
      'REF_MISSING_LOCATION',
      'manifest.initialLocationId',
      `初始地点 "${pack.manifest.initialLocationId}" 不存在于 locations`
    );
  } else if (pack.manifest.initialSubAreaId) {
    const subs = subAreasByLocation.get(pack.manifest.initialLocationId);
    if (!subs?.has(pack.manifest.initialSubAreaId)) {
      addError(
        'REF_MISSING_SUBAREA',
        'manifest.initialSubAreaId',
        `初始子区域 "${pack.manifest.initialSubAreaId}" 不存在于地点 "${pack.manifest.initialLocationId}"`
      );
    }
  }

  for (const startItemId of pack.manifest.playerCreationGuide.startingItemIds) {
    if (!itemIds.has(startItemId)) {
      addError(
        'REF_MISSING_ITEM',
        'manifest.playerCreationGuide.startingItemIds',
        `开局物品 "${startItemId}" 不存在于 items`
      );
    }
  }

  // --------------------------------------------------------------------------
  // 3. Map Isolation, Coordinates & On-Disk Security Check
  // --------------------------------------------------------------------------
  const kpOnlyBasenames = new Set<string>();

  for (const map of pack.maps) {
    const norm = normalizeSlash(map.filePath);

    if (norm.includes('..')) {
      addError('MAP_PATH_TRAVERSAL', `maps.${map.id}.filePath`, `地图路径禁止包含 "..": "${map.filePath}"`);
    }

    if (map.visibility === 'kp_only') {
      kpOnlyBasenames.add(path.basename(norm).toLowerCase());
      if (norm.startsWith('public/')) {
        addError(
          'KP_MAP_IN_PUBLIC_DIR',
          `maps.${map.id}.filePath`,
          `安全违规：kp_only 地图 "${map.id}" 严禁放置在 public/ 目录下 ("${map.filePath}")`
        );
      }
    } else {
      // visibility === 'public'
      if (!norm.startsWith('public/')) {
        addError(
          'PUBLIC_MAP_OUTSIDE_PUBLIC_DIR',
          `maps.${map.id}.filePath`,
          `公开地图 "${map.id}" 必须位于 public/ 目录下，当前为 "${map.filePath}"`
        );
      }
      if (norm.includes('kp_internal')) {
        addError(
          'PUBLIC_MAP_IN_KP_DIR',
          `maps.${map.id}.filePath`,
          `公开地图 "${map.id}" 路径严禁指向 kp_internal ("${map.filePath}")`
        );
      }
      if (packDir) {
        const absFile = path.resolve(packDir, 'assets', 'maps', norm);
        if (!existsSync(absFile)) {
          addError(
            'MAP_FILE_MISSING',
            `maps.${map.id}.filePath`,
            `公开地图文件缺失: ${absFile}`
          );
        }
      }
    }

    // Check normalized coords on fogZones and overlayLayers
    for (const fz of map.fogZones) {
      for (let i = 0; i < fz.polygon.length; i += 1) {
        if (!isNormalizedPointValid(fz.polygon[i]!)) {
          addError(
            'COORD_OUT_OF_RANGE',
            `maps.${map.id}.fogZones.${fz.id}.polygon[${i}]`,
            `迷雾多边形坐标超出 [0,1] 范围`
          );
        }
      }
      validateConditionRefs(fz.revealCondition, `maps.${map.id}.fogZones.${fz.id}.revealCondition`);
    }

    for (const ov of map.overlayLayers) {
      validateConditionRefs(ov.unlockCondition, `maps.${map.id}.overlayLayers.${ov.id}.unlockCondition`);
      for (let li = 0; li < ov.lines.length; li += 1) {
        for (let pi = 0; pi < ov.lines[li]!.points.length; pi += 1) {
          if (!isNormalizedPointValid(ov.lines[li]!.points[pi]!)) {
            addError(
              'COORD_OUT_OF_RANGE',
              `maps.${map.id}.overlayLayers.${ov.id}.lines[${li}].points[${pi}]`,
              `叠加层线段坐标超出 [0,1] 范围`
            );
          }
        }
      }
      for (let ai = 0; ai < ov.annotations.length; ai += 1) {
        if (!isNormalizedPointValid(ov.annotations[ai]!.point)) {
          addError(
            'COORD_OUT_OF_RANGE',
            `maps.${map.id}.overlayLayers.${ov.id}.annotations[${ai}].point`,
            `叠加层标注坐标超出 [0,1] 范围`
          );
        }
        validateConditionRefs(
          ov.annotations[ai]!.unlockCondition,
          `maps.${map.id}.overlayLayers.${ov.id}.annotations[${ai}].unlockCondition`
        );
      }
    }
  }

  // Scan physical public/ folder if packDir is provided to ensure no kp_only asset leaked there
  if (packDir) {
    const publicDir = path.resolve(packDir, 'assets', 'maps', 'public');
    if (existsSync(publicDir)) {
      const filesInPublic = readdirSync(publicDir);
      for (const fname of filesInPublic) {
        const lower = fname.toLowerCase();
        if (kpOnlyBasenames.has(lower) || /(?:^|[_-])kp(?:\.|[_-])/.test(lower)) {
          addError(
            'KP_ASSET_LEAKED_IN_PUBLIC_DIR',
            `assets/maps/public/${fname}`,
            `物理防剧透违规：疑似 KP 专用图 "${fname}" 出现在 public/ 目录中`
          );
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. Location, Sub-Area, NPC, Clue, Item, Event, Companion Cross-References
  // --------------------------------------------------------------------------
  for (const loc of pack.locations) {
    if (loc.overworldCoord && !isNormalizedPointValid(loc.overworldCoord)) {
      addError(
        'COORD_OUT_OF_RANGE',
        `locations.${loc.id}.overworldCoord`,
        `地点 "${loc.id}" 大地图坐标超出 [0,1] 范围`
      );
    }

    if (loc.interiorMapAssetId) {
      const mapAsset = mapById.get(loc.interiorMapAssetId);
      if (!mapAsset) {
        addError(
          'REF_MISSING_MAP',
          `locations.${loc.id}.interiorMapAssetId`,
          `地点 "${loc.id}" 引用了不存在的室内地图 ID: "${loc.interiorMapAssetId}"`
        );
      } else if (mapAsset.visibility !== 'public') {
        addError(
          'INTERIOR_MAP_NOT_PUBLIC',
          `locations.${loc.id}.interiorMapAssetId`,
          `地点 "${loc.id}" 的室内图 "${mapAsset.id}" 不能是 kp_only`
        );
      }
    }

    for (const connId of loc.connectedLocationIds) {
      if (!locationIds.has(connId)) {
        addError(
          'REF_MISSING_LOCATION',
          `locations.${loc.id}.connectedLocationIds`,
          `地点 "${loc.id}" 邻接了不存在的地点 ID: "${connId}"`
        );
      }
    }
    for (const cid of loc.clueIds) {
      if (!clueIds.has(cid)) {
        addError(
          'REF_MISSING_CLUE',
          `locations.${loc.id}.clueIds`,
          `地点 "${loc.id}" 引用了不存在的线索 ID: "${cid}"`
        );
      }
    }
    for (const nid of loc.defaultNpcIds) {
      if (!npcIds.has(nid)) {
        addError(
          'REF_MISSING_NPC',
          `locations.${loc.id}.defaultNpcIds`,
          `地点 "${loc.id}" 引用了不存在的 NPC ID: "${nid}"`
        );
      }
    }

    validateConditionRefs(loc.unlockCondition, `locations.${loc.id}.unlockCondition`);
    validateConditionRefs(loc.revealTrueNameCondition, `locations.${loc.id}.revealTrueNameCondition`);

    const subIds = subAreasByLocation.get(loc.id) ?? new Set<string>();
    const linkedMapFogIds = new Set(
      (loc.interiorMapAssetId ? mapById.get(loc.interiorMapAssetId)?.fogZones : undefined)?.map(
        (f) => f.id
      ) ?? []
    );

    for (const sub of loc.subAreas) {
      if (sub.mapPosition && !isNormalizedPointValid(sub.mapPosition)) {
        addError(
          'COORD_OUT_OF_RANGE',
          `locations.${loc.id}.subAreas.${sub.id}.mapPosition`,
          `子区域 "${sub.id}" 坐标超出 [0,1] 范围`
        );
      }
      for (const nextSubId of sub.connectedSubAreaIds) {
        if (!subIds.has(nextSubId)) {
          addError(
            'REF_MISSING_SUBAREA',
            `locations.${loc.id}.subAreas.${sub.id}.connectedSubAreaIds`,
            `子区域 "${sub.id}" 邻接了不存在的子区域 ID: "${nextSubId}"`
          );
        }
      }
      for (const reqItem of sub.requiredItemIds) {
        if (!itemIds.has(reqItem)) {
          addError(
            'REF_MISSING_ITEM',
            `locations.${loc.id}.subAreas.${sub.id}.requiredItemIds`,
            `子区域 "${sub.id}" 所需道具不存在: "${reqItem}"`
          );
        }
      }
      for (const cid of sub.clueIds) {
        if (!clueIds.has(cid)) {
          addError(
            'REF_MISSING_CLUE',
            `locations.${loc.id}.subAreas.${sub.id}.clueIds`,
            `子区域 "${sub.id}" 引用了不存在的线索 ID: "${cid}"`
          );
        }
      }
      if (sub.fogZoneId && loc.interiorMapAssetId && !linkedMapFogIds.has(sub.fogZoneId)) {
        addError(
          'REF_MISSING_FOG_ZONE',
          `locations.${loc.id}.subAreas.${sub.id}.fogZoneId`,
          `子区域 "${sub.id}" 引用了地图 "${loc.interiorMapAssetId}" 中不存在的 fogZoneId: "${sub.fogZoneId}"`
        );
      }
      for (let oi = 0; oi < sub.stateOverrides.length; oi += 1) {
        const ov = sub.stateOverrides[oi]!;
        validateConditionRefs(ov.when, `locations.${loc.id}.subAreas.${sub.id}.stateOverrides[${oi}].when`);
        for (const cid of ov.clueIds ?? []) {
          if (!clueIds.has(cid)) {
            addError(
              'REF_MISSING_CLUE',
              `locations.${loc.id}.subAreas.${sub.id}.stateOverrides[${oi}].clueIds`,
              `引用了不存在的线索 ID: "${cid}"`
            );
          }
        }
      }
    }

    for (let oi = 0; oi < loc.stateOverrides.length; oi += 1) {
      const ov = loc.stateOverrides[oi]!;
      validateConditionRefs(ov.when, `locations.${loc.id}.stateOverrides[${oi}].when`);
      for (const nid of ov.npcIdsPresent ?? []) {
        if (!npcIds.has(nid)) {
          addError(
            'REF_MISSING_NPC',
            `locations.${loc.id}.stateOverrides[${oi}].npcIdsPresent`,
            `引用了不存在的 NPC ID: "${nid}"`
          );
        }
      }
      for (const cid of ov.clueIds ?? []) {
        if (!clueIds.has(cid)) {
          addError(
            'REF_MISSING_CLUE',
            `locations.${loc.id}.stateOverrides[${oi}].clueIds`,
            `引用了不存在的线索 ID: "${cid}"`
          );
        }
      }
    }
  }

  for (const npc of pack.npcs) {
    for (let si = 0; si < npc.secrets.length; si += 1) {
      validateConditionRefs(npc.secrets[si]!.unlockCondition, `npcs.${npc.id}.secrets[${si}].unlockCondition`);
    }
    for (let sc = 0; sc < npc.schedule.length; sc += 1) {
      const entry = npc.schedule[sc]!;
      validateConditionRefs(entry.when, `npcs.${npc.id}.schedule[${sc}].when`);
      if (!locationIds.has(entry.locationId)) {
        addError(
          'REF_MISSING_LOCATION',
          `npcs.${npc.id}.schedule[${sc}].locationId`,
          `NPC "${npc.id}" 日程指向不存在的地点: "${entry.locationId}"`
        );
      } else if (entry.subAreaId && !subAreasByLocation.get(entry.locationId)?.has(entry.subAreaId)) {
        addError(
          'REF_MISSING_SUBAREA',
          `npcs.${npc.id}.schedule[${sc}].subAreaId`,
          `NPC "${npc.id}" 日程指向地点 "${entry.locationId}" 中不存在的子区域: "${entry.subAreaId}"`
        );
      }
    }
  }

  for (const clue of pack.clues) {
    validateConditionRefs(clue.discoveryCheck?.autoSuccessIf, `clues.${clue.id}.discoveryCheck.autoSuccessIf`);
    validateEffectRefs(clue.onAcquireEffects, `clues.${clue.id}.onAcquireEffects`);
    for (const relCid of clue.relatedClueIds) {
      if (!clueIds.has(relCid)) {
        addError(
          'REF_MISSING_CLUE',
          `clues.${clue.id}.relatedClueIds`,
          `线索 "${clue.id}" 关联了不存在的线索 ID: "${relCid}"`
        );
      }
    }
    for (const relLid of clue.relatedLocationIds) {
      if (!locationIds.has(relLid)) {
        addError(
          'REF_MISSING_LOCATION',
          `clues.${clue.id}.relatedLocationIds`,
          `线索 "${clue.id}" 关联了不存在的地点 ID: "${relLid}"`
        );
      }
    }
    for (const sid of clue.studyRules?.grantsSpellIds ?? []) {
      if (!spellIds.has(sid)) {
        addError(
          'REF_MISSING_SPELL',
          `clues.${clue.id}.studyRules.grantsSpellIds`,
          `线索 "${clue.id}" 引用了不存在的法术 ID: "${sid}"`
        );
      }
    }
  }

  for (const item of pack.items) {
    validateEffectRefs(item.onUseEffects, `items.${item.id}.onUseEffects`);
  }

  for (const ev of pack.events) {
    if (!actIds.has(ev.actId)) {
      addError('REF_MISSING_ACT', `events.${ev.id}.actId`, `事件 "${ev.id}" 指向不存在的幕: "${ev.actId}"`);
    }
    validateConditionRefs(ev.triggerCondition, `events.${ev.id}.triggerCondition`);
    validateEffectRefs(ev.onTriggerEffects, `events.${ev.id}.onTriggerEffects`);
  }

  for (const comp of pack.companions) {
    for (let si = 0; si < comp.privateSecrets.length; si += 1) {
      validateConditionRefs(
        comp.privateSecrets[si]!.revealCondition,
        `companions.${comp.id}.privateSecrets[${si}].revealCondition`
      );
    }
    for (let bi = 0; bi < comp.offlineBeats.length; bi += 1) {
      validateConditionRefs(comp.offlineBeats[bi]!.when, `companions.${comp.id}.offlineBeats[${bi}].when`);
      validateEffectRefs(comp.offlineBeats[bi]!.effects, `companions.${comp.id}.offlineBeats[${bi}].effects`);
    }
    for (let hi = 0; hi < comp.cooperativeHooks.length; hi += 1) {
      const hook = comp.cooperativeHooks[hi]!;
      validateConditionRefs(hook.when, `companions.${comp.id}.cooperativeHooks[${hi}].when`);
      if (hook.targetLocationId && !locationIds.has(hook.targetLocationId)) {
        addError(
          'REF_MISSING_LOCATION',
          `companions.${comp.id}.cooperativeHooks[${hi}].targetLocationId`,
          `队友 "${comp.id}" 协查邀约指向不存在的地点: "${hook.targetLocationId}"`
        );
      }
    }
  }

  for (const tracker of pack.rules.customTrackers) {
    validateConditionRefs(tracker.unlockCondition, `rules.customTrackers.${tracker.id}.unlockCondition`);
    for (let ti = 0; ti < tracker.thresholds.length; ti += 1) {
      validateEffectRefs(
        tracker.thresholds[ti]!.effects,
        `rules.customTrackers.${tracker.id}.thresholds[${ti}].effects`
      );
    }
  }

  for (const hook of pack.rules.ruleHooks) {
    validateConditionRefs(hook.condition, `rules.ruleHooks.${hook.id}.condition`);
    validateEffectRefs(hook.effects, `rules.ruleHooks.${hook.id}.effects`);
    const targetLoc = hook.params['targetLocationId'];
    if (typeof targetLoc === 'string' && !locationIds.has(targetLoc)) {
      addError(
        'REF_MISSING_LOCATION',
        `rules.ruleHooks.${hook.id}.params.targetLocationId`,
        `规则钩子 "${hook.id}" 指向不存在的地点 ID: "${targetLoc}"`
      );
    }
  }

  for (const slice of pack.backgroundSlices) {
    for (const aid of slice.actIds) {
      if (!actIds.has(aid)) {
        addError(
          'REF_MISSING_ACT',
          `backgroundSlices.${slice.id}.actIds`,
          `背景分片 "${slice.id}" 指向不存在的幕 ID: "${aid}"`
        );
      }
    }
    validateConditionRefs(slice.unlockCondition, `backgroundSlices.${slice.id}.unlockCondition`);
  }

  // --------------------------------------------------------------------------
  // 5. L0 Anti-Spoiler & Redact Term Leak Audit
  // --------------------------------------------------------------------------
  const forbiddenL0Terms = new Set<string>();
  for (const rule of pack.rules.globalRedactRules) {
    for (const term of rule.terms) {
      if (term.trim()) forbiddenL0Terms.add(term.trim());
    }
  }
  for (const act of pack.manifest.acts) {
    for (const rule of act.redactRules) {
      for (const term of rule.terms) {
        if (term.trim()) forbiddenL0Terms.add(term.trim());
      }
    }
  }

  const checkL0Text = (text: string | undefined, fieldPath: string) => {
    if (!text) return;
    for (const term of forbiddenL0Terms) {
      if (text.includes(term)) {
        addError(
          'L0_SPOILER_LEAK',
          fieldPath,
          `L0 公开字段包含高敏防泄密词汇 "${term}"，违反 0% 剧透规范`
        );
      }
    }
  };

  checkL0Text(pack.manifest.publicSummary, 'manifest.publicSummary');
  checkL0Text(pack.manifest.subtitle, 'manifest.subtitle');
  for (let i = 0; i < pack.manifest.tags.length; i += 1) {
    checkL0Text(pack.manifest.tags[i], `manifest.tags[${i}]`);
  }
  checkL0Text(pack.manifest.playerCreationGuide.publicHook, 'manifest.playerCreationGuide.publicHook');
  checkL0Text(
    pack.manifest.playerCreationGuide.eraAndSetting,
    'manifest.playerCreationGuide.eraAndSetting'
  );
  for (let i = 0; i < pack.manifest.playerCreationGuide.creationConstraints.length; i += 1) {
    checkL0Text(
      pack.manifest.playerCreationGuide.creationConstraints[i],
      `manifest.playerCreationGuide.creationConstraints[${i}]`
    );
  }
  for (const act of pack.manifest.acts) {
    checkL0Text(act.publicTitle, `manifest.acts.${act.id}.publicTitle`);
    if (act.playable && act.order <= 1 && act.maxKpSpoilerTier === 'L3') {
      addWarning(
        'EARLY_ACT_L3_EXPOSED',
        `manifest.acts.${act.id}.maxKpSpoilerTier`,
        `早期幕 "${act.id}" 允许 L3 级剧透进入 KP 上下文，建议设为 L1 或 L2`
      );
    }
  }
  for (const loc of pack.locations) {
    if (loc.publicAlias) {
      checkL0Text(loc.publicAlias, `locations.${loc.id}.publicAlias`);
    } else if (loc.spoilerTier === 'L0' || loc.unlockedByDefault) {
      checkL0Text(loc.name, `locations.${loc.id}.name`);
    }
    if ((loc.spoilerTier === 'L2' || loc.spoilerTier === 'L3') && loc.unlockedByDefault && !loc.publicAlias) {
      addWarning(
        'HIGH_SPOILER_LOCATION_NO_ALIAS',
        `locations.${loc.id}`,
        `高敏地点 "${loc.id}" (${loc.spoilerTier}) 默认解锁但未设置 publicAlias`
      );
    }
    for (const sub of loc.subAreas) {
      if (sub.publicAlias) {
        checkL0Text(sub.publicAlias, `locations.${loc.id}.subAreas.${sub.id}.publicAlias`);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 6. Basic State Flow & Reachability Analysis
  // --------------------------------------------------------------------------
  const reachableLocations = new Set<string>();
  const queue: string[] = [];

  const enqueueLoc = (lid: string) => {
    if (locationIds.has(lid) && !reachableLocations.has(lid)) {
      reachableLocations.add(lid);
      queue.push(lid);
    }
  };

  enqueueLoc(pack.manifest.initialLocationId);
  for (const loc of pack.locations) {
    if (loc.unlockedByDefault || loc.unlockCondition) {
      enqueueLoc(loc.id);
    }
  }

  // Collect all locations unlocked or targeted by effects, hooks, and companions
  const collectEffectTargets = (eff: StateEffect | undefined) => {
    if (!eff) return;
    if (eff.setLocationId) enqueueLoc(eff.setLocationId);
    for (const lid of eff.unlockLocations ?? []) enqueueLoc(lid);
  };
  for (const ev of pack.events) collectEffectTargets(ev.onTriggerEffects);
  for (const cl of pack.clues) collectEffectTargets(cl.onAcquireEffects);
  for (const it of pack.items) collectEffectTargets(it.onUseEffects);
  for (const hk of pack.rules.ruleHooks) {
    collectEffectTargets(hk.effects);
    const tl = hk.params['targetLocationId'];
    if (typeof tl === 'string') enqueueLoc(tl);
  }
  for (const tr of pack.rules.customTrackers) {
    for (const th of tr.thresholds) collectEffectTargets(th.effects);
  }
  for (const comp of pack.companions) {
    for (const b of comp.offlineBeats) collectEffectTargets(b.effects);
    for (const h of comp.cooperativeHooks) {
      if (h.targetLocationId) enqueueLoc(h.targetLocationId);
    }
  }

  // BFS along connectedLocationIds
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const loc = locationById.get(cur);
    if (!loc) continue;
    for (const nextId of loc.connectedLocationIds) {
      enqueueLoc(nextId);
    }
  }

  for (const loc of pack.locations) {
    if (!reachableLocations.has(loc.id)) {
      addWarning(
        'LOCATION_UNREACHABLE',
        `locations.${loc.id}`,
        `地点 "${loc.id}" (${loc.name}) 未被默认解锁、未设置 unlockCondition、也未被任何邻接边或事件效果引用`
      );
    }
  }

  // Check each playable act has at least one event
  const eventsByAct = new Map<string, number>();
  for (const ev of pack.events) {
    eventsByAct.set(ev.actId, (eventsByAct.get(ev.actId) ?? 0) + 1);
  }
  for (const act of playableActs) {
    if ((eventsByAct.get(act.id) ?? 0) === 0) {
      addWarning(
        'PLAYABLE_ACT_NO_EVENTS',
        `manifest.acts.${act.id}`,
        `可玩幕 "${act.id}" 下没有配置任何 SceneEvent`
      );
    }
  }

  const publicMaps = pack.maps.filter((m) => m.visibility === 'public').length;
  const kpOnlyMaps = pack.maps.length - publicMaps;

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      acts: pack.manifest.acts.length,
      playableActs: playableActs.length,
      maps: pack.maps.length,
      publicMaps,
      kpOnlyMaps,
      locations: pack.locations.length,
      subAreas: totalSubAreas,
      npcs: pack.npcs.length,
      clues: pack.clues.length,
      items: pack.items.length,
      spells: pack.spells.length,
      events: pack.events.length,
      companions: pack.companions.length,
      customTrackers: pack.rules.customTrackers.length,
      ruleHooks: pack.rules.ruleHooks.length,
      reachableLocations: reachableLocations.size,
    },
  };
}
