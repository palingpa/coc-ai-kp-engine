import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceWorldClock,
  applyStatePatch,
  buildInvestigatorSheet,
  createInitialGameState,
  evaluateCheckModifiers,
  evaluateDamageResistance,
  evaluateStateCondition,
  resolveActiveEvents,
  resolveActiveRedactTerms,
  resolveCurrentLocationDetail,
  resolveEffectiveLocations,
  resolvePublicMapState,
  resolveSanMitigationFactor,
  resolveVisibleTrackers,
  type CheckRequest,
  type LoadedModulePack,
} from '../dist/index.js';

function createSyntheticModulePack(): LoadedModulePack {
  return {
    manifest: {
      schemaVersion: '1.0.0',
      id: 'synthetic-test-pack',
      title: '测试模组',
      version: '1.0.0',
      author: 'test',
      license: 'MIT',
      ruleset: 'CoC-7th',
      era: '1990s',
      tags: ['现代', '悬疑'],
      publicSummary: '一座雾气弥漫的港口小镇发生了失踪事件。',
      playerCreationGuide: {
        publicHook: '你受托调查一起港口仓库失窃案。',
        eraAndSetting: '1990年代沿海港口',
        recommendedOccupations: ['private_investigator'],
        recommendedSkills: ['spot_hidden', 'psychology'],
        creationConstraints: [],
        startingItemIds: ['item_flashlight', 'item_enchanted_pistol'],
      },
      initialClock: {
        actId: 'act1',
        day: 1,
        dateLabel: '1994年4月1日',
        minuteOfDay: 420, // 07:00
        worldLayer: 'primary',
        loopCount: 0,
      },
      initialLocationId: 'loc_harbor',
      initialSubAreaId: 'sub_dock',
      supportedFeatures: {
        hasInteractiveMaps: true,
        hasCompanions: true,
        hasMultiWorldLayers: true,
        hasLoopMechanics: true,
        hasCinemaCombatOption: true,
      },
      acts: [
        {
          id: 'act1',
          order: 1,
          title: '第一幕：迷雾港口',
          publicTitle: '第一幕',
          playable: true,
          maxKpSpoilerTier: 'L2',
          kpActOverview: '调查港口与仓库。',
          redactRules: [{ terms: ['终极真相词'], allowIfFlag: 'flag_reveal_all' }],
        },
        {
          id: 'act2',
          order: 2,
          title: '第二幕：未开放',
          publicTitle: '第二幕',
          playable: false,
          maxKpSpoilerTier: 'L3',
          kpActOverview: '',
          redactRules: [],
          phaseEndNotice: 'Phase 1 已通关，存档保留。',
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
        id: 'map_city',
        title: '港口总图',
        kind: 'overworld',
        filePath: 'public/city.jpg',
        visibility: 'public',
        width: 1000,
        height: 800,
        invertForDarkMode: false,
        fogZones: [],
        overlayLayers: [
          {
            id: 'ov_secret_lines',
            label: '几何连线',
            spoilerTier: 'L1',
            unlockCondition: { flagsAll: ['flag_pattern_found'] },
            lines: [
              {
                points: [
                  { x: 0.1, y: 0.2 },
                  { x: 0.8, y: 0.7 },
                ],
                stroke: '#ef4444',
                dashed: true,
              },
            ],
            annotations: [],
          },
        ],
      },
      {
        id: 'map_harbor_floor',
        title: '仓库平面图',
        kind: 'interior',
        filePath: 'public/harbor.png',
        visibility: 'public',
        width: 800,
        height: 600,
        invertForDarkMode: true,
        fogZones: [
          {
            id: 'fog_vault',
            label: '暗室迷雾',
            polygon: [
              { x: 0.5, y: 0.5 },
              { x: 0.9, y: 0.5 },
              { x: 0.9, y: 0.9 },
            ],
            revealedByDefault: false,
          },
        ],
        overlayLayers: [],
      },
      {
        id: 'map_kp_secret',
        title: 'KP 参考图',
        kind: 'overworld',
        filePath: 'kp_internal/city_kp.jpg',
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
        id: 'loc_harbor',
        mapCode: '1',
        name: '旧港口秘密仓库',
        publicAlias: '港口三号棚',
        revealTrueNameCondition: { cluesAll: ['clue_ledger'] },
        spoilerTier: 'L0',
        unlockedByDefault: true,
        overworldCoord: { x: 0.2, y: 0.3 },
        interiorMapAssetId: 'map_harbor_floor',
        defaultTravelMinutes: 15,
        connectedLocationIds: ['loc_ruins'],
        baseDescription: '白天的港口熙熙攘攘。',
        subAreas: [
          {
            id: 'sub_dock',
            name: '装卸码头',
            spatialDescription: '临海木栈道，北侧有铁门通向仓库暗室。',
            connectedSubAreaIds: ['sub_vault'],
            requiredItemIds: [],
            clueIds: ['clue_ledger'],
            stateOverrides: [],
          },
          {
            id: 'sub_vault',
            name: '地下暗室',
            publicAlias: '上锁的北侧铁门后',
            spatialDescription: '潮湿冰冷的混凝土暗室。',
            connectedSubAreaIds: ['sub_dock'],
            lockRule: '需铁门钥匙或困难锁匠检定',
            requiredItemIds: [],
            fogZoneId: 'fog_vault',
            clueIds: [],
            stateOverrides: [
              {
                when: { worldLayer: 'mirror' },
                spatialDescription: '暗室墙壁渗出暗红水汽，空间扭曲。',
              },
            ],
          },
        ],
        clueIds: [],
        defaultNpcIds: ['npc_guard'],
        stateOverrides: [
          {
            when: { timeSlot: 'night' },
            description: '入夜后港口死寂无声，只有潮水拍岸。',
            npcIdsPresent: [],
          },
        ],
      },
      {
        id: 'loc_ruins',
        name: '异界废墟',
        spoilerTier: 'L2',
        unlockedByDefault: false,
        overworldCoord: { x: 0.8, y: 0.8 },
        defaultTravelMinutes: 0,
        connectedLocationIds: ['loc_harbor'],
        baseDescription: '半坍塌的石室废墟。',
        subAreas: [],
        clueIds: [],
        defaultNpcIds: [],
        stateOverrides: [],
      },
    ],
    npcs: [
      {
        id: 'npc_guard',
        name: '老周',
        aliases: ['值班员'],
        faction: 'harbor',
        role: '看门人',
        isCreature: false,
        spoilerTier: 'L1',
        publicAppearance: '穿着褪色雨衣的中年男子。',
        personalityAndVoice: '寡言谨慎',
        attitudeToPlayer: '中立',
        interactionRuleNotes: [],
        hiddenAgenda: '替幕后势力看守货物',
        hiddenAgendaSpoilerTier: 'L2',
        secrets: [
          {
            id: 'sec_l3',
            content: '终极黑幕秘密',
            spoilerTier: 'L3',
          },
        ],
        schedule: [
          {
            when: { timeSlot: 'morning' },
            locationId: 'loc_harbor',
            subAreaId: 'sub_dock',
            activity: '核对货单',
            accessibleToPlayer: true,
          },
        ],
      },
    ],
    clues: [
      {
        id: 'clue_ledger',
        title: '发潮的货运账本',
        category: 'document',
        spoilerTier: 'L1',
        playerSummary: '账本记录了异常的午夜装船班次。',
        kpContext: '指向仓库真正用途。',
        onAcquireEffects: {
          setFlags: { flag_found_ledger: true },
        },
        relatedClueIds: [],
        relatedLocationIds: ['loc_harbor'],
      },
    ],
    items: [
      {
        id: 'item_flashlight',
        name: '强光手电',
        category: 'tool',
        spoilerTier: 'L0',
        playerDescription: '耐用的金属手电筒。',
        kpHiddenProperties: '',
        tags: ['light'],
      },
      {
        id: 'item_enchanted_pistol',
        name: '纹路手枪',
        category: 'weapon',
        spoilerTier: 'L1',
        playerDescription: '枪身刻有细密纹路的旧式手枪。',
        kpHiddenProperties: '附魔武器',
        damage: '1D10',
        ammoMax: 6,
        tags: ['firearm', 'enchanted'],
      },
    ],
    spells: [],
    events: [
      {
        id: 'evt_night_alarm',
        title: '午夜异响',
        actId: 'act1',
        kind: 'crisis',
        spoilerTier: 'L1',
        triggerCondition: {
          actId: 'act1',
          timeSlot: 'night',
          flagsAll: ['flag_found_ledger'],
        },
        onceOnly: true,
        priority: 90,
        kpDirective: '仓库深处传来非人的低沉回响。',
      },
    ],
    companions: [
      {
        id: 'comp_chen',
        slotId: 'investigator_2',
        name: '陈涛',
        roleLabel: '搭档',
        publicPersona: '爽朗的同行记者',
        speechStyle: '干脆利落',
        contactChannel: 'BP机',
        initialTrust: 40,
        privateKnowledge: ['曾见过神秘货船'],
        privateSecrets: [],
        forbiddenKnowledge: ['不知道外在宇宙真相'],
        offlineBeats: [
          {
            id: 'beat_1',
            when: { minuteGte: 540 },
            privateProgressSummary: '陈涛在档案馆查到了旧船名。',
          },
        ],
        cooperativeHooks: [
          {
            id: 'hook_pager_1',
            title: '档案馆协查',
            when: { minuteGte: 540 },
            channel: 'BP机',
            incomingMessage: '老地方见，我查到船籍了。',
            targetLocationId: 'loc_harbor',
            kpSceneGuidance: '引导玩家联系陈涛',
            rewardTrustDelta: 15,
          },
        ],
      },
    ],
    rules: {
      customTrackers: [
        {
          id: 'addiction_count',
          label: '成瘾次数',
          description: '异常物质摄入次数',
          valueType: 'number',
          initialValue: 0,
          min: 0,
          spoilerTier: 'L1',
          visibleToPlayer: true,
          unlockCondition: { trackersGte: { addiction_count: 1 } },
          thresholds: [
            {
              valueGte: 2,
              label: '重度成瘾',
              kpDirective: '进入每小时戒断计时',
              effects: { setFlags: { flag_addicted: true } },
            },
          ],
        },
        {
          id: 'withdrawal_hours',
          label: '戒断小时',
          description: '连续未摄入小时数',
          valueType: 'number',
          initialValue: 0,
          min: 0,
          spoilerTier: 'L1',
          visibleToPlayer: true,
          unlockCondition: { trackersGte: { addiction_count: 2 } },
          thresholds: [],
        },
      ],
      ruleHooks: [
        {
          id: 'hook_withdrawal_penalty',
          name: '每小时戒断惩罚骰',
          trigger: 'on_time_advance',
          spoilerTier: 'L1',
          condition: { trackersGte: { addiction_count: 2 } },
          actionType: 'periodic_penalty',
          params: {
            intervalMinutes: 60,
            trackerId: 'withdrawal_hours',
            penaltyStartHour: 2,
            maxPenaltyDice: 5,
          },
          kpDirective: '戒断期每小时递增惩罚骰',
        },
        {
          id: 'hook_death_loop',
          name: '死亡拦截转场',
          trigger: 'on_player_death',
          spoilerTier: 'L2',
          condition: { worldLayer: 'primary', loopCount: 0 },
          actionType: 'death_interceptor',
          params: {
            sanLossDice: '1d5',
            targetWorldLayer: 'mirror',
            targetLocationId: 'loc_ruins',
            incLoopCount: 1,
            resetInventoryToStarting: true,
          },
          kpDirective: '拦截死亡，不要判负，直接转入异界废墟！',
        },
        {
          id: 'hook_enchanted_bypass',
          name: '附魔穿透护甲',
          trigger: 'on_damage_before',
          spoilerTier: 'L2',
          actionType: 'damage_resistance',
          params: {
            bypassArmorTag: 'flesh_ward',
            requiredWeaponTag: 'enchanted',
            mpCostFormula: '1d3',
          },
          kpDirective: '附魔武器无视血肉防护术护甲',
        },
        {
          id: 'hook_san_cushion',
          name: 'SAN 弹性缓释',
          trigger: 'on_san_loss',
          spoilerTier: 'L2',
          actionType: 'custom_directive',
          params: {
            recommendedScale: 0.75,
            autoClearTempInsanityOnLayerShift: true,
          },
          kpDirective: '启用 0.75 弹性理智缓释系数',
        },
      ],
      kpStyleGuidelines: [],
      globalRedactRules: [{ terms: ['禁止剧透词'], allowIfFlag: 'flag_reveal_all' }],
    },
    backgroundSlices: [],
  };
}

function makeTestInvestigator() {
  return buildInvestigatorSheet({
    name: '测试员',
    gender: '女',
    age: 26,
    residence: '港口',
    birthplace: '港口',
    occupationId: 'journalist',
    attributes: {
      STR: 50,
      CON: 60,
      SIZ: 50,
      DEX: 60,
      APP: 60,
      INT: 70,
      POW: 65,
      EDU: 70,
    },
    luck: 50,
    creditRating: 20,
    occupationSkillPoints: {
      library_use: 40,
      psychology: 40,
    },
    interestSkillPoints: {
      spot_hidden: 40,
    },
    backstory: {},
  });
}

describe('Multi-Dimensional State Machine, Condition Solver & Rule Hooks', () => {
  it('evaluates StateCondition across time, layer, loop, flags, clues, items, trackers, NPCs & trust', () => {
    const pack = createSyntheticModulePack();
    const state = createInitialGameState(pack, makeTestInvestigator(), {
      sessionId: 'sess_1',
      branchNodeId: 'root',
    });

    assert.equal(
      evaluateStateCondition(
        {
          actId: 'act1',
          day: 1,
          timeSlot: 'morning',
          worldLayer: 'primary',
          loopCount: 0,
          itemsAll: ['item_flashlight'],
          npcAlive: ['npc_guard'],
          companionTrustGte: { comp_chen: 40 },
        },
        state
      ),
      true
    );

    assert.equal(
      evaluateStateCondition({ flagsAll: ['missing_flag'] }, state),
      false
    );
    assert.equal(
      evaluateStateCondition({ companionTrustGte: { comp_chen: 80 } }, state),
      false
    );
  });

  it('resolves dynamic aliases, stateOverrides, spatial topology, spoiler-cropped NPCs & redact terms', () => {
    const pack = createSyntheticModulePack();
    const state = createInitialGameState(pack, makeTestInvestigator(), {
      sessionId: 'sess_1',
      branchNodeId: 'root',
    });

    // Before finding clue_ledger, alias is shown instead of true name
    const locs = resolveEffectiveLocations(pack, state);
    const harbor = locs.find((l) => l.locationId === 'loc_harbor')!;
    assert.equal(harbor.displayName, '港口三号棚');
    assert.equal(harbor.trueNameRevealed, false);

    const detailMorning = resolveCurrentLocationDetail(pack, state)!;
    assert.equal(detailMorning.description, '白天的港口熙熙攘攘。');
    assert.equal(detailMorning.presentNpcs.length, 1);
    // L3 secret is physically cropped because act1 maxKpSpoilerTier === 'L2'
    assert.equal(detailMorning.presentNpcs[0]!.kpEligibleSecrets.length, 0);
    assert.ok(detailMorning.spatialTopologyText.includes('装卸码头'));
    assert.ok(detailMorning.spatialTopologyText.includes('地下暗室'));

    // Public map state never exposes kp_only maps and masks unrevealed fog zones
    const pubMap = resolvePublicMapState(pack, state);
    assert.equal(pubMap.overworld?.mapId, 'map_city');
    assert.equal(pubMap.currentInterior?.activeFogPolygons.length, 1);

    // Redact terms active before flag_reveal_all
    const redactTerms = resolveActiveRedactTerms(pack, state);
    assert.ok(redactTerms.includes('禁止剧透词'));
    assert.ok(redactTerms.includes('终极真相词'));

    // Grant clue_ledger and advance to night (21:00 = +840 min from 07:00 -> 1260 min = night)
    const patched = applyStatePatch(
      state,
      {
        grantClueIds: ['clue_ledger'],
        advanceMinutes: 840,
      },
      pack
    );

    // Original state must remain completely immutable!
    assert.equal(state.acquiredClueIds.length, 0);
    assert.equal(state.clock.timeSlot, 'morning');

    // New state has true name revealed, night override description, clue onAcquire flag, and night event active!
    const detailNight = resolveCurrentLocationDetail(pack, patched.state)!;
    assert.equal(detailNight.displayName, '旧港口秘密仓库');
    assert.equal(detailNight.description, '入夜后港口死寂无声，只有潮水拍岸。');
    assert.equal(patched.state.flags['flag_found_ledger'], true);
    assert.equal(patched.activeEvents.length, 1);
    assert.equal(patched.activeEvents[0]!.id, 'evt_night_alarm');
    assert.equal(resolveActiveEvents(pack, patched.state).length, 1);

    // Companion offline beat and pager invite triggered when passing minute 540
    assert.equal(patched.newlyDeliveredCompanionMessages.length, 1);
    assert.equal(patched.newlyDeliveredCompanionMessages[0]!.companionId, 'comp_chen');
  });

  it('executes hourly periodic_penalty tracker hooks and applies escalating penalty dice to checks', () => {
    const pack = createSyntheticModulePack();
    let state = createInitialGameState(pack, makeTestInvestigator(), {
      sessionId: 'sess_2',
      branchNodeId: 'root',
    });

    // Add 2 to addiction_count -> crosses threshold 2 -> sets flag_addicted & reveals visible tracker
    const step1 = applyStatePatch(state, { deltaTrackers: { addiction_count: 2 } }, pack);
    state = step1.state;
    assert.equal(state.flags['flag_addicted'], true);
    assert.equal(step1.triggeredThresholds.some((t) => t.newlyCrossed && t.trackerId === 'addiction_count'), true);
    assert.equal(resolveVisibleTrackers(pack, state).length, 2);

    // Advance 3 hours (180 minutes) -> withdrawal_hours becomes 3 -> penaltyStartHour=2 => 2 penalty dice!
    const step2 = applyStatePatch(state, { advanceMinutes: 180 }, pack);
    state = step2.state;
    assert.equal(state.customTrackers['withdrawal_hours'], 3);
    assert.equal(step2.triggeredHooks.some((h) => h.hookId === 'hook_withdrawal_penalty'), true);

    const checkReq: CheckRequest = {
      checkId: 'c1',
      actorId: state.investigator.id,
      actorName: state.investigator.name,
      kind: 'skill',
      skillId: 'spot_hidden',
      skillName: '侦查',
      targetValue: 65,
      difficulty: 'regular',
      bonusDice: 0,
      penaltyDice: 0,
      visibility: 'public',
      pushable: true,
      canSpendLuck: true,
      isPushed: false,
      reason: '侦查',
    };

    const mod = evaluateCheckModifiers(pack, state, checkReq);
    assert.equal(mod.modifiedRequest.penaltyDice, 2);
    assert.equal(mod.extraPenaltyDice, 0);

    // Advance 2 more hours -> withdrawal_hours = 5 -> 4 total penalty dice (2 in schema + 2 extraPenaltyDice)
    const step3 = applyStatePatch(state, { advanceMinutes: 120 }, pack);
    const mod2 = evaluateCheckModifiers(pack, step3.state, checkReq);
    assert.equal(mod2.modifiedRequest.penaltyDice, 2);
    assert.equal(mod2.extraPenaltyDice, 2);
  });

  it('intercepts lethal HP <= 0 via death_interceptor hook without triggering game-over death', () => {
    const pack = createSyntheticModulePack();
    const state = createInitialGameState(pack, makeTestInvestigator(), {
      sessionId: 'sess_3',
      branchNodeId: 'root',
    });
    state.investigator.condition.insanityState = 'bout_of_madness';

    // Drop HP by -99 -> triggers hook_death_loop!
    const res = applyStatePatch(state, { hpDelta: -99 }, pack);
    assert.equal(res.interceptedDeath, true);
    assert.equal(res.state.investigator.condition.dead, false);
    assert.equal(res.state.investigator.derived.hp, res.state.investigator.derived.hpMax);
    assert.equal(res.state.clock.worldLayer, 'mirror');
    assert.equal(res.state.clock.loopCount, 1);
    assert.equal(res.state.currentLocationId, 'loc_ruins');
    assert.equal(res.pendingSanChecks.length, 1);
    assert.equal(res.pendingSanChecks[0]!.lossOnFailure, '1d5');
    // Temporary insanity auto-cleared on layer shift per hook_san_cushion
    assert.equal(res.state.investigator.condition.insanityState, 'sane');

    // Verify elastic SAN mitigation factor and damage resistance evaluator
    assert.equal(resolveSanMitigationFactor(pack, res.state), 0.75);
    const dmgRes = evaluateDamageResistance(pack, res.state, ['enchanted'], ['flesh_ward']);
    assert.deepEqual(dmgRes.armorBypassRule, {
      targetArmorTag: 'flesh_ward',
      requiredWeaponTag: 'enchanted',
    });
    assert.equal(dmgRes.mpCostFormula, '1d3');
  });

  it('advances world clock across midnight cleanly and increments Chinese date labels', () => {
    const adv = advanceWorldClock(
      {
        actId: 'act1',
        day: 1,
        dateLabel: '1994年4月1日',
        minuteOfDay: 1380, // 23:00
        timeSlot: 'night',
        worldLayer: 'primary',
        loopCount: 0,
      },
      120 // +2 hours => next day 01:00
    );
    assert.equal(adv.daysAdvanced, 1);
    assert.equal(adv.clock.day, 2);
    assert.equal(adv.clock.dateLabel, '1994年4月2日');
    assert.equal(adv.clock.minuteOfDay, 60);
    assert.equal(adv.clock.timeSlot, 'late_night');
  });
});
