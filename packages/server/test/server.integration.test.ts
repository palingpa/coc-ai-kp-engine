import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { LlmConfig, PublicSessionState, TestLlmConnectionResponse } from '@coc-kp/shared';
import { createServerApp, type ServerAppContext } from '../src/app.js';
import { OpenAiCompatibleClient } from '../src/llm/openai-client.js';
import { KP_NATIVE_TOOLS } from '../src/llm/parser.js';
import type { LlmClient, LlmCompletionRequest, LlmCompletionResponse } from '../src/llm/types.js';

// ============================================================================
// Mock LLM Client that records prompts & drives deterministic multi-step flows
// ============================================================================

class MockLlmClient implements LlmClient {
  public recordedCalls: Array<{ purpose: string; messages: LlmCompletionRequest['messages'] }> = [];
  public nextResponseFactory: ((req: LlmCompletionRequest) => Partial<LlmCompletionResponse>) | null =
    null;

  async complete(_config: LlmConfig, req: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    this.recordedCalls.push({ purpose: req.purpose, messages: req.messages });
    const custom = this.nextResponseFactory?.(req);
    return {
      content:
        custom?.content ??
        `<kp_thought>机密思考：真相绝不可说</kp_thought>
<state_patch>{"advanceMinutes": 10}</state_patch>
<narrative>夜雾漫过潮湿的街角，你听见远处传来低沉的汽笛声。</narrative>`,
      toolCalls: custom?.toolCalls ?? [],
      truncated: custom?.truncated,
      usedMode: custom?.usedMode ?? 'structured_tags',
      model: 'mock-kp-model',
      usage: custom?.usage ?? { promptTokens: 400, completionTokens: 120, cachedTokens: 100 },
    };
  }

  async testConnection(_config: LlmConfig): Promise<TestLlmConnectionResponse> {
    return {
      ok: true,
      latencyMs: 12,
      modelResponded: 'mock-kp-model',
      nativeToolsSupported: true,
    };
  }
}

function createFixtureModulePack(modulesRoot: string): void {
  const packDir = path.join(modulesRoot, 'test-mystery');
  fs.mkdirSync(path.join(packDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(packDir, 'assets', 'maps', 'public'), { recursive: true });
  fs.mkdirSync(path.join(packDir, 'assets', 'maps', 'kp_internal'), { recursive: true });

  // Tiny valid PNG bytes for public & kp_internal map files
  const dummyPng = Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea7d6d5ab0000000049454e44ae426082',
    'hex'
  );
  fs.writeFileSync(path.join(packDir, 'assets', 'maps', 'public', 'city_pl.png'), dummyPng);
  fs.writeFileSync(path.join(packDir, 'assets', 'maps', 'kp_internal', 'danhai_kp.jpg'), dummyPng);

  const manifest = {
    schemaVersion: '1.0.0',
    id: 'test-mystery',
    title: '雾港档案（测试模组）',
    version: '1.0.0',
    author: 'Test',
    license: 'CC BY-NC',
    ruleset: 'CoC-7th',
    era: '1994 现代都市',
    tags: ['悬疑', '调查'],
    publicSummary: '一座港口城市的神秘失踪案。',
    playerCreationGuide: {
      publicHook: '你在港口醒来，准备展开调查。',
      eraAndSetting: '1994 年沿海港口',
      recommendedOccupations: ['private_investigator'],
      recommendedSkills: ['spot_hidden', 'psychology'],
      creationConstraints: [],
      defaultResidence: '海滨公寓',
      startingItemIds: ['item_flashlight'],
    },
    initialClock: {
      actId: 'act_0',
      day: 1,
      dateLabel: 'Day 1',
      minuteOfDay: 1260,
      worldLayer: 'default',
      loopCount: 0,
    },
    initialLocationId: 'loc_pier',
    supportedFeatures: {
      hasInteractiveMaps: true,
      hasCompanions: true,
      hasMultiWorldLayers: false,
      hasLoopMechanics: false,
      hasCinemaCombatOption: true,
    },
    acts: [
      {
        id: 'act_0',
        order: 0,
        title: '第一幕：港口迷雾',
        publicTitle: '第一幕',
        playable: true,
        maxKpSpoilerTier: 'L1',
        kpActOverview: '调查港口现场并搜集初步线索。',
        redactRules: [
          {
            terms: ['终极黑幕代号XYZ'],
            allowIfFlag: 'unlocked_ultimate_truth',
          },
        ],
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
  };

  fs.writeFileSync(path.join(packDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  fs.writeFileSync(
    path.join(packDir, 'data', 'maps.json'),
    JSON.stringify([
      {
        id: 'map_overworld',
        title: '雾港总图',
        kind: 'overworld',
        filePath: 'public/city_pl.png',
        visibility: 'public',
        width: 1000,
        height: 800,
        invertForDarkMode: false,
        fogZones: [],
        overlayLayers: [],
      },
      {
        id: 'map_kp_secret',
        title: '守秘人机密总图',
        kind: 'overworld',
        filePath: 'kp_internal/danhai_kp.jpg',
        visibility: 'kp_only',
        width: 1000,
        height: 800,
        invertForDarkMode: false,
        fogZones: [],
        overlayLayers: [],
      },
    ])
  );

  fs.writeFileSync(
    path.join(packDir, 'data', 'locations.json'),
    JSON.stringify([
      {
        id: 'loc_pier',
        mapCode: '1',
        name: '东码头',
        spoilerTier: 'L0',
        unlockedByDefault: true,
        overworldCoord: { x: 0.2, y: 0.3 },
        defaultTravelMinutes: 15,
        connectedLocationIds: ['loc_warehouse'],
        baseDescription: '潮湿的木质栈桥与停泊的旧渔船。',
        subAreas: [
          {
            id: 'sub_dock',
            name: '栈桥尽头',
            spatialDescription: '北侧通往铁门，南侧临海，地上有油灯。',
            connectedSubAreaIds: [],
          },
        ],
        clueIds: ['clue_ticket'],
        defaultNpcIds: [],
        stateOverrides: [],
      },
      {
        id: 'loc_warehouse',
        mapCode: '2',
        name: '走私暗仓',
        publicAlias: '港口旧仓库',
        revealTrueNameCondition: { flagsAll: ['inspected_warehouse'] },
        spoilerTier: 'L1',
        unlockedByDefault: false,
        overworldCoord: { x: 0.6, y: 0.5 },
        defaultTravelMinutes: 20,
        connectedLocationIds: ['loc_pier'],
        baseDescription: '生锈的卷帘门紧闭。',
        subAreas: [],
        clueIds: [],
        defaultNpcIds: [],
        stateOverrides: [],
      },
    ])
  );

  fs.writeFileSync(path.join(packDir, 'data', 'npcs.json'), JSON.stringify([]));
  fs.writeFileSync(
    path.join(packDir, 'data', 'clues.json'),
    JSON.stringify([
      {
        id: 'clue_ticket',
        title: '染血船票',
        category: 'physical',
        spoilerTier: 'L1',
        playerSummary: '一张通往旧仓库码头的货船票据。',
        kpContext: '指向港口旧仓库。',
        relatedClueIds: [],
        relatedLocationIds: ['loc_warehouse'],
      },
    ])
  );
  fs.writeFileSync(
    path.join(packDir, 'data', 'items.json'),
    JSON.stringify([
      {
        id: 'item_flashlight',
        name: '强光手电',
        category: 'tool',
        spoilerTier: 'L0',
        playerDescription: '一只电量充足的金属手电筒。',
        kpHiddenProperties: '',
        tags: [],
      },
    ])
  );
  fs.writeFileSync(path.join(packDir, 'data', 'spells.json'), JSON.stringify([]));
  fs.writeFileSync(
    path.join(packDir, 'data', 'events.json'),
    JSON.stringify([
      {
        id: 'ev_open',
        title: '开局导入',
        actId: 'act_0',
        kind: 'opening',
        spoilerTier: 'L0',
        triggerCondition: { actId: 'act_0' },
        onceOnly: true,
        priority: 100,
        kpDirective: '描写调查员在雾气弥漫的东码头醒来。',
        readAloudText: '冰冷的海风拍打着你的脸颊。',
      },
    ])
  );
  fs.writeFileSync(
    path.join(packDir, 'data', 'companions.json'),
    JSON.stringify([
      {
        id: 'comp_lin',
        slotId: 'investigator_2',
        name: '林远',
        roleLabel: '失踪案协查记者',
        publicPersona: '戴金丝眼镜的冷静记者。',
        speechStyle: '简短干练',
        contactChannel: 'BP机',
        initialTrust: 40,
        privateKnowledge: ['我昨晚看到一艘无牌货轮靠岸。'],
        privateSecrets: [
          {
            id: 'sec_lin_1',
            summary: '我的妹妹也在那艘船上失踪了。',
            minTrustToHint: 40,
            minTrustToReveal: 75,
          },
        ],
        forbiddenKnowledge: ['终极黑幕代号XYZ', '调查员的隐藏过去'],
        offlineBeats: [],
        cooperativeHooks: [
          {
            id: 'hook_lin_pager',
            title: '林远的BP机求援',
            when: { flagsAll: ['found_ticket'] },
            channel: 'BP机留言',
            incomingMessage: '东码头不太对劲，方便的话在旧仓库外碰头。',
            kpSceneGuidance: '希望约主角一起查看仓库，但还不完全信任对方。',
            rewardTrustDelta: 15,
            completionFlag: 'replied_lin_hook',
          },
        ],
      },
    ])
  );
  fs.writeFileSync(
    path.join(packDir, 'data', 'rules.json'),
    JSON.stringify({
      customTrackers: [],
      ruleHooks: [],
      kpStyleGuidelines: ['克制、写实'],
      globalRedactRules: [],
    })
  );
  fs.writeFileSync(
    path.join(packDir, 'data', 'background.json'),
    JSON.stringify([
      {
        id: 'bg_l1',
        title: '港口近况',
        spoilerTier: 'L1',
        actIds: ['act_0'],
        content: '近来港口夜航频繁，工人议论纷纷。',
      },
      {
        id: 'bg_l3_secret',
        title: '终极真相',
        spoilerTier: 'L3',
        actIds: [],
        content: '终极黑幕代号XYZ：这是一切事件的终极幕后秘密，绝不可泄露到 Act 0！',
      },
    ])
  );
}

describe('packages/server end-to-end integration (Mock LLM + node:sqlite)', () => {
  let tmpDir: string;
  let mockLlm: MockLlmClient;
  let ctx: ServerAppContext;
  let server: Server;
  let baseUrl: string;
  let sessionId: string;
  let initialBranchId: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coc-kp-server-test-'));
    const modulesRoot = path.join(tmpDir, 'modules');
    createFixtureModulePack(modulesRoot);

    mockLlm = new MockLlmClient();
    ctx = createServerApp({
      dbPath: path.join(tmpDir, 'engine.sqlite'),
      modulesRoot,
      llmClient: mockLlm,
    });

    await new Promise<void>((resolve) => {
      server = ctx.app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists LLM settings with masked API key and passes connection test', async () => {
    const putRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'https://proxy.example.com/v1',
        apiKey: 'sk-secret-key-9876543210',
        kpModel: 'mock-kp-model',
        toolMode: 'auto',
      }),
    });
    assert.equal(putRes.status, 200);
    const view = (await putRes.json()) as { configured: boolean; apiKeyMasked: string };
    assert.equal(view.configured, true);
    assert.ok(!view.apiKeyMasked.includes('9876543210'));
    assert.equal(view.apiKeyMasked, 'sk-s****3210');

    const testRes = await fetch(`${baseUrl}/api/settings/test`, { method: 'POST' });
    assert.equal(testRes.status, 200);
    const testBody = (await testRes.json()) as TestLlmConnectionResponse;
    assert.equal(testBody.ok, true);
  });

  it('strictly blocks kp_internal and danhai_kp.jpg while serving whitelisted public maps', async () => {
    const okRes = await fetch(`${baseUrl}/api/modules/test-mystery/maps/map_overworld`);
    assert.equal(okRes.status, 200);

    const blocked1 = await fetch(`${baseUrl}/api/modules/test-mystery/maps/danhai_kp.jpg`);
    assert.equal(blocked1.status, 403);

    const blocked2 = await fetch(
      `${baseUrl}/api/modules/test-mystery/maps/${encodeURIComponent('../kp_internal/danhai_kp.jpg')}`
    );
    assert.equal(blocked2.status, 403);

    const blocked3 = await fetch(`${baseUrl}/api/modules/test-mystery/maps/map_kp_secret`);
    assert.equal(blocked3.status, 403);
  });

  it('creates session, runs opening, physically crops L3 background from KP prompt, and scrubs spoiler terms', async () => {
    mockLlm.recordedCalls = [];
    mockLlm.nextResponseFactory = () => ({
      content: `<kp_thought>后台绝密思考：不要告诉玩家真相</kp_thought>
<narrative>雾气笼罩东码头。你隐约听到风里似乎有人提到终极黑幕代号XYZ。</narrative>`,
    });

    const createRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        moduleId: 'test-mystery',
        character: {
          name: '陈默',
          gender: '男',
          age: 29,
          occupationId: 'private_investigator',
          attributes: { STR: 60, CON: 60, SIZ: 65, DEX: 65, APP: 55, INT: 75, POW: 65, EDU: 70 },
          luck: 60,
          creditRating: 20,
          occupationSkillPoints: { spot_hidden: 40, psychology: 40 },
          interestSkillPoints: { firearms_handgun: 30 },
          backstory: {},
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const body = (await createRes.json()) as { session: PublicSessionState };
    sessionId = body.session.sessionId;
    initialBranchId = body.session.currentBranchNodeId;

    // Opening narrative must have stripped <kp_thought> and redacted locked term
    const kpText = body.session.messages[0]?.content ?? '';
    assert.ok(!kpText.includes('后台绝密思考'));
    assert.ok(!kpText.includes('终极黑幕代号XYZ'));
    assert.ok(kpText.includes('【■■】'));

    // Verify L3 background slice was physically cropped from KP system prompt
    const sysPrompt = mockLlm.recordedCalls[0]?.messages[0]?.content ?? '';
    assert.ok(sysPrompt.includes('近来港口夜航频繁'));
    assert.ok(!sysPrompt.includes('这是一切事件的终极幕后秘密'));
  });

  it('handles two-phase public check, secret roll isolation, state patch, and companion offline hook', async () => {
    // Turn 1: KP requests a secret check AND then in Pass 2 requests a public check + applies state patch
    let callIdx = 0;
    mockLlm.nextResponseFactory = () => {
      callIdx += 1;
      if (callIdx === 1) {
        return {
          content: `<kp_thought>先暗骰侦查</kp_thought>
<kp_actions>{"requestSecretChecks": [{"actorId": "investigator_1", "actorName": "陈默", "kind": "skill", "skillId": "psychology", "skillName": "心理学", "targetValue": 50, "reason": "暗中察觉异常"}]}</kp_actions>
<narrative>等待暗骰...</narrative>`,
        };
      }
      return {
        content: `<kp_thought>暗骰完毕，给线索并要求明骰侦查</kp_thought>
<state_patch>{"advanceMinutes": 15, "setFlags": {"found_ticket": true}, "grantClueIds": ["clue_ticket"], "unlockLocationIds": ["loc_warehouse"]}</state_patch>
<kp_actions>{"requestPublicCheck": {"actorId": "investigator_1", "actorName": "陈默", "kind": "skill", "skillId": "spot_hidden", "skillName": "侦查", "targetValue": 65, "difficulty": "regular", "reason": "搜查栈桥木箱缝隙"}}</kp_actions>
<narrative>你在木箱下发现一张染血船票，但暗影中似乎还有别的东西，请先过一个【侦查】检定。</narrative>`,
      };
    };

    const actRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我俯身检查栈桥木箱四周。' }),
    });
    assert.equal(actRes.status, 200);
    const actBody = (await actRes.json()) as { session: PublicSessionState };

    // Secret roll MUST NOT leak to player DTO
    const serialized = JSON.stringify(actBody.session);
    assert.ok(!serialized.includes('secretCheckResults'));
    assert.ok(!serialized.includes('暗中察觉异常'));
    assert.ok(!serialized.includes('kpThought'));

    // Public check must be pending, clue acquired, warehouse unlocked with publicAlias (NOT true name)
    assert.ok(actBody.session.pendingPublicCheck);
    assert.equal(actBody.session.pendingPublicCheck?.skillName, '侦查');
    assert.equal(actBody.session.clues.length, 1);
    const whMarker = actBody.session.maps.overworld?.markers.find(
      (m) => m.locationId === 'loc_warehouse'
    );
    assert.ok(whMarker);
    assert.equal(whMarker.displayName, '港口旧仓库');

    // Companion offline hook triggered by found_ticket flag
    const lin = actBody.session.companions.find((c) => c.id === 'comp_lin');
    assert.equal(lin?.unreadMessageCount, 1);

    // Resolve public check
    mockLlm.nextResponseFactory = () => ({
      content: `<kp_thought>根据明骰结果继续</kp_thought>
<narrative>借着强光手电，你辨认出木箱边缘刻着一串模糊的数字。</narrative>`,
    });

    const callCount = mockLlm.recordedCalls.length;
    const checkId = actBody.session.pendingPublicCheck!.checkId;
    const roll = await fetch(baseUrl + '/api/sessions/' + sessionId + '/checks/resolve?stream=1', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkId, action: 'roll' }),
    });
    const stream = await roll.text();
    assert.match(stream, /public_check_resolved/);
    assert.doesNotMatch(stream, /narrative_delta|directives|secretCheckResults/);
    const paused = ctx.orchestrator.getPublicSession(sessionId).session;
    assert.equal(paused.pendingRoll?.result.checkId, checkId);
    assert.equal(paused.messages.length, actBody.session.messages.length);
    assert.equal(paused.canReroll, false);
    await assert.rejects(ctx.orchestrator.resolvePublicCheck({ sessionId, req: { checkId, action: 'roll' } }));
    await assert.rejects(ctx.orchestrator.rerollLastTurn({ sessionId, req: {} }));
    assert.equal(mockLlm.recordedCalls.length, callCount);

    const resolveRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/checks/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        checkId: actBody.session.pendingPublicCheck!.checkId,
        action: 'confirm',
      }),
    });
    assert.equal(resolveRes.status, 200);
    const resolvedBody = (await resolveRes.json()) as { session: PublicSessionState };
    assert.equal(resolvedBody.session.pendingPublicCheck, null);
    const lastMsg = resolvedBody.session.messages.at(-1);
    assert.equal(lastMsg?.publicCheckResults.length, 1);
    assert.deepEqual(lastMsg?.publicCheckResults[0], paused.pendingRoll?.result);
    assert.ok(mockLlm.recordedCalls.at(-1)?.messages.some(m => m.content === paused.messages.at(-1)?.content));
    assert.equal(resolvedBody.session.pendingRoll, undefined);
  });

  it('isolates companion sub-agent context from KP truth and supports SSE streaming + branch rewind', async () => {
    mockLlm.recordedCalls = [];
    mockLlm.nextResponseFactory = () => ({
      content: '我在旧仓库北侧转角等你，别带外人。',
    });

    const compRes = await fetch(
      `${baseUrl}/api/sessions/${sessionId}/companions/comp_lin/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '收到BP机，我马上过去。', hookId: 'hook_lin_pager' }),
      }
    );
    assert.equal(compRes.status, 200);
    const compBody = (await compRes.json()) as { reply: string; session: PublicSessionState };
    assert.ok(compBody.reply.includes('旧仓库'));

    // Companion system prompt MUST NOT contain KP background slices or kpThought
    const compPrompt = mockLlm.recordedCalls[0]?.messages[0]?.content ?? '';
    assert.ok(compPrompt.includes('你完全不知道的事'));
    assert.ok(!compPrompt.includes('近来港口夜航频繁'));
    assert.ok(!compPrompt.includes('暗骰完毕'));

    // SSE stream test on /action?stream=1
    mockLlm.nextResponseFactory = () => ({
      content: '<narrative>你沿着码头石阶缓步前行。</narrative>',
    });
    const sseRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/action?stream=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ input: '我沿着栈桥走向出口。' }),
    });
    assert.equal(sseRes.status, 200);
    const sseText = await sseRes.text();
    assert.ok(sseText.includes('"type":"turn_started"'));
    assert.ok(sseText.includes('"type":"narrative_delta"'));
    assert.ok(sseText.includes('"type":"state_synced"'));
    assert.ok(sseText.includes('"type":"turn_finished"'));

    // Create manual checkpoint & rewind to initialBranchId with parallel fork
    const cpRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/checkpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: '手动存档点A' }),
    });
    assert.equal(cpRes.status, 201);

    const rewindRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetBranchNodeId: initialBranchId,
        forkNewBranch: true,
        forkLabel: '回到开局重选路线',
      }),
    });
    assert.equal(rewindRes.status, 200);
    const rewound = (await rewindRes.json()) as { session: PublicSessionState };
    assert.equal(rewound.session.turnIndex, 0);
    assert.equal(rewound.session.clues.length, 0);
    assert.ok(rewound.session.branches.some((b) => b.label === '回到开局重选路线'));
    assert.ok(rewound.session.branches.some((b) => b.label === '手动存档点A'));
  });

  it('persists failures, enforces push/luck restrictions and keeps dice on KP rewrites', async () => {
    const resolve = (checkId: string, action: 'roll' | 'push' | 'spend_luck' | 'confirm', luckAmount?: number) =>
      ctx.orchestrator.resolvePublicCheck({ sessionId, req: { checkId, action, luckAmount } });

    async function failedRoll() {
      mockLlm.nextResponseFactory = () => ({
        content: '<narrative>请检定。</narrative><kp_actions>{"requestPublicCheck":{"skillName":"锁匠","targetValue":40,"reason":"开锁"}}</kp_actions>',
      });
      const { session } = await ctx.orchestrator.handlePlayerAction({ sessionId, input: '开锁' });
      const checkId = session.pendingPublicCheck!.checkId;
      await assert.rejects(resolve(checkId, 'push'));
      await assert.rejects(resolve(checkId, 'spend_luck', 5));
      await assert.rejects(resolve(checkId, 'confirm'));
      // Seed a known failed die in the temporary database, never in the client request.
      const snap = ctx.db.getCurrentSnapshot(sessionId)!;
      snap.gameState.pendingRoll = {
        directives: ['private'], luckCost: 5,
        result: {
          checkId, request: snap.gameState.pendingPublicCheck!, rolledValue: 45,
          diceDetail: { unitsDie: 5, tensDice: [4], chosenTens: 4 }, effectiveThreshold: 40,
          success: false, outcomeLevel: 'failure', luckSpent: 0, isPushed: false,
          timestamp: new Date().toISOString(),
        },
      };
      ctx.db.updateCurrentBranchInPlace(snap);
      mockLlm.nextResponseFactory = () => ({ content: '<narrative>结算。</narrative>' });
      return checkId;
    }

    const first = await failedRoll();
    const pushed = (await resolve(first, 'push')).session.pendingRoll!;
    assert.equal(pushed.originalValue, 45);
    assert.equal(pushed.result.isPushed, true);
    assert.ok(!JSON.stringify(pushed).includes('private'));
    await assert.rejects(resolve(first, 'push'));
    await assert.rejects(resolve(first, 'spend_luck'));
    const final = await resolve(first, 'confirm');
    assert.deepEqual(final.session.messages.at(-1)?.publicCheckResults[0], pushed.result);
    await assert.rejects(resolve(first, 'confirm'));

    const second = await failedRoll();
    const luckBefore = ctx.orchestrator.getPublicSession(sessionId).session.investigator.derived.luck;
    await assert.rejects(resolve(second, 'spend_luck', 1));
    const lucked = (await resolve(second, 'spend_luck', 5)).session;
    assert.equal(lucked.pendingRoll?.result.rolledValue, 40);
    assert.equal(lucked.pendingRoll?.result.diceDetail.unitsDie, 5);
    assert.equal(lucked.investigator.derived.luck, luckBefore);
    await assert.rejects(resolve(second, 'push'));
    const confirmed = await resolve(second, 'confirm');
    assert.equal(confirmed.session.investigator.derived.luck, luckBefore - 5);
    const rewrite = await ctx.orchestrator.rerollLastTurn({ sessionId, req: {} });
    assert.equal(rewrite.session.investigator.derived.luck, luckBefore - 5);
    assert.deepEqual(rewrite.session.messages.at(-1)?.publicCheckResults[0], lucked.pendingRoll?.result);
  });

  it('pauses SAN rolls without allowing luck or a push, then applies the loss once', async () => {
    mockLlm.nextResponseFactory = () => ({
      content: '<narrative>检定理智。</narrative><kp_actions>{"requestPublicCheck":{"kind":"san","targetValue":50,"reason":"目击","sanLossOnSuccess":"1","sanLossOnFailure":"1"}}</kp_actions>',
    });
    const { session } = await ctx.orchestrator.handlePlayerAction({ sessionId, input: '抬头看' });
    const checkId = session.pendingPublicCheck!.checkId;
    const resolve = (action: 'roll' | 'confirm' | 'spend_luck' | 'push') =>
      ctx.orchestrator.resolvePublicCheck({ sessionId, req: { action, checkId } });
    const paused = (await resolve('roll')).session;
    assert.equal(paused.investigator.derived.san, session.investigator.derived.san);
    assert.equal(paused.pendingRoll?.result.sanLost, 1);
    assert.equal(paused.pendingRoll?.luckCost, undefined);
    await assert.rejects(resolve('spend_luck'));
    await assert.rejects(resolve('push'));
    mockLlm.nextResponseFactory = () => ({ content: '<narrative>你缓了缓神。</narrative>' });
    const [accepted, duplicate] = await Promise.allSettled([resolve('confirm'), resolve('confirm')]);
    assert.equal(accepted.status, 'fulfilled');
    assert.equal(duplicate.status, 'rejected');
    assert.equal(ctx.orchestrator.getPublicSession(sessionId).session.investigator.derived.san,
      session.investigator.derived.san - 1);
  });

  it('auto-downgrades OpenAiCompatibleClient from native_tools to structured_tags when proxy rejects tools', async () => {
    let attempts = 0;
    const fakeProxy = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        attempts += 1;
        const parsed = JSON.parse(body) as { tools?: unknown };
        if (parsed.tools) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'This proxy does not support tools parameter' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'proxy-fallback-model',
            choices: [{ message: { content: '<narrative>降级标签模式成功响应</narrative>' } }],
            usage: { prompt_tokens: 50, completion_tokens: 20 },
          })
        );
      });
    });

    await new Promise<void>((resolve) => fakeProxy.listen(0, '127.0.0.1', () => resolve()));
    const addr = fakeProxy.address() as AddressInfo;

    try {
      const client = new OpenAiCompatibleClient();
      const res = await client.complete(
        {
          baseUrl: `http://127.0.0.1:${addr.port}`,
          apiKey: 'sk-test',
          kpModel: 'proxy-fallback-model',
          toolMode: 'auto',
          temperature: 0.7,
          maxTokens: 512,
          timeoutMs: 10000,
        },
        {
          purpose: 'kp',
          tools: KP_NATIVE_TOOLS,
          messages: [{ role: 'user', content: 'test' }],
        }
      );

      assert.equal(attempts, 2);
      assert.equal(res.usedMode, 'structured_tags');
      assert.ok(res.content.includes('降级标签模式成功响应'));
    } finally {
      await new Promise<void>((resolve) => fakeProxy.close(() => resolve()));
    }
  });

  it('loads real workspace box-of-desire module pack cleanly with zero spoiler leak and strict danhai_kp.jpg block', async () => {
    const realModulesRoot = path.resolve(process.cwd(), '..', '..', 'modules');
    if (!fs.existsSync(path.join(realModulesRoot, 'box-of-desire', 'manifest.json'))) {
      return;
    }

    const realMock = new MockLlmClient();
    const realCtx = createServerApp({
      dbPath: ':memory:',
      modulesRoot: realModulesRoot,
      llmClient: realMock,
    });

    const realServer = await new Promise<Server>((resolve) => {
      const s = realCtx.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = realServer.address() as AddressInfo;
    const realUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const listRes = await fetch(`${realUrl}/api/modules`);
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as { modules: Array<{ id: string }> };
      assert.ok(listBody.modules.some((m) => m.id === 'box-of-desire'));

      // Public map works, kp_internal map strictly returns 403
      const plMap = await fetch(`${realUrl}/api/modules/box-of-desire/maps/danhai_pl.jpg`);
      assert.equal(plMap.status, 200);
      const kpMap = await fetch(`${realUrl}/api/modules/box-of-desire/maps/danhai_kp.jpg`);
      assert.equal(kpMap.status, 403);
      const kpTraversal = await fetch(
        `${realUrl}/api/modules/box-of-desire/maps/${encodeURIComponent('../kp_internal/danhai_kp.jpg')}`
      );
      assert.equal(kpTraversal.status, 403);

      // Create a valid investigator session on real module pack (without LLM key configured -> graceful fallback)
      const sessRes = await fetch(`${realUrl}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moduleId: 'box-of-desire',
          character: {
            name: '陆沉',
            gender: '男',
            age: 30,
            occupationId: 'private_investigator',
            attributes: { STR: 60, CON: 65, SIZ: 65, DEX: 65, APP: 55, INT: 75, POW: 70, EDU: 70 },
            luck: 65,
            creditRating: 20,
            occupationSkillPoints: { spot_hidden: 40, psychology: 40, fast_talk: 30 },
            interestSkillPoints: { firearms_handgun: 30, dodge: 20 },
            backstory: {},
          },
        }),
      });
      assert.equal(sessRes.status, 201);
      const sessBody = (await sessRes.json()) as { session: PublicSessionState };
      assert.equal(sessBody.session.moduleId, 'box-of-desire');
      assert.ok(sessBody.session.messages.length >= 1);
      assert.ok(sessBody.session.companions.length === 3);
      // Verify no kp_internal or private secrets leaked in public DTO
      const dump = JSON.stringify(sessBody.session);
      assert.ok(!dump.includes('danhai_kp'));
      assert.ok(!dump.includes('privateSecrets'));
      assert.ok(!dump.includes('kpThought'));

      // Invalid character draft (over-budget occupation points) must return 400 instead of 500
      const invalidRes = await fetch(`${realUrl}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moduleId: 'box-of-desire',
          character: {
            name: '超标卡',
            gender: '男',
            age: 30,
            occupationId: 'private_investigator',
            attributes: { STR: 50, CON: 50, SIZ: 50, DEX: 50, APP: 50, INT: 50, POW: 50, EDU: 50 },
            luck: 50,
            creditRating: 99,
            occupationSkillPoints: { spot_hidden: 99, psychology: 99, fast_talk: 99, law: 99 },
            interestSkillPoints: {},
            backstory: {},
          },
        }),
      });
      assert.equal(invalidRes.status, 400);
    } finally {
      await new Promise<void>((resolve) => realServer.close(() => resolve()));
      realCtx.close();
    }
  });

  it('rerolls a normal turn consecutively twice with zero state stacking (clock/HP/SAN stay idempotent)', async () => {
    // Capture clean state right before action
    const beforeRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`);
    const beforeBody = (await beforeRes.json()) as { session: PublicSessionState };
    const parentBranchId = beforeBody.session.currentBranchNodeId;
    const hpBefore = beforeBody.session.investigator.derived.hp;
    const sanBefore = beforeBody.session.investigator.derived.san;
    const timeBefore = beforeBody.session.clock.timeFormatted;

    let version = 0;
    mockLlm.nextResponseFactory = () => {
      version += 1;
      return {
        content: `<kp_thought>第${version}版演绎</kp_thought>
<state_patch>{"advanceMinutes": 15, "hpDelta": -2, "sanDelta": -1, "grantClueIds": ["clue_ticket"]}</state_patch>
<narrative>这是第 ${version} 版回复：冷风掠过木箱，你擦伤了手臂。</narrative>`,
      };
    };

    // Original action
    const actRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我伸手探进潮湿的木箱夹缝。' }),
    });
    assert.equal(actRes.status, 200);
    const actBody = (await actRes.json()) as { session: PublicSessionState };
    assert.equal(actBody.session.canReroll, true);
    assert.equal(actBody.session.investigator.derived.hp, hpBefore - 2);
    assert.equal(actBody.session.investigator.derived.san, sanBefore - 1);
    const timeAfterOnce = actBody.session.clock.timeFormatted;
    assert.notEqual(timeAfterOnce, timeBefore);
    assert.ok(actBody.session.messages.at(-1)?.content.includes('第 1 版回复'));

    // Reroll #1 (JSON)
    const rr1Res = await fetch(`${baseUrl}/api/sessions/${sessionId}/reroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(rr1Res.status, 200);
    const rr1Body = (await rr1Res.json()) as { session: PublicSessionState };
    assert.equal(rr1Body.session.investigator.derived.hp, hpBefore - 2);
    assert.equal(rr1Body.session.investigator.derived.san, sanBefore - 1);
    assert.equal(rr1Body.session.clock.timeFormatted, timeAfterOnce);
    assert.ok(rr1Body.session.messages.at(-1)?.content.includes('第 2 版回复'));
    const rr1Node = rr1Body.session.branches.find(
      (b) => b.id === rr1Body.session.currentBranchNodeId
    );
    assert.equal(rr1Node?.parentNodeId, parentBranchId);

    // Reroll #2 (SSE stream)
    const rr2Res = await fetch(`${baseUrl}/api/sessions/${sessionId}/reroll?stream=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ note: '换一种更克制的写法' }),
    });
    assert.equal(rr2Res.status, 200);
    const rr2Sse = await rr2Res.text();
    assert.ok(rr2Sse.includes('"type":"turn_started"'));
    assert.ok(rr2Sse.includes('第 3 版回复'));
    assert.ok(rr2Sse.includes('"type":"turn_finished"'));

    const afterRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`);
    const afterBody = (await afterRes.json()) as { session: PublicSessionState };
    assert.equal(afterBody.session.investigator.derived.hp, hpBefore - 2);
    assert.equal(afterBody.session.investigator.derived.san, sanBefore - 1);
    assert.equal(afterBody.session.clock.timeFormatted, timeAfterOnce);
    const rr2Node = afterBody.session.branches.find(
      (b) => b.id === afterBody.session.currentBranchNodeId
    );
    assert.equal(rr2Node?.parentNodeId, parentBranchId);
  });

  it('marks API failure fallback replies with isFallback:true and recovers cleanly on /reroll', async () => {
    const beforeRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`);
    const beforeBody = (await beforeRes.json()) as { session: PublicSessionState };
    const hpBefore = beforeBody.session.investigator.derived.hp;

    // Simulate API disconnect/502 error
    mockLlm.nextResponseFactory = () => {
      throw new Error('upstream 502 Bad Gateway');
    };

    const failRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我举起手电照向漆黑的海面。' }),
    });
    assert.equal(failRes.status, 200);
    const failBody = (await failRes.json()) as { session: PublicSessionState };
    const lastFailMsg = failBody.session.messages.at(-1);
    assert.equal(lastFailMsg?.isFallback, true);
    assert.equal(failBody.session.canReroll, true);
    assert.equal(failBody.session.investigator.derived.hp, hpBefore);
    assert.ok(lastFailMsg?.content.includes('502 Bad Gateway'));

    // Recover API and reroll cleanly
    mockLlm.nextResponseFactory = () => ({
      content: '<narrative>手电光束切开浓雾，映出一艘无牌木船的轮廓。</narrative>',
    });

    const recoverRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/reroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(recoverRes.status, 200);
    const recoverBody = (await recoverRes.json()) as { session: PublicSessionState };
    const recoveredMsg = recoverBody.session.messages.at(-1);
    assert.ok(!recoveredMsg?.isFallback);
    assert.ok(recoveredMsg?.content.includes('无牌木船的轮廓'));
  });

  it('supports legacy branch_nodes without turn_trigger_json and non-destructive SQLite migration', async () => {
    // 1. Verify lossless ALTER TABLE migration on an older DB missing turn_trigger_json
    const legacyDbPath = path.join(tmpDir, 'legacy.sqlite');
    const rawOldDb = new DatabaseSync(legacyDbPath);
    rawOldDb.exec(`
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE sessions (
        session_id TEXT PRIMARY KEY, module_id TEXT NOT NULL, module_title TEXT NOT NULL,
        investigator_name TEXT NOT NULL, occupation_name TEXT NOT NULL,
        current_branch_node_id TEXT NOT NULL, turn_index INTEGER NOT NULL DEFAULT 0,
        clock_label TEXT NOT NULL, location_label TEXT NOT NULL, investigator_json TEXT NOT NULL,
        total_prompt_tokens INTEGER NOT NULL DEFAULT 0, total_completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_cached_tokens INTEGER NOT NULL DEFAULT 0, last_prompt_tokens INTEGER NOT NULL DEFAULT 0,
        last_completion_tokens INTEGER NOT NULL DEFAULT 0, last_cached_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE branch_nodes (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, parent_node_id TEXT,
        label TEXT NOT NULL, kind TEXT NOT NULL, turn_index INTEGER NOT NULL,
        clock_label TEXT NOT NULL, location_name TEXT NOT NULL, game_state_json TEXT NOT NULL,
        messages_json TEXT NOT NULL, hidden_kp_logs_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
    `);
    rawOldDb.close();

    const migratedCtx = createServerApp({
      dbPath: legacyDbPath,
      modulesRoot: path.join(tmpDir, 'modules'),
      llmClient: mockLlm,
    });
    migratedCtx.close();

    const verifyDb = new DatabaseSync(legacyDbPath);
    const cols = verifyDb.prepare('PRAGMA table_info(branch_nodes)').all() as Array<{ name: string }>;
    verifyDb.close();
    assert.ok(cols.some((c) => c.name === 'turn_trigger_json'));

    // 2. Wipe turn_trigger_json on current branch node in main test DB to simulate legacy node
    const curRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`);
    const curBody = (await curRes.json()) as { session: PublicSessionState };
    const curNodeId = curBody.session.currentBranchNodeId;

    const mainDbHandle = new DatabaseSync(path.join(tmpDir, 'engine.sqlite'));
    mainDbHandle
      .prepare('UPDATE branch_nodes SET turn_trigger_json = NULL WHERE id = ?')
      .run(curNodeId);
    mainDbHandle.close();

    mockLlm.nextResponseFactory = () => ({
      content: '<narrative>旧存档兼容重 roll 成功：海雾中传来金属碰撞声。</narrative>',
    });

    const legacyRerollRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/reroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(legacyRerollRes.status, 200);
    const legacyRerollBody = (await legacyRerollRes.json()) as { session: PublicSessionState };
    assert.ok(legacyRerollBody.session.messages.at(-1)?.content.includes('旧存档兼容重 roll 成功'));

    // 3. Also test opening-node (no parentNodeId) reroll from a fresh session
    mockLlm.nextResponseFactory = () => {
      throw new Error('opening timeout');
    };
    const openCreateRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        moduleId: 'test-mystery',
        character: {
          name: '林雾',
          gender: '女',
          age: 26,
          occupationId: 'journalist',
          attributes: { STR: 50, CON: 55, SIZ: 55, DEX: 60, APP: 65, INT: 75, POW: 65, EDU: 75 },
          luck: 60,
          creditRating: 20,
          occupationSkillPoints: { library_use: 40, psychology: 40 },
          interestSkillPoints: { spot_hidden: 30 },
          backstory: {},
        },
      }),
    });
    assert.equal(openCreateRes.status, 201);
    const openBody = (await openCreateRes.json()) as { session: PublicSessionState };
    assert.equal(openBody.session.messages[0]?.isFallback, true);
    assert.equal(openBody.session.canReroll, true);

    mockLlm.nextResponseFactory = () => ({
      content: '<narrative>重 roll 后的崭新开场：海风卷着细雨吹过你的风衣领口。</narrative>',
    });
    const openRerollRes = await fetch(
      `${baseUrl}/api/sessions/${openBody.session.sessionId}/reroll`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }
    );
    assert.equal(openRerollRes.status, 200);
    const openRerollBody = (await openRerollRes.json()) as { session: PublicSessionState };
    assert.ok(!openRerollBody.session.messages[0]?.isFallback);
    assert.ok(openRerollBody.session.messages[0]?.content.includes('重 roll 后的崭新开场'));
  });

  it('auto-continues Pass 2 when native tool call returns empty content (Bug 1 regression) and marks persistent empty as fallback', async () => {
    let step = 0;
    mockLlm.nextResponseFactory = (req) => {
      step += 1;
      if (step === 1) {
        // Reproduce exact DeepSeek/OpenAI native tool-call-only response with empty content
        return {
          content: '',
          usedMode: 'native_tools',
          toolCalls: [
            {
              id: 'tc_patch_1',
              name: 'apply_state_patch',
              argumentsJson: JSON.stringify({
                advanceMinutes: 8,
                grantCustomItems: [
                  { name: '雾港旅游手册', description: '附带市区简图', category: 'document' },
                ],
              }),
            },
          ],
        };
      }
      assert.doesNotMatch(req.messages[0]!.content, /随身物品: .*雾港旅游手册/);
      assert.match(req.messages.at(-1)!.content, /尚未入账/);
      assert.match(req.messages.at(-1)!.content, /获得物品：雾港旅游手册/);
      // Pass 2 must have tools disabled
      assert.equal(req.tools, undefined);
      return {
        content: '<narrative>你顺手将雾港旅游手册塞进大衣内袋，走到旧书柜前翻检起来。</narrative>',
      };
    };

    const res = await fetch(`${baseUrl}/api/sessions/${sessionId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我收起旅游手册，去旧书柜前看看。' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { session: PublicSessionState };
    const latestMsg = body.session.messages.at(-1);
    assert.ok(!latestMsg?.isFallback);
    assert.ok(latestMsg?.content.includes('走到旧书柜前翻检起来'));
    assert.ok(body.session.investigator.inventory.some((i) => i.name === '雾港旅游手册'));

    // Extreme case: both Pass 1 and Pass 2 return empty text -> must mark isFallback + fallbackReason
    mockLlm.nextResponseFactory = () => ({ content: '<kp_thought>仅思考不说话</kp_thought>' });
    const emptyRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我敲了敲书柜背板。' }),
    });
    assert.equal(emptyRes.status, 200);
    const emptyBody = (await emptyRes.json()) as { session: PublicSessionState };
    const emptyMsg = emptyBody.session.messages.at(-1);
    assert.equal(emptyMsg?.isFallback, true);
    assert.ok(emptyMsg?.fallbackReason?.includes('parse_empty'));
  });

  it('discards changes without prose and accepts native narration before applying items', async () => {
    const item = { name: '蓝色纸条', category: 'document' };
    const tool = (playerNarrative?: string) => ({
      id: 'patch', name: 'apply_state_patch',
      argumentsJson: JSON.stringify({ playerNarrative, grantCustomItems: [item] }),
    });
    mockLlm.nextResponseFactory = req => ({ content: '', toolCalls: req.tools ? [tool()] : [] });
    const failed = await ctx.orchestrator.handlePlayerAction({ sessionId, input: '拿起纸条' });
    assert.equal(failed.session.messages.at(-1)?.isFallback, true);
    assert.ok(!failed.session.investigator.inventory.some(i => i.name === item.name));
    mockLlm.nextResponseFactory = () => ({ content: '', toolCalls: [tool('你收起蓝色纸条。')] });
    const recovered = await ctx.orchestrator.rerollLastTurn({ sessionId, req: {} });
    assert.equal(recovered.session.messages.at(-1)?.content, '你收起蓝色纸条。');
    assert.equal(recovered.session.investigator.inventory.filter(i => i.name === item.name).length, 1);
  });

  it('supports manual state-sync with fuzzy Chinese name mapping, deduplication, and zero-spoiler diagnostics', async () => {
    const beforeRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`);
    const beforeBody = (await beforeRes.json()) as { session: PublicSessionState };
    const branchCountBefore = beforeBody.session.branches.length;

    // Housekeeper returns Chinese names instead of canonical IDs + an extra mundane item
    mockLlm.nextResponseFactory = (req) => {
      assert.equal(req.purpose, 'summarizer');
      return {
        content: JSON.stringify({
          advanceMinutes: 20,
          moveToLocationId: '港口旧仓库',
          grantClueIds: ['染血船票'],
          grantItemIds: ['黄铜怀表'],
          grantCustomItems: [{ name: '雾港旅游手册', description: '重复项应去重', category: 'document' }],
          dynamicNote: '补录已抵达仓库并拿走怀表',
        }),
      };
    };

    const syncRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/state-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(syncRes.status, 200);
    const syncBody = (await syncRes.json()) as {
      session: PublicSessionState;
      syncSummary: string;
      appliedChanges: string[];
      diagnosticsEntry: { kind: string; status: string };
    };

    assert.equal(syncBody.diagnosticsEntry.kind, 'state_sync');
    assert.equal(syncBody.diagnosticsEntry.status, 'ok');
    assert.equal(syncBody.session.currentLocationDisplayName, '港口旧仓库');
    assert.ok(syncBody.session.clues.some((c) => c.id === 'clue_ticket'));
    assert.ok(syncBody.session.investigator.inventory.some((i) => i.name === '黄铜怀表'));
    // Deduplication check: 雾港旅游手册 should appear only once
    assert.equal(
      syncBody.session.investigator.inventory.filter((i) => i.name === '雾港旅游手册').length,
      1
    );
    // In-place update must NOT add extra branch node noise
    assert.equal(syncBody.session.branches.length, branchCountBefore);

    // Diagnostics endpoint must be strictly spoiler-free
    const diagRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/diagnostics`);
    assert.equal(diagRes.status, 200);
    const diagBody = (await diagRes.json()) as { logs: Array<{ kind: string; errorCategory?: string }> };
    assert.ok(diagBody.logs.some((l) => l.kind === 'state_sync'));
    assert.ok(diagBody.logs.some((l) => l.errorCategory === 'parse_empty'));
    const diagDump = JSON.stringify(diagBody.logs);
    assert.ok(!diagDump.includes('终极黑幕代号XYZ'));
    assert.ok(!diagDump.includes('仅思考不说话'));
    assert.ok(!diagDump.includes('系统开局指令'));
  });

  it('retries a truncated sync once and ignores partial changes', async () => {
    const limits: number[] = [];
    mockLlm.nextResponseFactory = (req) => {
      limits.push(req.maxTokens!);
      return limits.length === 1
        ? { content: '{"hpDelta":-4}', truncated: true }
        : { content: '<think>{}</think>\n{}' };
    };
    const hp = ctx.orchestrator.getPublicSession(sessionId).session.investigator.derived.hp;
    const res = await ctx.orchestrator.triggerStateSync(sessionId);
    assert.equal(res.diagnosticsEntry.status, 'ok');
    assert.equal(res.session.investigator.derived.hp, hp);
    assert.equal(limits.length, 2);
    assert.ok(limits[1]! > limits[0]! && limits[0]! > 900);
    assert.equal(res.diagnosticsEntry.completionTokens, 240);
  });

  it('automatically runs silent background state-sync every stateSyncIntervalTurns', async () => {
    const putRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stateSyncIntervalTurns: 2 }),
    });
    assert.equal(putRes.status, 200);
    const putView = (await putRes.json()) as { stateSyncIntervalTurns: number };
    assert.equal(putView.stateSyncIntervalTurns, 2);

    let bgSyncCalled = false;
    mockLlm.nextResponseFactory = (req) => {
      if (req.purpose === 'summarizer') {
        bgSyncCalled = true;
        return {
          content: JSON.stringify({
            advanceMinutes: 5,
            grantCustomItems: [{ name: '铁门钥匙扣', description: '自动同步补录', category: 'key' }],
          }),
        };
      }
      return { content: '<narrative>你沿着仓库走廊继续向里走去。</narrative>' };
    };

    // 2 turns should reach intervalTurns=2 and trigger silent background state sync
    await fetch(`${baseUrl}/api/sessions/${sessionId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我顺着走廊向前走了几步。' }),
    });
    await fetch(`${baseUrl}/api/sessions/${sessionId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我捡起桌上的钥匙扣放进口袋。' }),
    });

    await ctx.orchestrator.waitForBackgroundSync(sessionId);
    assert.equal(bgSyncCalled, true);

    const checkRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`);
    const checkBody = (await checkRes.json()) as { session: PublicSessionState };
    assert.ok(checkBody.session.investigator.inventory.some((i) => i.name === '铁门钥匙扣'));
    assert.equal(checkBody.session.stateSyncStatus?.turnsSinceLastSync, 0);
    assert.ok(checkBody.session.stateSyncStatus?.lastSyncSummary?.includes('铁门钥匙扣'));
  });
});
