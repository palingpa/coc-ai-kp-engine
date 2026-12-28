import type {
  CheckResult,
  GameState,
  LoadedModulePack,
  NarrativeMessage,
} from '@coc-kp/shared';
import type { ChatMessage } from '../llm/types.js';
import {
  formatClockTime,
  getCurrentAct,
  getCurrentMaxKpSpoilerTier,
  isSpoilerTierAllowed,
  resolveActiveEvents,
  resolveActiveRedactTerms,
  resolveActiveRuleHooks,
  resolveCurrentLocationDetail,
  resolveEffectiveBackgroundSlices,
  resolveLocationDisplayName,
  isLocationUnlocked,
} from '../services/engine-bridge.js';

// ============================================================================
// Act-Cropped, State-Driven Context Assembler for KP LLM (via engine-core)
// ============================================================================

export interface BuildKpMessagesInput {
  pack: LoadedModulePack;
  state: GameState;
  messages: NarrativeMessage[];
  userInput: string;
  recentCheckResults?: CheckResult[];
  extraDirectives?: string[];
  useStructuredTagsInstruction: boolean;
}

export function buildKpChatMessages(input: BuildKpMessagesInput): ChatMessage[] {
  const {
    pack,
    state,
    messages,
    userInput,
    recentCheckResults = [],
    extraDirectives = [],
    useStructuredTagsInstruction,
  } = input;

  const actDef = getCurrentAct(pack, state);
  const maxTier = getCurrentMaxKpSpoilerTier(pack, state);

  // 1. Physical act-cropped background slices via engine-core (NEVER injects L3 during Act 0/1)
  const allowedBg = resolveEffectiveBackgroundSlices(pack, state);

  // 2. Current location + pure-text spatial topology + present NPCs via engine-core
  const locDetail = resolveCurrentLocationDetail(pack, state);
  const locationBlock = locDetail
    ? [
        `地点: ${locDetail.trueName} (ID: ${locDetail.locationId}, 玩家侧显示名: ${locDetail.displayName})`,
        `有效环境描述: ${locDetail.description}`,
        locDetail.accessRules ? `准入/安保规则: ${locDetail.accessRules}` : '',
        locDetail.kpNotes.length > 0 ? `KP 后台注记: ${locDetail.kpNotes.join('；')}` : '',
        `可用线索 ID: [${locDetail.clues.filter((c) => !c.acquired).map((c) => `${c.clue.id}(${c.clue.title})`).join(', ')}]`,
        locDetail.spatialTopologyText ? `室内纯文本空间拓扑:\n${locDetail.spatialTopologyText}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : `当前地点 ID: ${state.currentLocationId}`;

  // 3. Present NPCs (already spoiler-cropped by engine-core)
  const npcBlocks = (locDetail?.presentNpcs ?? []).map((entry) => {
    const npc = entry.npc;
    return [
      `- ${npc.name} (ID: ${npc.id}, 阵营: ${npc.faction}, 角色: ${npc.role}, 存活=${entry.alive})`,
      `  外貌: ${npc.publicAppearance}`,
      npc.signatureQuote ? `  标志语态: ${npc.signatureQuote}` : '',
      npc.personalityAndVoice ? `  性格口癖: ${npc.personalityAndVoice}` : '',
      npc.attitudeToPlayer ? `  对调查员态度: ${npc.attitudeToPlayer}` : '',
      entry.activity ? `  当前活动: ${entry.activity}` : '',
      npc.interactionRuleNotes.length > 0
        ? `  特殊交互规则: ${npc.interactionRuleNotes.join('; ')}`
        : '',
      entry.kpHiddenAgenda ? `  隐藏动机(KP私有): ${entry.kpHiddenAgenda}` : '',
      entry.kpEligibleSecrets.length > 0
        ? `  当前可涉及的后台秘密: ${entry.kpEligibleSecrets.map((s) => s.content).join(' | ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  });

  // 4. Triggered / active scene events (cropped by maxTier)
  const activeEvents = resolveActiveEvents(pack, state).filter((ev) =>
    isSpoilerTierAllowed(ev.spoilerTier, maxTier)
  );
  const eventBlocks = activeEvents.map(
    (ev) =>
      `- [${ev.kind.toUpperCase()}] ${ev.title} (ID: ${ev.id}): ${ev.kpDirective}${
        ev.readAloudText ? `\n  参考朗读稿: ${ev.readAloudText}` : ''
      }`
  );

  // 5. Active rule hooks & custom trackers
  const trackerLines = pack.rules.customTrackers
    .filter((t) => isSpoilerTierAllowed(t.spoilerTier, maxTier))
    .map(
      (t) =>
        `- ${t.label} (${t.id}): ${JSON.stringify(state.customTrackers[t.id] ?? t.initialValue)} — ${t.description}`
    );

  const activeHookDirectives = resolveActiveRuleHooks(pack, state, 'on_turn_start')
    .filter((h) => isSpoilerTierAllowed(h.spoilerTier, maxTier) && h.kpDirective)
    .map((h) => `- [${h.name}] ${h.kpDirective}`);

  // 6. Active redact terms warning for KP
  const lockedTerms = resolveActiveRedactTerms(pack, state);

  // 7. Investigator sheet & clues summary
  const inv = state.investigator;
  const topSkills = Object.entries(inv.skills)
    .filter(([, v]) => v >= 35)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16)
    .map(([k, v]) => `${k}:${v}`)
    .join(', ');

  const acquiredClueNames = state.acquiredClueIds
    .map((id) => pack.clues.find((c) => c.id === id)?.title ?? id)
    .join('、');

  const inventoryNames = inv.inventory.map((i) => `${i.name}(${i.id})`).join('、');

  // Compact spoiler-bounded catalog of unlocked locations & discoverable clues/items so KP uses accurate IDs
  const unlockedLocCatalog = pack.locations
    .filter((l) => isLocationUnlocked(l, state) || isSpoilerTierAllowed(l.spoilerTier, maxTier))
    .slice(0, 24)
    .map((l) => `${l.id}:${resolveLocationDisplayName(l, state)}`)
    .join(', ');

  const ownedItemIds = new Set(
    inv.inventory.flatMap((i) => [i.id, i.templateId].filter(Boolean) as string[])
  );
  const discoverableItemCatalog = pack.items
    .filter((it) => !ownedItemIds.has(it.id) && isSpoilerTierAllowed(it.spoilerTier, maxTier))
    .slice(0, 20)
    .map((it) => `${it.id}:${it.name}`)
    .join(', ');

  const outputFormatInstruction = useStructuredTagsInstruction
    ? `
【强制输出格式（严格遵守 XML 分段标签，严禁在 <narrative> 中泄露思考或后台数据）】
<kp_thought>
你的幕后推演：核对时间、地点拓扑、NPC 隐藏动机、是否需要暗骰或明骰、以及需要修改的状态补丁。玩家完全看不到这里。
</kp_thought>
<state_patch>
{"advanceMinutes": 10, "moveToLocationId": "", "setFlags": {}, "grantClueIds": [], "grantItemIds": [], "grantCustomItems": [], "unlockLocationIds": []}
</state_patch>
<kp_actions>
{"requestPublicCheck": null, "requestSecretChecks": []}
</kp_actions>
<narrative>
写给调查员的沉浸式中文跑团叙事（严格遵守调查员第一/第二人称有限感官视角，严禁替玩家掷骰或代做决定）。
</narrative>
<suggested_actions>
["建议行动1", "建议行动2", "建议行动3"]
</suggested_actions>
注意：
- 每回合若时间流逝、地点移动、调查员拿取物品（普通物品可放 grantCustomItems: [{"name":"名称","description":"简述","category":"document|tool|misc"}]）或确认线索，请务必写入 <state_patch>。
- 如果需要玩家进行明骰检定，在 <kp_actions> 填入 requestPublicCheck（含 actorId, actorName, kind, skillId, skillName, targetValue, difficulty, reason），并在 <narrative> 中铺垫到检定前夕暂停，等待引擎结算。
- 严禁编造任何 1D100 骰子点数！骰子结果只由系统引擎提供。`
    : `
【工具与分段协议】
- 只要本回合发生了时间流逝（哪怕几分钟）、地点切换、拿到随身物品（目录外普通物品可填 grantCustomItems）、或确认了新线索，请调用 apply_state_patch 及时更新状态。
- 你可以调用 apply_state_patch / request_public_check / perform_secret_check 工具，并尽量同时输出 <narrative>...</narrative> 玩家可见叙事与 <suggested_actions>["..."]</suggested_actions>（若本轮仅调用工具未输出正文，引擎会自动续传结果请你补写叙事）。
- 严禁自己编造 1D100 骰子点数！明骰请调用 request_public_check 暂停等待玩家掷骰；暗骰请调用 perform_secret_check。`;

  const systemPrompt = [
    `你是运行在 CoC 7th 确定性引擎上的专业守秘人（KP），正在为单人玩家主持《${pack.manifest.title}》（时代：${pack.manifest.era}）。`,
    `【核心铁律】
1. 严格守住调查员的有限感官视角（POV），绝不在叙事中剧透尚未解锁的真相、未来幕次内容、其他角色私密或暗骰具体数值。
2. 绝不自行掷骰或心算扣血/扣 SAN，所有随机判定必须通过工具或 <kp_actions> 交给规则引擎。
3. 群战简化模式当前为：${state.cinemaCombatEnabled ? '开启（杂兵群叙事化处理，仅主角与关键头目走完整检定）' : '关闭（标准 CoC 7th 逐轮战斗）'}。
4. 模组文风指南：${pack.rules.kpStyleGuidelines.join('；') || '冷静克制的克苏鲁悬疑调查质感，注重时代细节与感官氛围。'}`,
    lockedTerms.length > 0
      ? `【当前绝对禁词（未解锁，严禁在 <narrative> 中出现或暗示）】：${lockedTerms.join('、')}`
      : '',
    actDef
      ? `【当前幕次】${actDef.title} (${actDef.id}) | 时间: ${state.clock.dateLabel} ${formatClockTime(state.clock.minuteOfDay)} (${state.clock.timeSlot}) | 世界层: ${state.clock.worldLayer} | 循环计数: ${state.clock.loopCount}\n幕次纲要: ${actDef.kpActOverview}`
      : '',
    allowedBg.length > 0
      ? `【当前幕允许参考的背景设定】\n${allowedBg.map((b) => `### ${b.title}\n${b.content}`).join('\n')}`
      : '',
    `【当前场景与空间拓扑】\n${locationBlock}`,
    unlockedLocCatalog ? `【可用地点 ID 速查】${unlockedLocCatalog}` : '',
    discoverableItemCatalog ? `【本幕可获模组物品 ID 速查】${discoverableItemCatalog}` : '',
    npcBlocks.length > 0 ? `【当前在场 NPC】\n${npcBlocks.join('\n')}` : '【当前在场 NPC】暂无具名 NPC 在场。',
    eventBlocks.length > 0 ? `【当前激活的剧情事件指令（优先落实）】\n${eventBlocks.join('\n')}` : '',
    trackerLines.length > 0 ? `【模组追踪器】\n${trackerLines.join('\n')}` : '',
    activeHookDirectives.length > 0 ? `【生效规则钩子】\n${activeHookDirectives.join('\n')}` : '',
    extraDirectives.length > 0 ? `【引擎即时规则指令】\n${extraDirectives.join('\n')}` : '',
    `【调查员当前档案】
姓名: ${inv.name} | 职业: ${inv.occupationName} | 年龄: ${inv.age}
HP: ${inv.derived.hp}/${inv.derived.hpMax} | MP: ${inv.derived.mp}/${inv.derived.mpMax} | SAN: ${inv.derived.san}/${inv.derived.sanMax} | 幸运: ${inv.derived.luck}
状态: 重伤=${inv.condition.majorWound}, 疯狂=${inv.condition.insanityState}
核心技能: ${topSkills}
随身物品: ${inventoryNames || '无'}
已获线索: ${acquiredClueNames || '暂无'}`,
    state.episodicMemories.length > 0
      ? `【长期里程碑记忆摘要】\n${state.episodicMemories
          .slice(-6)
          .map((m) => `- [${m.clockRangeLabel}] ${m.summary}`)
          .join('\n')}`
      : '',
    outputFormatInstruction,
  ]
    .filter(Boolean)
    .join('\n\n');

  const chatMessages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];

  // Sliding window: last 12 narrative turns
  const windowMessages = messages.slice(-12);
  for (const msg of windowMessages) {
    if (msg.role === 'player') {
      chatMessages.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'kp') {
      chatMessages.push({ role: 'assistant', content: msg.content });
    } else {
      chatMessages.push({
        role: 'user',
        content: `[${msg.speakerName}]: ${msg.content}`,
      });
    }
  }

  let finalUserPrompt = userInput;
  if (recentCheckResults.length > 0) {
    const checkSummary = recentCheckResults
      .map((r) => {
        const tag =
          r.request.visibility === 'secret'
            ? '【暗骰结果-仅KP可见，严禁向玩家报数字】'
            : '【明骰结算结果】';
        return `${tag} ${r.request.actorName} ${r.request.skillName}(目标${r.effectiveThreshold}/${r.request.difficulty}) 掷出 ${r.rolledValue} → ${r.outcomeLevel} (${r.success ? '成功' : '失败'}${r.luckSpent ? `，消耗幸运${r.luckSpent}` : ''}${r.sanLost !== undefined ? `，SAN损失${r.sanLost}` : ''})`;
      })
      .join('\n');
    finalUserPrompt = `${userInput}\n\n${checkSummary}\n请严格依据上述不可篡改的引擎检定结果继续演绎。`;
  }

  chatMessages.push({ role: 'user', content: finalUserPrompt });
  return chatMessages;
}

export function buildMemorySummaryPrompt(
  recentMessages: NarrativeMessage[],
  state: GameState
): ChatMessage[] {
  const transcript = recentMessages
    .map((m) => `[${m.clockLabel ?? ''}] ${m.speakerName}: ${m.content}`)
    .join('\n');

  return [
    {
      role: 'system',
      content:
        '你是跑团记录员。请将以下调查员经历压缩为 200~350 字的客观事实纪要，严格保留时间、地点、关键 NPC 证词出处（区分“亲眼所见”与“他人转述”）和已确认线索，不要编造未发生的情节。仅输出纯文本摘要。',
    },
    {
      role: 'user',
      content: `当前日期 ${state.clock.dateLabel}，幕次 ${state.clock.actId}。\n\n近期记录：\n${transcript}`,
    },
  ];
}
