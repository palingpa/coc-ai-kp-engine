import type {
  Attributes,
  CreateCheckpointRequest,
  CreateSessionRequest,
  CreateSessionResponse,
  DiagnosticsResponse,
  ListSessionsResponse,
  PublicLlmConfigView,
  PublicModuleSummary,
  PublicSessionState,
  RerollTurnRequest,
  ResolvePublicCheckRequest,
  RewindBranchRequest,
  SendPlayerActionRequest,
  SseTurnEvent,
  StateSyncResponse,
  TestLlmConnectionResponse,
  TravelActionRequest,
  UpdateLlmConfigRequest,
} from '@coc-kp/shared';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface TokenStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  turns?: number;
  lastTurnPromptTokens?: number;
  lastTurnCompletionTokens?: number;
}

export interface SessionWithStats {
  session: PublicSessionState;
  tokenStats?: TokenStats;
}

export interface TurnStreamCallbacks {
  onEvent: (event: SseTurnEvent) => void;
  onTokenStats?: (stats: TokenStats) => void;
}

function normalizeTokenStats(raw: unknown): TokenStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const promptTokens = Number(o.promptTokens ?? o.totalPromptTokens ?? 0);
  const completionTokens = Number(o.completionTokens ?? o.totalCompletionTokens ?? 0);
  const totalTokens = Number(o.totalTokens ?? promptTokens + completionTokens);
  if (!Number.isFinite(totalTokens)) return null;
  return {
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    totalTokens,
    cachedTokens: typeof o.cachedTokens === 'number' ? o.cachedTokens : undefined,
    turns: typeof o.turns === 'number' ? o.turns : undefined,
    lastTurnPromptTokens:
      typeof o.lastTurnPromptTokens === 'number' ? o.lastTurnPromptTokens : undefined,
    lastTurnCompletionTokens:
      typeof o.lastTurnCompletionTokens === 'number' ? o.lastTurnCompletionTokens : undefined,
  };
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (!res.ok) {
        throw new ApiError(text || `HTTP ${res.status}`, res.status);
      }
      throw new ApiError('服务器返回了无法解析的响应格式', res.status);
    }
  }
  if (!res.ok) {
    const errObj = data as { error?: string; message?: string; code?: string } | null;
    throw new ApiError(
      errObj?.message || errObj?.error || `请求失败 (HTTP ${res.status})`,
      res.status,
      errObj?.code
    );
  }
  return data as T;
}

function unwrapSession(payload: unknown): PublicSessionState {
  if (payload && typeof payload === 'object' && 'session' in payload) {
    return (payload as { session: PublicSessionState }).session;
  }
  if (payload && typeof payload === 'object' && 'state' in payload) {
    return (payload as { state: PublicSessionState }).state;
  }
  return payload as PublicSessionState;
}

/**
 * Consumes either an SSE `text/event-stream` response or a direct JSON response,
 * emitting normalized SseTurnEvent items so the UI works seamlessly either way.
 */
async function postTurnEndpoint(
  url: string,
  body: unknown,
  callbacks: TurnStreamCallbacks
): Promise<{
  state: PublicSessionState | null;
  suggestedActions: string[];
  tokenStats: TokenStats | null;
}> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    await parseJsonOrThrow(res);
  }

  const contentType = res.headers.get('content-type') ?? '';
  let latestState: PublicSessionState | null = null;
  let suggestedActions: string[] = [];
  let latestTokenStats: TokenStats | null = null;

  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    const processBlock = (block: string) => {
      const lines = block.split(/\r?\n/);
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) return;
      const rawData = dataLines.join('\n').trim();
      if (!rawData || rawData === '[DONE]') return;
      try {
        const parsed = JSON.parse(rawData) as SseTurnEvent & {
          tokenStats?: unknown;
          usage?: unknown;
        };
        const stats = normalizeTokenStats(parsed.tokenStats ?? parsed.usage);
        if (stats) {
          latestTokenStats = stats;
          callbacks.onTokenStats?.(stats);
        }
        if (parsed.type === 'state_synced') {
          latestState = parsed.state;
          suggestedActions = parsed.suggestedActions ?? [];
        }
        callbacks.onEvent(parsed);
      } catch {
        // Ignore malformed SSE comment/keepalive chunk
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (block.trim()) processBlock(block);
      }
    }
    if (buffer.trim()) {
      processBlock(buffer);
    }

    return { state: latestState, suggestedActions, tokenStats: latestTokenStats };
  }

  // Fallback for direct JSON responses
  const json = await parseJsonOrThrow<Record<string, unknown>>(res);
  const stats = normalizeTokenStats(json.tokenStats ?? json.tokenUsage);
  if (stats) {
    latestTokenStats = stats;
    callbacks.onTokenStats?.(stats);
  }
  if (json.checkResult && typeof json.checkResult === 'object') {
    callbacks.onEvent({
      type: 'public_check_resolved',
      result: json.checkResult as Extract<
        SseTurnEvent,
        { type: 'public_check_resolved' }
      >['result'],
    });
  }
  const state = unwrapSession(json);
  const actions = Array.isArray(json.suggestedActions)
    ? (json.suggestedActions as string[])
    : [];
  if (state && typeof state === 'object' && 'sessionId' in state) {
    latestState = state;
    suggestedActions = actions;
    callbacks.onEvent({
      type: 'state_synced',
      state,
      suggestedActions: actions,
    });
    callbacks.onEvent({
      type: 'turn_finished',
      turnIndex: state.turnIndex,
    });
  }
  return { state: latestState, suggestedActions, tokenStats: latestTokenStats };
}

export const api = {
  async getHealth(): Promise<{ ok: boolean; service?: string; version?: string }> {
    const res = await fetch('/api/health');
    return parseJsonOrThrow(res);
  },

  async getSettings(): Promise<PublicLlmConfigView> {
    const res = await fetch('/api/settings');
    return parseJsonOrThrow<PublicLlmConfigView>(res);
  },

  async updateSettings(payload: UpdateLlmConfigRequest): Promise<PublicLlmConfigView> {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow<PublicLlmConfigView>(res);
  },

  async testSettings(payload?: UpdateLlmConfigRequest): Promise<TestLlmConnectionResponse> {
    const res = await fetch('/api/settings/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    });
    return parseJsonOrThrow<TestLlmConnectionResponse>(res);
  },

  async rollAttributes(): Promise<{ attributes: Attributes; luck: number }> {
    const res = await fetch('/api/coc/roll-attributes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    return parseJsonOrThrow<{ attributes: Attributes; luck: number }>(res);
  },

  async listModules(): Promise<PublicModuleSummary[]> {
    const res = await fetch('/api/modules');
    const data = await parseJsonOrThrow<PublicModuleSummary[] | { modules: PublicModuleSummary[] }>(
      res
    );
    return Array.isArray(data) ? data : data.modules ?? [];
  },

  async getModule(moduleId: string): Promise<PublicModuleSummary> {
    const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}`);
    const data = await parseJsonOrThrow<PublicModuleSummary | { module: PublicModuleSummary }>(res);
    return 'module' in data ? data.module : data;
  },

  async listSessions(): Promise<ListSessionsResponse['sessions']> {
    const res = await fetch('/api/sessions');
    const data = await parseJsonOrThrow<ListSessionsResponse | ListSessionsResponse['sessions']>(
      res
    );
    return Array.isArray(data) ? data : data.sessions ?? [];
  },

  async createSession(payload: CreateSessionRequest): Promise<SessionWithStats> {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow<
      (CreateSessionResponse & { tokenStats?: unknown }) | PublicSessionState
    >(res);
    return {
      session: unwrapSession(data),
      tokenStats:
        data && typeof data === 'object' && 'tokenStats' in data
          ? normalizeTokenStats(data.tokenStats) ?? undefined
          : undefined,
    };
  },

  async getSession(sessionId: string): Promise<SessionWithStats> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
    const data = await parseJsonOrThrow<
      { session: PublicSessionState; tokenStats?: unknown } | PublicSessionState
    >(res);
    return {
      session: unwrapSession(data),
      tokenStats:
        data && typeof data === 'object' && 'tokenStats' in data
          ? normalizeTokenStats(data.tokenStats) ?? undefined
          : undefined,
    };
  },

  async deleteSession(sessionId: string): Promise<void> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
    await parseJsonOrThrow(res);
  },

  async sendAction(
    sessionId: string,
    payload: SendPlayerActionRequest,
    callbacks: TurnStreamCallbacks
  ) {
    return postTurnEndpoint(
      `/api/sessions/${encodeURIComponent(sessionId)}/action?stream=1`,
      payload,
      callbacks
    );
  },

  async rerollTurn(
    sessionId: string,
    payload: RerollTurnRequest,
    callbacks: TurnStreamCallbacks
  ) {
    return postTurnEndpoint(
      `/api/sessions/${encodeURIComponent(sessionId)}/reroll?stream=1`,
      payload,
      callbacks
    );
  },

  async travel(sessionId: string, payload: TravelActionRequest, callbacks: TurnStreamCallbacks) {
    return postTurnEndpoint(
      `/api/sessions/${encodeURIComponent(sessionId)}/travel?stream=1`,
      payload,
      callbacks
    );
  },

  async resolvePublicCheck(
    sessionId: string,
    payload: ResolvePublicCheckRequest,
    callbacks: TurnStreamCallbacks
  ) {
    return postTurnEndpoint(
      `/api/sessions/${encodeURIComponent(sessionId)}/checks/resolve?stream=1`,
      payload,
      callbacks
    );
  },

  async sendCompanionChat(
    sessionId: string,
    companionId: string,
    payload: { message: string; hookId?: string },
    callbacks: TurnStreamCallbacks
  ) {
    return postTurnEndpoint(
      `/api/sessions/${encodeURIComponent(sessionId)}/companions/${encodeURIComponent(companionId)}/chat?stream=1`,
      payload,
      callbacks
    );
  },

  async markCompanionRead(sessionId: string, companionId: string): Promise<PublicSessionState> {
    const res = await fetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/companions/${encodeURIComponent(companionId)}/mark-read`,
      { method: 'POST' }
    );
    const data = await parseJsonOrThrow<{ session: PublicSessionState } | PublicSessionState>(res);
    return unwrapSession(data);
  },

  async createCheckpoint(
    sessionId: string,
    payload: CreateCheckpointRequest
  ): Promise<PublicSessionState> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow<{ session: PublicSessionState } | PublicSessionState>(res);
    return unwrapSession(data);
  },

  async rewindBranch(
    sessionId: string,
    payload: RewindBranchRequest
  ): Promise<PublicSessionState> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow<{ session: PublicSessionState } | PublicSessionState>(res);
    return unwrapSession(data);
  },

  async updateSessionOptions(
    sessionId: string,
    payload: { cinemaCombatEnabled?: boolean }
  ): Promise<PublicSessionState> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/options`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow<{ session: PublicSessionState } | PublicSessionState>(res);
    return unwrapSession(data);
  },

  async getDiagnostics(sessionId: string): Promise<DiagnosticsResponse> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/diagnostics`);
    return parseJsonOrThrow<DiagnosticsResponse>(res);
  },

  async runStateSync(sessionId: string): Promise<StateSyncResponse> {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/state-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    return parseJsonOrThrow<StateSyncResponse>(res);
  },
};
