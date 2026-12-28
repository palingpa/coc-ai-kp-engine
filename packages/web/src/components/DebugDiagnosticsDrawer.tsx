import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type { DiagnosticErrorCategory, DiagnosticLogEntry } from '@coc-kp/shared';
import { api } from '../api/client';

interface DebugDiagnosticsDrawerProps {
  open: boolean;
  sessionId: string;
  moduleTitle: string;
  onClose: () => void;
  onLogsLoaded?: (logs: DiagnosticLogEntry[]) => void;
}

const KIND_LABELS: Record<DiagnosticLogEntry['kind'], string> = {
  kp_turn: 'KP 叙事',
  reroll: '重 roll',
  companion: '队友联络',
  state_sync: '状态同步',
  settings_test: '连通测试',
};

const TOOL_MODE_LABELS: Record<DiagnosticLogEntry['toolModeUsed'], string> = {
  native_tools: 'Native Tools',
  structured_tags: '结构化标签',
  none: '纯对话',
};

const ERROR_CATEGORY_LABELS: Record<DiagnosticErrorCategory, string> = {
  network: '网络连接异常',
  http_error: 'API HTTP 报错',
  timeout: '请求超时',
  parse_empty: '空响应 / 解析失败',
  schema_validation: '结构校验失败',
  firewall: '防剧透拦截',
  internal: '引擎内部异常',
};

export function DebugDiagnosticsDrawer({
  open,
  sessionId,
  moduleTitle,
  onClose,
  onLogsLoaded,
}: DebugDiagnosticsDrawerProps) {
  const [logs, setLogs] = useState<DiagnosticLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDiagnostics(sessionId);
      const list = Array.isArray(res.logs) ? res.logs : [];
      setLogs(list);
      onLogsLoaded?.(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取技术诊断日志失败');
    } finally {
      setLoading(false);
    }
  }, [sessionId, onLogsLoaded]);

  useEffect(() => {
    if (!open) return;
    void fetchLogs();
  }, [open, fetchLogs]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleCopyReport = async () => {
    const lines: string[] = [
      `=== CoC 7th AI-KP 零剧透技术诊断报告 ===`,
      `导出时间: ${new Date().toISOString()}`,
      `会话 ID: ${sessionId}`,
      `模组: ${moduleTitle}`,
      `日志条数: ${logs.length}`,
      ``,
    ];

    logs.forEach((entry, idx) => {
      lines.push(
        `[${idx + 1}] ${entry.timestamp} | ${KIND_LABELS[entry.kind]} | 状态=${entry.status.toUpperCase()} | 模型=${entry.model} (${entry.baseUrlHost})`
      );
      lines.push(
        `    协议=${TOOL_MODE_LABELS[entry.toolModeUsed]} | 耗时=${entry.durationMs}ms${
          entry.httpStatus ? ` | HTTP=${entry.httpStatus}` : ''
        }${
          entry.promptTokens !== undefined || entry.completionTokens !== undefined
            ? ` | Tokens=${entry.promptTokens ?? 0}入/${entry.completionTokens ?? 0}出`
            : ''
        }${entry.messageCount !== undefined ? ` | 消息数=${entry.messageCount}` : ''}`
      );
      if (entry.errorCategory || entry.errorSummary) {
        lines.push(
          `    报错=[${entry.errorCategory ?? 'unknown'}] ${entry.errorSummary ?? ''}`
        );
      }
      if (entry.statePatchSummary) {
        lines.push(`    状态变更=${entry.statePatchSummary}`);
      }
      if (entry.rawPreviewRedacted) {
        lines.push(`    脱敏预览=${entry.rawPreviewRedacted.replace(/\s+/g, ' ')}`);
      }
    });

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('复制到剪贴板失败，请检查浏览器权限');
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="archive-panel flex h-full w-full max-w-xl flex-col border-l border-[#3a3122] shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#22303a] bg-[#0b1014]/95 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-[#c9a66b]/45 bg-[#c9a66b]/12 text-[#c9a66b]">
              <Terminal className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-narrative text-base font-semibold text-[#f3ead6]">
                技术诊断与遥测日志
              </h2>
              <p className="truncate text-[11px] text-[#83949f]">
                最近 {logs.length} 次 API 与引擎调用记录 · 仅含脱敏技术指标
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-[#8a99a3] transition hover:bg-[#19242c] hover:text-white"
            aria-label="关闭诊断抽屉"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Zero-spoiler shield & toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1d2a33] bg-[#0c1217] px-5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#8ad8b0]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#38e08e]" />
            零剧透保障：绝不含 KP 内部思考、暗骰原值或未解锁剧情
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchLogs()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded border border-[#273844] bg-[#10181f] px-2.5 py-1 text-[11px] text-[#b8c6cf] transition hover:border-[#55b2c2] hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>

            <button
              type="button"
              onClick={() => void handleCopyReport()}
              disabled={logs.length === 0}
              className="inline-flex items-center gap-1.5 rounded border border-[#c9a66b]/60 bg-[#c9a66b]/18 px-2.5 py-1 text-[11px] font-medium text-[#f5e3be] transition hover:bg-[#c9a66b]/30 disabled:opacity-45"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-[#38e08e]" />
                  已复制报告
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  一键复制诊断报告
                </>
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded border border-[#c43b47]/55 bg-[#260e12] px-3.5 py-2.5 text-xs text-[#f7b7bd]">
              {error}
            </div>
          )}

          {loading && logs.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#889aa5]">
              <Loader2 className="h-4 w-4 animate-spin text-[#c9a66b]" />
              正在读取会话诊断遥测...
            </div>
          ) : logs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#243440] py-14 text-center text-xs text-[#798a96]">
              <Terminal className="mx-auto mb-2 h-6 w-6 opacity-50" />
              <div>暂无本会话的诊断记录</div>
              <p className="mt-1 text-[11px] text-[#647682]">
                发起行动、重 roll、队友联络或状态同步后，技术指标将实时呈现在此处。
              </p>
            </div>
          ) : (
            logs.map((entry) => <DiagnosticEntryCard key={entry.id} entry={entry} />)
          )}
        </div>
      </aside>
    </div>
  );
}

function DiagnosticEntryCard({ entry }: { entry: DiagnosticLogEntry }) {
  const statusMeta =
    entry.status === 'ok'
      ? {
          label: '正常',
          icon: <CheckCircle2 className="h-3.5 w-3.5 text-[#38e08e]" />,
          badgeClass: 'border-[#38e08e]/45 bg-[#0b2117] text-[#9ff3c8]',
          cardBorder: 'border-[#21313c]',
        }
      : entry.status === 'fallback'
        ? {
            label: '降级占位',
            icon: <AlertTriangle className="h-3.5 w-3.5 text-[#c9a66b]" />,
            badgeClass: 'border-[#c9a66b]/60 bg-[#231b0e] text-[#f2d699]',
            cardBorder: 'border-[#4a3e28]',
          }
        : {
            label: '异常报错',
            icon: <XCircle className="h-3.5 w-3.5 text-[#c43b47]" />,
            badgeClass: 'border-[#c43b47]/65 bg-[#2d0e14] text-[#ff9aa3]',
            cardBorder: 'border-[#5c232a]',
          };

  return (
    <div
      className={`diag-entry-card space-y-2.5 rounded-lg border bg-[#0b1116]/95 p-3.5 text-xs ${statusMeta.cardBorder}`}
    >
      {/* Top line */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {statusMeta.icon}
          <span className="font-semibold text-[#f1e9d8]">{KIND_LABELS[entry.kind]}</span>
          <span className={`rounded border px-1.5 py-0.2 text-[10px] font-medium ${statusMeta.badgeClass}`}>
            {statusMeta.label}
          </span>
          {entry.httpStatus !== undefined && (
            <span
              className={`rounded border px-1.5 py-0.2 font-mono-dossier text-[10px] ${
                entry.httpStatus >= 200 && entry.httpStatus < 300
                  ? 'border-[#273a46] bg-[#101920] text-[#9bc6d3]'
                  : 'border-[#c43b47]/55 bg-[#2a0e13] text-[#ff9aa3]'
              }`}
            >
              HTTP {entry.httpStatus}
            </span>
          )}
        </div>

        <span className="font-mono-dossier text-[10px] text-[#758793]">
          {formatDiagTime(entry.timestamp)}
        </span>
      </div>

      {/* Technical Metrics Grid */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-dossier text-[11px] text-[#98a9b4]">
        <span className="inline-flex items-center gap-1 text-[#d7ba84]">
          <Cpu className="h-3 w-3" />
          {entry.model}
        </span>
        <span className="text-[#6d7f8b]">@{entry.baseUrlHost}</span>
        <span className="rounded bg-[#10181f] px-1.5 py-0.2 text-[10px] text-[#96cbd6]">
          {TOOL_MODE_LABELS[entry.toolModeUsed]}
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3 w-3 text-[#7a8d99]" />
          {entry.durationMs} ms
        </span>
        {(entry.promptTokens !== undefined || entry.completionTokens !== undefined) && (
          <span>
            Token {entry.promptTokens ?? 0}入 / {entry.completionTokens ?? 0}出
          </span>
        )}
        {entry.messageCount !== undefined && <span>上下文 {entry.messageCount} 条</span>}
      </div>

      {/* Error Detail */}
      {(entry.errorCategory || entry.errorSummary) && (
        <div className="rounded border border-[#c43b47]/45 bg-[#230e12]/90 px-3 py-2 text-[11px] leading-relaxed text-[#f7b7bd]">
          {entry.errorCategory && (
            <span className="mr-2 inline-block rounded bg-[#3d151b] px-1.5 py-0.2 font-mono-dossier text-[10px] font-semibold text-[#ff9aa3]">
              {ERROR_CATEGORY_LABELS[entry.errorCategory] ?? entry.errorCategory}
            </span>
          )}
          <span className="break-all font-mono-dossier">{entry.errorSummary}</span>
        </div>
      )}

      {/* State Patch Summary */}
      {entry.statePatchSummary && (
        <div className="flex items-start gap-1.5 rounded border border-[#223942] bg-[#0c181d] px-2.5 py-1.5 text-[11px] text-[#a7dce6]">
          <Wrench className="mt-0.5 h-3 w-3 shrink-0 text-[#55b2c2]" />
          <span>{entry.statePatchSummary}</span>
        </div>
      )}

      {/* Redacted Preview */}
      {entry.rawPreviewRedacted && (
        <div className="rounded border border-[#1e2c35] bg-[#080c0f] px-2.5 py-1.5 font-mono-dossier text-[10px] leading-relaxed text-[#8d9ea8]">
          <div className="mb-0.5 text-[9px] uppercase tracking-wider text-[#647682]">
            脱敏响应预览
          </div>
          <div className="line-clamp-3 whitespace-pre-wrap break-all">
            {entry.rawPreviewRedacted}
          </div>
        </div>
      )}
    </div>
  );
}

function formatDiagTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}
