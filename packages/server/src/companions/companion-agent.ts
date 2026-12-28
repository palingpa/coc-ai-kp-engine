import type {
  CompanionProfile,
  GameState,
  LoadedModulePack,
  LlmConfig,
} from '@coc-kp/shared';
import type { LlmClient } from '../llm/types.js';
import { evaluateStateCondition, formatClockTime } from '../services/engine-bridge.js';

// ============================================================================
// Isolated-POV Companion Sub-Agent
//
// SECURITY INVARIANT:
// This prompt builder NEVER receives:
// - KP backgroundSlices (L2/L3 truth)
// - Other companions' privateKnowledge / privateSecrets
// - Player's unshared secrets or hidden KP thoughts
// ============================================================================

export interface CompanionChatResult {
  replyText: string;
  trustDelta: number;
  usage: {
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
  };
}

export async function runIsolatedCompanionChat(params: {
  llmClient: LlmClient;
  llmConfig: LlmConfig;
  pack: LoadedModulePack;
  state: GameState;
  companion: CompanionProfile;
  playerMessage: string;
  hookId?: string;
}): Promise<CompanionChatResult> {
  const { llmClient, llmConfig, state, companion, playerMessage, hookId } = params;
  const rt = state.companions[companion.id] ?? {
    companionId: companion.id,
    trust: companion.initialTrust,
    alive: true,
    triggeredBeatIds: [],
    triggeredHookIds: [],
    revealedSecretIds: [],
    privateLog: [],
    pendingMessages: [],
  };

  const hintableSecrets = companion.privateSecrets
    .filter(
      (s) =>
        rt.trust >= s.minTrustToHint &&
        (!s.revealCondition || evaluateStateCondition(s.revealCondition, state))
    )
    .map((s) =>
      rt.trust >= s.minTrustToReveal
        ? `[可坦诚交代] ${s.summary}`
        : `[仍存戒心，仅可隐晦试探/透露边角] ${s.summary}`
    );

  const concealedSecrets = companion.privateSecrets
    .filter((s) => rt.trust < s.minTrustToHint)
    .map((s) => `[当前信任不足，必须隐瞒不要说漏] ${s.summary}`);

  const activeHook = hookId
    ? companion.cooperativeHooks.find((h) => h.id === hookId)
    : undefined;

  const recentChannelHistory = rt.pendingMessages
    .slice(-6)
    .map((m) => `[${m.sentAtLabel} ${m.channel}] ${m.content}`)
    .join('\n');

  const systemPrompt = [
    `你正在扮演 CoC 跑团中的独立同行调查员「${companion.name}」（身份：${companion.roleLabel}）。`,
    `【核心信息隔离铁律】你只是故事中的一名有限视角角色，你**不是**KP，不拥有上帝视角。你只知道下文明确写给你的经历与认知；凡是下方“你完全不知道的事”或未提供的背景，你必须一无所知，绝不可猜测或剧透！`,
    `【你的人设与说话风格】\n外在形象：${companion.publicPersona}\n语态口癖：${companion.speechStyle || '自然口语，克制务实。'}`,
    `【你自己的私有经历（仅你知道）】\n${
      [...companion.privateKnowledge, ...rt.privateLog].map((k) => `- ${k}`).join('\n') || '- 暂无额外记录'
    }`,
    hintableSecrets.length > 0
      ? `【根据当前信任度(${rt.trust}/100)可讨论的秘密】\n${hintableSecrets.join('\n')}`
      : '',
    concealedSecrets.length > 0
      ? `【必须藏住的秘密（绝不主动交代）】\n${concealedSecrets.join('\n')}`
      : '',
    companion.forbiddenKnowledge.length > 0
      ? `【你完全不知道的事（严禁提及或暗示）】\n${companion.forbiddenKnowledge.map((f) => `- ${f}`).join('\n')}`
      : '',
    activeHook ? `【你发起本次联络的意图】${activeHook.kpSceneGuidance}` : '',
    `【当前公开环境】时间：${state.clock.dateLabel} ${formatClockTime(state.clock.minuteOfDay)}；对方姓名：${state.investigator.name}（通过 ${companion.contactChannel} 联络你）。`,
    recentChannelHistory ? `【近期往来留言】\n${recentChannelHistory}` : '',
    `请直接以「${companion.name}」第一人称口吻回复对方（80~220 字左右，贴合时代与联络渠道质感，不要写旁白或上帝视角解说）。`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await llmClient.complete(llmConfig, {
    purpose: 'companion',
    temperature: Math.min(0.85, llmConfig.temperature),
    maxTokens: 600,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `${state.investigator.name} 发来消息：${playerMessage}` },
    ],
  });

  // Gentle trust gain on constructive contact
  const trustDelta = activeHook ? activeHook.rewardTrustDelta : 4;

  return {
    replyText: res.content.trim() || `（${companion.name} 简短回了句“收到，晚点再聊”。）`,
    trustDelta,
    usage: res.usage,
  };
}

/**
 * Deterministic background progression for companions as the world clock advances.
 * Executes offlineBeats and delivers cooperativeHooks (e.g. pager messages) to the player.
 */
export function advanceCompanionsOffline(
  state: GameState,
  pack: LoadedModulePack
): {
  nextState: GameState;
  deliveredMessages: Array<{
    companionId: string;
    companionName: string;
    channel: string;
    content: string;
  }>;
} {
  const next: GameState = structuredClone(state);
  const deliveredMessages: Array<{
    companionId: string;
    companionName: string;
    channel: string;
    content: string;
  }> = [];
  const clockStr = `${next.clock.dateLabel} ${formatClockTime(next.clock.minuteOfDay)}`;

  for (const comp of pack.companions) {
    if (!next.companions[comp.id]) {
      next.companions[comp.id] = {
        companionId: comp.id,
        trust: comp.initialTrust,
        alive: true,
        triggeredBeatIds: [],
        triggeredHookIds: [],
        revealedSecretIds: [],
        privateLog: [],
        pendingMessages: [],
      };
    }
    const rt = next.companions[comp.id]!;
    if (!rt.alive) continue;

    // 1. Offline beats
    for (const beat of comp.offlineBeats) {
      if (rt.triggeredBeatIds.includes(beat.id)) continue;
      if (evaluateStateCondition(beat.when, next)) {
        rt.triggeredBeatIds.push(beat.id);
        rt.privateLog.push(`[${clockStr}] ${beat.privateProgressSummary}`);
      }
    }

    // 2. Cooperative hooks (pager / phone invites)
    for (const hook of comp.cooperativeHooks) {
      if (rt.triggeredHookIds.includes(hook.id)) continue;
      if (evaluateStateCondition(hook.when, next)) {
        rt.triggeredHookIds.push(hook.id);
        rt.pendingMessages.push({
          id: `cmsg_${hook.id}`,
          channel: hook.channel,
          content: hook.incomingMessage,
          sentAtLabel: clockStr,
          read: false,
          hookId: hook.id,
        });
        deliveredMessages.push({
          companionId: comp.id,
          companionName: comp.name,
          channel: hook.channel,
          content: hook.incomingMessage,
        });
      }
    }
  }

  return { nextState: next, deliveredMessages };
}
