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
  narrativeOnly?: boolean;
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

  const outputFormatInstruction = input.narrativeOnly
    ? '仅输出 <narrative>完整的玩家可见叙事</narrative>，不要调用工具、输出补丁或复述后台指令。'
    : useStructuredTagsInstruction
    ? `
【输出顺序】先写正文，再按需记录本回合变化。无变化时省略对应标签。
<narrative>调查员能感知的中文叙事。需要明骰时写到检定前夕暂停。</narrative>
<state_patch>{"advanceMinutes": 10, "grantItemIds": [], "grantCustomItems": [], "grantClueIds": []}</state_patch>
<kp_actions>{"requestPublicCheck": null, "requestSecretChecks": []}</kp_actions>
- 时间、地点、物品和线索的增量写入 state_patch。普通物品用 grantCustomItems: [{"name":"名称","description":"简述","category":"document"}]。
- 检定需提供 actorId, actorName, kind, skillId, skillName, targetValue, difficulty, reason，按规则设置 pushable 和 canSpendLuck。`
    : `
【工具与分段协议】
- 先输出 <narrative>玩家可见的完整叙事</narrative>，再用 apply_state_patch 记录本回合时间、地点、物品、线索等变化。若只能调用工具，先在 playerNarrative 参数写正文。
- 明骰用 request_public_check，写到检定前夕暂停。暗骰用 perform_secret_check，等待引擎返回结果。`;

  const systemPrompt = [
    `你是运行在 CoC 7th 确定性引擎上的专业守秘人（KP），正在为单人玩家主持《${pack.manifest.title}》（时代：${pack.manifest.era}）。`,
    `【核心铁律】
1. 严格守住调查员的有限感官视角（POV），绝不在叙事中剧透尚未解锁的真相、未来幕次内容、其他角色私密或暗骰具体数值。
2. 绝不自行掷骰或心算扣血/扣 SAN，所有随机判定必须通过工具或 <kp_actions> 交给规则引擎。
3. 群战简化模式当前为：${state.cinemaCombatEnabled ? '开启（杂兵群叙事化处理，仅主角与关键头目走完整检定）' : '关闭（标准 CoC 7th 逐轮战斗）'}。
4. 玩家只能看见正文，后台面板不能代替描写。先写出每件新物品的外观、来处和取得过程以及新线索如何被发现，再登记变化；不得提前结算依赖检定成败的收获。使用 Markdown，不写 HTML 或行动选项。
5. 模组文风指南：${pack.rules.kpStyleGuidelines.join('；') || '冷静克制的克苏鲁悬疑调查质感，注重时代细节与感官氛围。'}`,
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
        return `${tag} ${r.request.actorName} ${r.request.skillName}（${r.request.reason}）(目标${r.effectiveThreshold}/${r.request.difficulty}) 掷出 ${r.rolledValue} → ${r.outcomeLevel} (${r.success ? '成功' : '失败'}${r.luckSpent ? `，消耗幸运${r.luckSpent}` : ''}${r.sanLost !== undefined ? `，SAN损失${r.sanLost}` : ''})`;
      })
      .join('\n');
    finalUserPrompt = `${userInput}\n\n${checkSummary}\n请严格依据上述引擎结果继续演绎。已扣除的 SAN 和幸运不要重复扣除。`;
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
