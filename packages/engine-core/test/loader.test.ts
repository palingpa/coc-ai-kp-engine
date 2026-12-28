import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  listAvailableModules,
  loadModulePack,
  ModulePackLoadError,
  resolvePublicMapAssetPath,
  validateModulePack,
  type LoadedModulePack,
} from '../dist/index.js';

async function writeModulePackToDisk(
  modulesRoot: string,
  pack: LoadedModulePack,
  createPublicMapFiles = true
): Promise<string> {
  const packDir = path.join(modulesRoot, pack.manifest.id);
  await mkdir(path.join(packDir, 'data'), { recursive: true });
  await mkdir(path.join(packDir, 'assets', 'maps', 'public'), { recursive: true });
  await mkdir(path.join(packDir, 'assets', 'maps', 'kp_internal'), { recursive: true });

  await writeFile(path.join(packDir, 'manifest.json'), JSON.stringify(pack.manifest, null, 2));
  await writeFile(path.join(packDir, 'data', 'maps.json'), JSON.stringify(pack.maps, null, 2));
  await writeFile(path.join(packDir, 'data', 'locations.json'), JSON.stringify(pack.locations, null, 2));
  await writeFile(path.join(packDir, 'data', 'npcs.json'), JSON.stringify(pack.npcs, null, 2));
  await writeFile(path.join(packDir, 'data', 'clues.json'), JSON.stringify(pack.clues, null, 2));
  await writeFile(path.join(packDir, 'data', 'items.json'), JSON.stringify(pack.items, null, 2));
  await writeFile(path.join(packDir, 'data', 'spells.json'), JSON.stringify(pack.spells, null, 2));
  await writeFile(path.join(packDir, 'data', 'events.json'), JSON.stringify(pack.events, null, 2));
  await writeFile(path.join(packDir, 'data', 'companions.json'), JSON.stringify(pack.companions, null, 2));
  await writeFile(path.join(packDir, 'data', 'rules.json'), JSON.stringify(pack.rules, null, 2));
  await writeFile(
    path.join(packDir, 'data', 'background.json'),
    JSON.stringify(pack.backgroundSlices, null, 2)
  );

  if (createPublicMapFiles) {
    for (const m of pack.maps) {
      const target = path.join(packDir, 'assets', 'maps', m.filePath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, 'FAKE_IMAGE_BYTES');
    }
  }
  return packDir;
}

function makeValidMinimalPack(id = 'demo-pack'): LoadedModulePack {
  return {
    manifest: {
      schemaVersion: '1.0.0',
      id,
      title: '演示模组',
      version: '1.0.0',
      author: 'tester',
      license: 'MIT',
      ruleset: 'CoC-7th',
      era: '1920s',
      tags: ['密室'],
      publicSummary: '一个完全无剧透的公开简介。',
      playerCreationGuide: {
        publicHook: '雨夜造访古宅。',
        eraAndSetting: '1920年代新英格兰',
        recommendedOccupations: ['antiquarian'],
        recommendedSkills: ['spot_hidden'],
        creationConstraints: [],
        startingItemIds: ['item_key'],
      },
      initialClock: {
        actId: 'act1',
        day: 1,
        dateLabel: '1924-10-12',
        minuteOfDay: 1200,
        worldLayer: 'default',
        loopCount: 0,
      },
      initialLocationId: 'loc_foyer',
      initialSubAreaId: 'sub_hall',
      supportedFeatures: {
        hasInteractiveMaps: true,
        hasCompanions: false,
        hasMultiWorldLayers: false,
        hasLoopMechanics: false,
        hasCinemaCombatOption: true,
      },
      acts: [
        {
          id: 'act1',
          order: 1,
          title: '第一幕',
          publicTitle: '第一幕',
          playable: true,
          maxKpSpoilerTier: 'L2',
          kpActOverview: '探索宅邸',
          redactRules: [],
        },
      ],
      dataFiles: {
        maps: 'data/maps.json',
        locations: 'data/locations.json',
        npcs: 'data/npcs.json',
        clues: 'data/clues.json',
        items: 'data/items.json',
        spells: 'data/spells.json',
        events: 'data/events.json',
        companions: 'data/companions.json',
        rules: 'data/rules.json',
        background: 'data/background.json',
      },
    },
    maps: [
      {
        id: 'map_house',
        title: '宅邸一层',
        kind: 'interior',
        filePath: 'public/house_f1.png',
        visibility: 'public',
        width: 1000,
        height: 800,
        invertForDarkMode: true,
        fogZones: [],
        overlayLayers: [],
      },
      {
        id: 'map_kp_ref',
        title: 'KP 标注图',
        kind: 'overworld',
        filePath: 'kp_internal/house_kp.jpg',
        visibility: 'kp_only',
        width: 1000,
        height: 800,
        invertForDarkMode: false,
        fogZones: [],
        overlayLayers: [],
      },
    ],
    locations: [
      {
        id: 'loc_foyer',
        name: '古宅门厅',
        spoilerTier: 'L0',
        unlockedByDefault: true,
        overworldCoord: { x: 0.5, y: 0.5 },
        interiorMapAssetId: 'map_house',
        defaultTravelMinutes: 0,
        connectedLocationIds: [],
        baseDescription: '昏暗的木质门厅。',
        subAreas: [
          {
            id: 'sub_hall',
            name: '主大厅',
            spatialDescription: '中央有旋转楼梯。',
            connectedSubAreaIds: [],
            requiredItemIds: [],
            clueIds: ['clue_note'],
            stateOverrides: [],
          },
        ],
        clueIds: [],
        defaultNpcIds: [],
        stateOverrides: [],
      },
    ],
    npcs: [],
    clues: [
      {
        id: 'clue_note',
        title: '泛黄纸条',
        category: 'document',
        spoilerTier: 'L1',
        playerSummary: '写着一行匆忙的警告。',
        kpContext: '',
        relatedClueIds: [],
        relatedLocationIds: ['loc_foyer'],
      },
    ],
    items: [
      {
        id: 'item_key',
        name: '黄铜钥匙',
        category: 'key',
        spoilerTier: 'L0',
        playerDescription: '沉甸甸的老式钥匙。',
        kpHiddenProperties: '',
        tags: [],
      },
    ],
    spells: [],
    events: [
      {
        id: 'evt_open',
        title: '开场',
        actId: 'act1',
        kind: 'opening',
        spoilerTier: 'L0',
        triggerCondition: { actId: 'act1' },
        onceOnly: true,
        priority: 100,
        kpDirective: '雨水敲打窗棂。',
      },
    ],
    companions: [],
    rules: {
      customTrackers: [],
      ruleHooks: [],
      kpStyleGuidelines: [],
      globalRedactRules: [{ terms: ['幕后黑手真名'], allowIfFlag: 'flag_final' }],
    },
    backgroundSlices: [],
  };
}

describe('Module Pack Loader & Static Validator', () => {
  it('lists, loads, validates a clean module pack and enforces physical map path isolation', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'coc-engine-test-'));
    try {
      const pack = makeValidMinimalPack('clean-pack');
      const packDir = await writeModulePackToDisk(tmpRoot, pack);

      const list = await listAvailableModules(tmpRoot);
      assert.equal(list.length, 1);
      assert.equal(list[0]!.id, 'clean-pack');
      assert.equal(list[0]!.playableActsCount, 1);

      const loaded = await loadModulePack(tmpRoot, 'clean-pack');
      assert.equal(loaded.manifest.id, 'clean-pack');

      const report = validateModulePack(loaded, packDir);
      assert.equal(report.valid, true, JSON.stringify(report.errors));
      assert.equal(report.errors.length, 0);

      // Safe public map path resolution
      const pubAsset = loaded.maps.find((m) => m.id === 'map_house')!;
      const kpAsset = loaded.maps.find((m) => m.id === 'map_kp_ref')!;
      assert.ok(resolvePublicMapAssetPath(tmpRoot, 'clean-pack', pubAsset));
      assert.equal(resolvePublicMapAssetPath(tmpRoot, 'clean-pack', kpAsset), null);

      // Reject path traversal moduleId
      await assert.rejects(
        () => loadModulePack(tmpRoot, '../escape'),
        ModulePackLoadError
      );
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('catches broken refs, kp_only map in public/, out-of-range coords, and L0 spoiler leaks', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'coc-engine-bad-'));
    try {
      const badPack = makeValidMinimalPack('bad-pack');
      // 1. L0 spoiler leak in publicSummary
      badPack.manifest.publicSummary = '其实这一切都是幕后黑手真名干的！';
      // 2. kp_only map wrongly placed in public/
      badPack.maps[1]!.filePath = 'public/leaked_kp.jpg';
      // 3. Broken clue & NPC ref in location
      badPack.locations[0]!.clueIds.push('clue_nonexistent');
      badPack.locations[0]!.defaultNpcIds.push('npc_ghost');
      // 4. Out of range coord (bypassing schema manually to test validator)
      badPack.locations[0]!.overworldCoord = { x: 1.5, y: -0.2 };

      const packDir = await writeModulePackToDisk(tmpRoot, badPack);
      const report = validateModulePack(badPack, packDir);

      assert.equal(report.valid, false);
      const codes = new Set(report.errors.map((e) => e.code));
      assert.ok(codes.has('L0_SPOILER_LEAK'), `Missing L0_SPOILER_LEAK in ${[...codes]}`);
      assert.ok(codes.has('KP_MAP_IN_PUBLIC_DIR'), `Missing KP_MAP_IN_PUBLIC_DIR in ${[...codes]}`);
      assert.ok(codes.has('REF_MISSING_CLUE'), `Missing REF_MISSING_CLUE in ${[...codes]}`);
      assert.ok(codes.has('REF_MISSING_NPC'), `Missing REF_MISSING_NPC in ${[...codes]}`);
      assert.ok(codes.has('COORD_OUT_OF_RANGE'), `Missing COORD_OUT_OF_RANGE in ${[...codes]}`);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('successfully loads and validates the real workspace module packs if present', async () => {
    const workspaceModulesRoot = path.resolve(process.cwd(), '../../modules');
    const available = await listAvailableModules(workspaceModulesRoot);
    for (const mod of available) {
      const loaded = await loadModulePack(workspaceModulesRoot, mod.id);
      const report = validateModulePack(loaded, path.join(workspaceModulesRoot, mod.id));
      assert.equal(
        report.valid,
        true,
        `Module "${mod.id}" validation errors: ${JSON.stringify(report.errors, null, 2)}`
      );
    }
  });
});
