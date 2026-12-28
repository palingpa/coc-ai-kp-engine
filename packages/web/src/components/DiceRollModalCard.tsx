import { useEffect, useState } from 'react';
import { Check, Coins, Dices, Flame, Sparkles } from 'lucide-react';
import type { CheckRequest, CheckResult, PublicSessionState } from '@coc-kp/shared';
import { getDifficultyLabel, getEffectiveThreshold, getOutcomeDisplay } from '../utils/coc7';

interface ActivePublicCheckCardProps {
  check: CheckRequest;
  currentLuck: number;
  roll: PublicSessionState['pendingRoll'];
  resolving: boolean;
  onRoll: () => void;
  onConfirm: () => void;
  onSpendLuck: (amount: number) => void;
  onPush: (justification: string) => void;
}

function Die({ face }: { face: string }) {
  return (
    <svg className="roll-die" viewBox="0 0 64 64" aria-hidden="true">
      <path d="M32 2 61 23 54 49 32 62 10 49 3 23Z" fill="var(--bg-elevated)" />
      <path d="M32 2 54 49 3 23 32 62 61 23 10 49Z" fill="currentColor" opacity=".16" />
      <path d="M32 2 61 23 54 49 32 62 10 49 3 23Z M3 23 15 22 32 2 49 22 61 23 M15 22 10 49 32 44 54 49 49 22 M32 44V62"
        fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <text x="32" y="37" fill="var(--ink-primary)" textAnchor="middle" fontSize="19" fontWeight="bold">{face}</text>
    </svg>
  );
}

function outcomeFor(result: CheckResult) {
  if (!result.success && result.outcomeLevel !== 'fumble') return getOutcomeDisplay('failure');
  return getOutcomeDisplay(result.outcomeLevel);
}

export function ActivePublicCheckCard({
  check, currentLuck, roll, resolving, onRoll, onConfirm, onSpendLuck, onPush,
}: ActivePublicCheckCardProps) {
  const [showPush, setShowPush] = useState(false);
  const [reason, setReason] = useState('');
  const [animating, setAnimating] = useState(false);
  const result = roll?.result;
  const request = result?.request ?? check;
  const formula = ['custom_dice', 'damage'].includes(request.kind) ? request.diceFormula ?? '1D6' : null;
  const threshold = result?.effectiveThreshold ?? getEffectiveThreshold(request.targetValue, request.difficulty);
  const canPush = result && !result.success && result.outcomeLevel !== 'fumble' &&
    !result.isPushed && request.pushable && !['san', 'luck'].includes(request.kind);
  const cost = roll?.luckCost;

  // Only animate a local throw. Restoring a saved roll reveals its value immediately.
  useEffect(() => {
    if (!animating || resolving) return;
    const timer = window.setTimeout(() => setAnimating(false), 750);
    return () => window.clearTimeout(timer);
  }, [animating, resolving]);

  const toss = (action: () => void) => {
    setAnimating(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    action();
  };
  const disabled = resolving || animating;
  const faces = result && !formula
    ? [String(Math.floor(result.rolledValue % 100 / 10) * 10).padStart(2, '0'), String(result.rolledValue % 10)]
    : [String(result?.rolledValue ?? '·')];

  return (
    <div className="roll-panel space-y-2 rounded-lg border p-3 text-xs" aria-busy={disabled}>
      <div className="flex flex-wrap items-center gap-2">
        <Dices size={16} color="var(--brass)" />
        <strong className="font-narrative text-base">{request.skillName}</strong>
        <span className="text-[var(--ink-secondary)]">
          {formula ?? (getDifficultyLabel(request.difficulty) + ' · 目标 ≤ ' + threshold + ' / 基准 ' + request.targetValue)}
          {request.bonusDice > 0 && ' · 奖励骰 +' + request.bonusDice}
          {request.penaltyDice > 0 && ' · 惩罚骰 +' + request.penaltyDice}
        </span>
      </div>
      <p className="leading-relaxed">{request.reason}</p>
      {request.kind === 'san' && <p>理智损失 {request.sanLossOnSuccess ?? '0'} / {request.sanLossOnFailure ?? '1D4'}</p>}
      {request.opposedBy && <p>对抗 {request.opposedBy.actorName} · {request.opposedBy.skillName} {request.opposedBy.targetValue}</p>}
      {result && (
        <div key={result.timestamp} className="flex items-center gap-3">
          {!result.luckSpent && (
            <div className={animating ? 'roll-pair tossing' : 'roll-pair'}>
              {faces.map((face, i) => <Die key={i} face={face} />)}
            </div>
          )}
          <div aria-live="polite" className="min-w-0 flex-1">
            {animating ? '骰子滚动中…' : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {roll.originalValue !== undefined && <span>首骰 {roll.originalValue} → {result.isPushed ? '孤注一掷' : '燃运'}</span>}
                  <strong className="font-mono-dossier text-xl">{result.rolledValue}</strong>
                  <strong className={result.success ? 'roll-pass' : 'roll-fail'}>
                    {formula ? '合计' : outcomeFor(result).label}
                  </strong>
                </div>
                {result.luckSpent > 0 && <p>确认后扣除 {result.luckSpent} 点幸运，剩余 {currentLuck - result.luckSpent}</p>}
                {result.sanLost !== undefined && <p>理智损失 {result.sanLost}</p>}
                {result.opposedResult && <p>对方投出 {result.opposedResult.opponentRoll}</p>}
                {result.outcomeLevel === 'fumble' && <p>大失败不可燃运或孤注一掷</p>}
                {result.isPushed && !result.success && <p>孤注一掷失败，将承担额外后果</p>}
              </>
            )}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!result ? (
          <button disabled={disabled} onClick={() => toss(onRoll)}><Dices size={15} />投掷 {formula ?? '1D100'}</button>
        ) : (
          <>
            <button disabled={disabled} onClick={onConfirm}><Check size={15} />确认结果</button>
            {!animating && cost !== undefined && (
              <button disabled={disabled || currentLuck < cost} onClick={() => onSpendLuck(cost)}>
                <Coins size={15} />燃运 −{cost}（{currentLuck < cost ? '不足，' : ''}当前 {currentLuck}）
              </button>
            )}
            {!animating && canPush && (
              <button className="risk" disabled={disabled} aria-expanded={showPush} onClick={() => setShowPush(!showPush)}>
                <Flame size={15} />孤注一掷
              </button>
            )}
          </>
        )}
      </div>
      {showPush && canPush && (
        <div className="flex flex-wrap gap-2">
          <input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="怎样冒险再试？失败将承担额外后果"
            className="min-w-48 flex-1 rounded border border-[var(--border-accent)] bg-[var(--bg-panel)] px-2 py-1" />
          <button className="risk" disabled={disabled} onClick={() => {
            setShowPush(false);
            toss(() => onPush(reason.trim() || '不顾风险强行再次尝试'));
          }}>确认孤注一掷</button>
        </div>
      )}
    </div>
  );
}

/** Compact historical public check card rendered inside a NarrativeMessage */
export function CheckResultCard({ result }: { result: CheckResult }) {
  const outcome = outcomeFor(result);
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
