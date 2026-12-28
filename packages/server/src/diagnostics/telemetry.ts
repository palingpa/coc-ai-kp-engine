import { randomUUID } from 'node:crypto';
import type {
  DiagnosticErrorCategory,
  DiagnosticLogEntry,
  GameState,
  LoadedModulePack,
} from '@coc-kp/shared';
import { OpenAiHttpError } from '../llm/openai-client.js';
import { sanitizePlayerNarrative } from '../kp/firewall.js';

// ============================================================================
// Zero-Spoiler Technical Diagnostics Store (In-Memory Ring Buffer per Session)
//
// SECURITY INVARIANT:
// NEVER stores System Prompts, <kp_thought>, secret roll values, or L1-L3
// locked plot terms. Any text preview is scrubbed through sanitizePlayerNarrative.
// ============================================================================

const MAX_LOGS_PER_SESSION = 30;

export function extractBaseUrlHost(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    return parsed.host;
  } catch {
    return baseUrl.slice(0, 64);
  }
}

export function classifyLlmError(err: unknown): {
  category: DiagnosticErrorCategory;
  httpStatus?: number;
  summary: string;
} {
  if (err instanceof OpenAiHttpError) {
    return {
      category: 'http_error',
      httpStatus: err.status,
      summary: `API HTTP ${err.status}: ${err.message.replace(/^LLM API HTTP \d+:\s*/i, '').slice(0, 180)}`,
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('超时') || lower.includes('timeout') || lower.includes('abort')) {
    return { category: 'timeout', summary: msg.slice(0, 180) };
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('network') ||
    lower.includes('socket')
  ) {
    return { category: 'network', summary: `网络连接失败: ${msg.slice(0, 160)}` };
  }
  if (lower.includes('zod') || lower.includes('schema') || lower.includes('校验')) {
    return { category: 'schema_validation', summary: msg.slice(0, 180) };
  }
  return { category: 'internal', summary: msg.slice(0, 180) };
}

export function redactPreviewForDiagnostics(
  rawText: string | undefined,
  state?: GameState,
  pack?: LoadedModulePack
): string | undefined {
  if (!rawText || !rawText.trim()) return undefined;
  let cleaned = rawText
    .replace(/<kp_thought>[\s\S]*?<\/kp_thought>/gi, '[kp_thought omitted]')
    .replace(/<kp_actions>[\s\S]*?<\/kp_actions>/gi, '')
    .replace(/<state_patch>[\s\S]*?<\/state_patch>/gi, '')
    .replace(/<suggested_actions>[\s\S]*?<\/suggested_actions>/gi, '')
    .replace(/<\/?narrative>/gi, '')
    .replace(/<\/?pl1_narrative>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (state && pack) {
    cleaned = sanitizePlayerNarrative(cleaned, state, pack).sanitizedNarrative;
  }
  if (!cleaned) return undefined;
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}…` : cleaned;
}

export class DiagnosticsStore {
  private readonly sessionLogs = new Map<string, DiagnosticLogEntry[]>();

  record(
    sessionId: string,
    input: Omit<DiagnosticLogEntry, 'id' | 'timestamp'>
  ): DiagnosticLogEntry {
    const entry: DiagnosticLogEntry = {
      id: `diag_${randomUUID().slice(0, 10)}`,
      timestamp: new Date().toISOString(),
      ...input,
    };

    const list = this.sessionLogs.get(sessionId) ?? [];
    list.unshift(entry);
    if (list.length > MAX_LOGS_PER_SESSION) {
      list.length = MAX_LOGS_PER_SESSION;
    }
    this.sessionLogs.set(sessionId, list);
    return entry;
  }

  list(sessionId: string): DiagnosticLogEntry[] {
    return [...(this.sessionLogs.get(sessionId) ?? [])];
  }

  clear(sessionId: string): void {
    this.sessionLogs.delete(sessionId);
  }
}
