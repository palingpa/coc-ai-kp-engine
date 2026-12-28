import { useState } from 'react';
import { AlertTriangle, Coins, Dices, Flame, Loader2, ShieldAlert, Sparkles } from 'lucide-react';
import type { CheckRequest, CheckResult } from '@coc-kp/shared';
import {
  getDifficultyLabel,
  getEffectiveThreshold,
  getOutcomeDisplay,
} from '../utils/coc7';

interface ActivePublicCheckCardProps {
  check: CheckRequest;
  currentLuck: number;
  lastFailedResult: CheckResult | null;
  resolving: boolean;
  onRoll: () => void;
  onSpendLuck: (amount: number) => void;
  onPush: (justification: string) => void;
}

export function ActivePublicCheckCard({
  check,
  currentLuck,
  lastFailedResult,
  resolving,
  onRoll,
  onSpendLuck,
  onPush,
}: ActivePublicCheckCardProps) {
  const [showPushInput, setShowPushInput] = useState(false);
  const [pushJustification, setPushJustification] = useState('');

  const threshold = getEffectiveThreshold(check.targetValue, check.difficulty);
  const matchedFailure =
    lastFailedResult &&
    lastFailedResult.checkId === check.checkId &&
    !lastFailedResult.success
      ? lastFailedResult
      : null;

  const luckCostNeeded = matchedFailure
    ? Math.max(1, matchedFailure.rolledValue - matchedFailure.effectiveThreshold)
    : null;

  const canUseLuck =
    Boolean(matchedFailure) &&
    check.canSpendLuck &&
    check.kind !== 'san' &&
    check.kind !== 'luck' &&
    matchedFailure?.outcomeLevel !== 'fumble' &&
    luckCostNeeded !== null &&
    currentLuck >= luckCostNeeded;

  const canPush =
    Boolean(matchedFailure) &&
    check.pushable &&
    !check.isPushed &&
    check.kind !== 'san' &&
    check.kind !== 'luck' &&
    matchedFailure?.outcomeLevel !== 'fumble';

  return (
    <div className="rounded-lg border border-[#c9a66b]/70 bg-gradient-to-b from-[#1a160f]/95 to-[#101418]/98 p-4 shadow-[0_0_28px_rgba(201,166,107,0.16)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded border border-[#c9a66b]/60 bg-[#c9a66b]/18 px-2 py-0.5 font-mono-dossier text-[10px] font-semibold uppercase tracking-wider text-[#f4dc9f]">
              <Dices className="h-3 w-3" />
              {check.kind === 'san'
                ? '理智检定 SAN'
                : check.kind === 'opposed'
                  ? '对抗检定'
                  : check.isPushed
                    ? '孤注一掷检定'
                    : '明骰检定'}
            </span>
            <span className="font-narrative text-base font-bold text-[#faf0d9]">
              {check.skillName}
            </span>
            <span className="rounded border border-[#2c404d] bg-[#0b1318] px-2 py-0.5 font-mono-dossier text-xs text-[#9bd6e3]">
              难度：{getDifficultyLabel(check.difficulty)} · 目标 ≤ {threshold}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-[#cfc8ba]">{check.reason}</p>

          <div className="flex flex-wrap items-center gap-2 pt-0.5 font-mono-dossier text-[11px] text-[#8ea0ab]">
            <span>
              基准值 {check.targetValue}（½:{Math.floor(check.targetValue / 2)} / ⅕:
              {Math.floor(check.targetValue / 5)}）
            </span>
            {check.bonusDice > 0 && (
              <span className="rounded bg-[#0f2b1f] px-1.5 py-0.5 text-[#5de6a1]">
                +{check.bonusDice} 奖励骰
              </span>
            )}
            {check.penaltyDice > 0 && (
              <span className="rounded bg-[#2e1015] px-1.5 py-0.5 text-[#f48b95]">
                +{check.penaltyDice} 惩罚骰
              </span>
            )}
            {check.kind === 'san' && (check.sanLossOnSuccess || check.sanLossOnFailure) && (
              <span className="rounded bg-[#2b0f14] px-1.5 py-0.5 text-[#f597a0]">
                理智损失 {check.sanLossOnSuccess ?? '0'} / {check.sanLossOnFailure ?? '1D6'}
              </span>
            )}
            {check.opposedBy && (
              <span className="rounded bg-[#1a1829] px-1.5 py-0.5 text-[#c6bdf5]">
                对抗对象：{check.opposedBy.actorName}（{check.opposedBy.skillName}{' '}
                {check.opposedBy.targetValue}）
              </span>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {!matchedFailure ? (
            <button
              type="button"
              disabled={resolving}
              onClick={onRoll}
              className="inline-flex items-center gap-2 rounded border border-[#e0c080] bg-[#c9a66b]/28 px-4 py-2 text-xs font-bold text-[#fff3d6] shadow-[0_0_16px_rgba(201,166,107,0.28)] transition hover:bg-[#c9a66b]/40 disabled:opacity-50"
            >
              {resolving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Dices className="h-4 w-4" />
              )}
              投掷 1D100
            </button>
          ) : (
            <>
              {canUseLuck && luckCostNeeded !== null && (
                <button
                  type="button"
                  disabled={resolving}
                  onClick={() => onSpendLuck(luckCostNeeded)}
                  className="inline-flex items-center gap-1.5 rounded border border-[#c9a66b] bg-[#c9a66b]/22 px-3.5 py-2 text-xs font-semibold text-[#fae7be] transition hover:bg-[#c9a66b]/35 disabled:opacity-50"
                >
                  <Coins className="h-3.5 w-3.5" />
                  消费 {luckCostNeeded} 点幸运买成功（当前幸运 {currentLuck}）
                </button>
              )}

              {canPush && (
                <button
                  type="button"
                  disabled={resolving}
                  onClick={() => setShowPushInput((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded border border-[#c43b47]/80 bg-[#3a1218] px-3.5 py-2 text-xs font-semibold text-[#ffb3ba] transition hover:bg-[#4e1820] disabled:opacity-50"
                >
                  <Flame className="h-3.5 w-3.5" />
                  孤注一掷 (Push)
                </button>
              )}

              {!canUseLuck && !canPush && (
                <button
                  type="button"
                  disabled={resolving}
                  onClick={onRoll}
                  className="inline-flex items-center gap-1.5 rounded border border-[#3a4f5e] bg-[#142028] px-3.5 py-2 text-xs text-[#c7d4dc] hover:bg-[#1b2b36]"
                >
                  <Dices className="h-3.5 w-3.5" />
                  重新提交检定
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Show immediate failed roll breakdown when awaiting luck/push */}
      {matchedFailure && (
        <div className="mt-3 rounded border border-[#c43b47]/45 bg-[#1b0d11]/90 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[#f7b1b8]">
              <AlertTriangle className="h-3.5 w-3.5 text-[#c43b47]" />
              初次投掷结果：<strong className="font-mono-dossier text-sm">{matchedFailure.rolledValue}</strong> / 目标 {matchedFailure.effectiveThreshold}（{getOutcomeDisplay(matchedFailure.outcomeLevel).label}）
            </span>
            {matchedFailure.outcomeLevel === 'fumble' && (
              <span className="text-[11px] text-[#ff8e99]">大失败不可消费幸运或孤注一掷</span>
            )}
          </div>
        </div>
      )}

      {/* Optional Push Roll Justification Input */}
      {showPushInput && canPush && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#32291c] pt-3">
          <input
            type="text"
            value={pushJustification}
            onChange={(e) => setPushJustification(e.target.value)}
            placeholder="说明你如何冒更大风险再次尝试（如：强行撬开、提高音量逼问...）"
            className="min-w-[220px] flex-1 rounded border border-[#5a252d] bg-[#0b0f13] px-3 py-1.5 text-xs text-[#f2e8dc] placeholder-[#6f7e88] outline-none focus:border-[#c43b47]"
          />
          <button
            type="button"
            disabled={resolving}
            onClick={() => {
              onPush(pushJustification.trim() || '不顾风险强行再次尝试');
              setShowPushInput(false);
              setPushJustification('');
            }}
            className="inline-flex items-center gap-1.5 rounded border border-[#c43b47] bg-[#c43b47]/30 px-3.5 py-1.5 text-xs font-semibold text-[#ffd3d7] transition hover:bg-[#c43b47]/45"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            确认孤注一掷
          </button>
        </div>
      )}
    </div>
  );
}

/** Compact historical public check card rendered inside a NarrativeMessage */
export function CheckResultCard({ result }: { result: CheckResult }) {
  const outcome = getOutcomeDisplay(result.outcomeLevel);
  const tensInfo =
    result.diceDetail.tensDice && result.diceDetail.tensDice.length > 1
      ? `十位骰 [${result.diceDetail.tensDice.join(', ')}] → 取 ${result.diceDetail.chosenTens ?? ''}`
      : null;

  return (
    <div className="rounded border border-[#273844] bg-[#0a1014]/92 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Dices className="h-3.5 w-3.5 text-[#c9a66b]" />
          <span className="font-medium text-[#ede6d8]">{result.request.skillName}</span>
          <span className="font-mono-dossier text-[11px] text-[#899aa5]">
            ({getDifficultyLabel(result.request.difficulty)} ≤ {result.effectiveThreshold})
          </span>
          {result.isPushed && (
            <span className="rounded bg-[#3d151b] px-1.5 py-0.2 text-[10px] text-[#f59ba3]">
              孤注一掷
            </span>
          )}
          {result.luckSpent > 0 && (
            <span className="inline-flex items-center gap-1 rounded bg-[#2d2414] px-1.5 py-0.2 text-[10px] text-[#f0d291]">
              <Sparkles className="h-2.5 w-2.5" />
              消费幸运 -{result.luckSpent}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono-dossier text-sm font-bold text-[#f6edd8]">
            {result.rolledValue}
          </span>
          <span
            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${outcome.badgeClass}`}
          >
            {outcome.label}
          </span>
        </div>
      </div>

      {(tensInfo || result.sanLost !== undefined || result.opposedResult) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono-dossier text-[10px] text-[#7c8e99]">
          {tensInfo && <span>{tensInfo}</span>}
          {result.sanLost !== undefined && (
            <span className="text-[#f2919b]">
              理智损失 -{result.sanLost}
              {result.triggeredInsanity && result.triggeredInsanity !== 'none'
                ? ` · 触发疯狂(${result.triggeredInsanity})`
                : ''}
            </span>
          )}
          {result.opposedResult && (
            <span className="text-[#b8b0ee]">
              对抗方投出 {result.opposedResult.opponentRoll} · 胜方：
              {result.opposedResult.winner === 'actor'
                ? '调查员'
                : result.opposedResult.winner === 'opponent'
                  ? '对方'
                  : '平手'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
