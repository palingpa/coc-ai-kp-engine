import fs from 'node:fs';
import path from 'node:path';
import {
  LoadedModulePackSchema,
  ModuleManifestSchema,
  advanceWorldClock,
  applyLuckToCheck,
  applyStateEffect,
  applyStatePatch,
  buildInvestigatorSheet,
  createInitialGameState,
  deriveTimeSlot,
  evaluateCheckModifiers,
  evaluateStateCondition,
  formatClockLabel,
  formatClockTime,
  getCurrentAct,
  getCurrentMaxKpSpoilerTier,
  isLocationUnlocked,
  isSpoilerTierAllowed,
  performCheck,
  performPushRoll,
  projectPublicModuleSummary,
  resolveActiveEvents,
  resolveActiveRedactTerms,
  resolveActiveRuleHooks,
  resolveCurrentLocationDetail,
  resolveEffectiveBackgroundSlices,
  resolveLocationDetail,
  resolveLocationDisplayName,
  resolvePublicMapAssetPath,
  resolvePublicMapState,
  resolveSanMitigationFactor,
  resolveSubAreaDisplayName,
  resolveVisibleTrackers,
  rollInvestigatorAttributes,
  type Attributes,
  type CharacterCreationDraft,
  type CheckRequest,
  type CheckResult,
  type GameState,
  type InvestigatorSheet,
  type KpStatePatch,
  type LoadedModulePack,
} from '@coc-kp/engine-core';

// Re-export core deterministic functions directly from @coc-kp/engine-core
export {
  advanceWorldClock,
  applyLuckToCheck,
  applyStateEffect,
  applyStatePatch,
  createInitialGameState,
  deriveTimeSlot,
  evaluateCheckModifiers,
  evaluateStateCondition,
  formatClockLabel,
  formatClockTime,
  getCurrentAct,
  getCurrentMaxKpSpoilerTier,
  isLocationUnlocked,
  isSpoilerTierAllowed,
  performCheck,
  performPushRoll,
  projectPublicModuleSummary,
  resolveActiveEvents,
  resolveActiveRedactTerms,
  resolveActiveRuleHooks,
  resolveCurrentLocationDetail,
  resolveEffectiveBackgroundSlices,
  resolveLocationDetail,
  resolveLocationDisplayName,
  resolvePublicMapAssetPath,
  resolvePublicMapState,
  resolveSanMitigationFactor,
  resolveSubAreaDisplayName,
  resolveVisibleTrackers,
};

export function rollStandardAttributes(): { attributes: Attributes; luck: number } {
  const rolled = rollInvestigatorAttributes();
  return { attributes: rolled.attributes, luck: rolled.luck };
}

export function buildInvestigatorFromDraft(
  draft: CharacterCreationDraft,
  pack: LoadedModulePack
): InvestigatorSheet {
  const itemMap = new Map(pack.items.map((it) => [it.id, it]));
  const startingInventory = pack.manifest.playerCreationGuide.startingItemIds
    .map((itemId) => itemMap.get(itemId))
    .filter((it): it is NonNullable<typeof it> => Boolean(it))
    .map((it) => ({
      id: `inv_${it.id}`,
      templateId: it.id,
      name: it.name,
      category: it.category,
      quantity: 1,
      description: it.playerDescription,
      damage: it.damage,
      range: it.range,
      ammo: it.ammoMax,
      ammoMax: it.ammoMax,
      tags: [...it.tags],
      equipped: false,
    }));

  const sheet = buildInvestigatorSheet(draft, {
    strictCreditRating: false,
    startingInventory,
  });

  if (!sheet.residence && pack.manifest.playerCreationGuide.defaultResidence) {
    sheet.residence = pack.manifest.playerCreationGuide.defaultResidence;
  }
  return sheet;
}

export function executeEngineCheck(
  request: CheckRequest,
  pack: LoadedModulePack,
  state: GameState
): { result: CheckResult; kpDirectives: string[] } {
  const modEval = evaluateCheckModifiers(pack, state, request);
  const sanMitigationFactor =
    request.kind === 'san' ? resolveSanMitigationFactor(pack, state) : undefined;

  const result = performCheck(modEval.modifiedRequest, {
    extraBonusDice: modEval.extraBonusDice,
    extraPenaltyDice: modEval.extraPenaltyDice,
    sanMitigationFactor,
  });

  return {
    result,
    kpDirectives: modEval.kpDirectives,
  };
}

export function applyKpPatchWithCore(
  state: GameState,
  patch: KpStatePatch,
  pack: LoadedModulePack
) {
  return applyStatePatch(state, patch, pack);
}

export function loadModulePackFromDiskSync(packDir: string): LoadedModulePack {
  const manifestRaw = JSON.parse(
    fs.readFileSync(path.join(packDir, 'manifest.json'), 'utf8')
  );
  const manifest = ModuleManifestSchema.parse(manifestRaw);

  const readJson = (relPath: string, fallback: unknown) => {
    const full = path.join(packDir, relPath);
    if (!fs.existsSync(full)) return fallback;
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  };

  return LoadedModulePackSchema.parse({
    manifest,
    maps: readJson(manifest.dataFiles.maps, []),
    locations: readJson(manifest.dataFiles.locations, []),
    npcs: readJson(manifest.dataFiles.npcs, []),
    clues: readJson(manifest.dataFiles.clues, []),
    items: readJson(manifest.dataFiles.items, []),
    spells: readJson(manifest.dataFiles.spells, []),
    events: readJson(manifest.dataFiles.events, []),
    companions: readJson(manifest.dataFiles.companions, []),
    rules: readJson(manifest.dataFiles.rules, {
      customTrackers: [],
      ruleHooks: [],
      kpStyleGuidelines: [],
      globalRedactRules: [],
    }),
    backgroundSlices: readJson(manifest.dataFiles.background, []),
  });
}
