import type { LlmConfig, TestLlmConnectionResponse } from '@coc-kp/shared';
import type {
  LlmClient,
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmToolCall,
} from './types.js';

/**
 * Normalize various OpenAI-compatible proxy baseUrls into a valid chat completions URL.
 * Supports:
 * - https://api.openai.com/v1
 * - https://api.deepseek.com
 * - https://openrouter.ai/api/v1/
 * - https://proxy.example.com/v1/chat/completions
 */
export function resolveChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  if (/\/v\d+(alpha|beta)?$/i.test(trimmed) || trimmed.includes('/openai/v1')) {
    return `${trimmed}/chat/completions`;
  }
  return `${trimmed}/v1/chat/completions`;
}

export function maskApiKey(apiKey: string): string {
  if (!apiKey) return '';
  if (apiKey.length <= 8) return '****';
  return `${apiKey.slice(0, 4)}****${apiKey.slice(-4)}`;
}

interface RawOpenAiResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
    prompt_cache_hit_tokens?: number;
  };
  error?: {
    message?: string;
    type?: string;
    code?: string | number;
  };
}

function extractTextContent(
  raw: string | Array<{ type?: string; text?: string }> | null | undefined
): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw;
  return raw
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('');
}

function isToolUnsupportedError(status: number, bodyText: string): boolean {
  if (status === 400 || status === 404 || status === 422 || status === 501) {
    const lower = bodyText.toLowerCase();
    return (
      lower.includes('tool') ||
      lower.includes('function') ||
      lower.includes('unsupported') ||
      lower.includes('not support') ||
      lower.includes('unknown field') ||
      lower.includes('invalid parameter')
    );
  }
  return false;
}

export class OpenAiCompatibleClient implements LlmClient {
  async complete(
    config: LlmConfig,
    req: LlmCompletionRequest
  ): Promise<LlmCompletionResponse> {
    const model = this.pickModel(config, req);
    const url = resolveChatCompletionsUrl(config.baseUrl);
    const wantsNativeTools =
      Boolean(req.tools && req.tools.length > 0) &&
      (config.toolMode === 'native_tools' || config.toolMode === 'auto');

    if (wantsNativeTools) {
      try {
        return await this.sendRequest(url, config, model, req, true);
      } catch (err) {
        if (
          config.toolMode === 'auto' &&
          err instanceof OpenAiHttpError &&
          isToolUnsupportedError(err.status, err.responseBody)
        ) {
          // Seamless fallback to structured_tags mode when proxy/model rejects tools
          return await this.sendRequest(url, config, model, req, false);
        }
        throw err;
      }
    }

    return await this.sendRequest(url, config, model, req, false);
  }

  async testConnection(config: LlmConfig): Promise<TestLlmConnectionResponse> {
    const started = Date.now();
    try {
      const probeTools =
        config.toolMode !== 'structured_tags'
          ? [
              {
                type: 'function' as const,
                function: {
                  name: 'ping_engine',
                  description: 'Diagnostic connectivity check',
                  parameters: {
                    type: 'object',
                    properties: { ok: { type: 'boolean' } },
                  },
                },
              },
            ]
          : undefined;

      const res = await this.complete(config, {
        purpose: 'test',
        model: config.kpModel,
        temperature: 0,
        maxTokens: 64,
        tools: probeTools,
        messages: [
          {
            role: 'system',
            content: 'Reply briefly with OK.',
          },
          {
            role: 'user',
            content: 'Connection test. Reply OK.',
          },
        ],
      });

      return {
        ok: true,
        latencyMs: Date.now() - started,
        modelResponded: res.model || config.kpModel,
        nativeToolsSupported: res.usedMode === 'native_tools',
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private pickModel(config: LlmConfig, req: LlmCompletionRequest): string {
    if (req.model) return req.model;
    if (req.purpose === 'companion' && config.companionModel?.trim()) {
      return config.companionModel.trim();
    }
    if (req.purpose === 'summarizer' && config.summarizerModel?.trim()) {
      return config.summarizerModel.trim();
    }
    if (req.purpose === 'summarizer' && config.companionModel?.trim()) {
      return config.companionModel.trim();
    }
    return config.kpModel;
  }

  private async sendRequest(
    url: string,
    config: LlmConfig,
    model: string,
    req: LlmCompletionRequest,
    includeTools: boolean
  ): Promise<LlmCompletionResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 90000);

    try {
      const payload: Record<string, unknown> = {
        model,
        messages: req.messages,
        temperature: req.temperature ?? config.temperature ?? 0.75,
        max_tokens: req.maxTokens ?? config.maxTokens ?? 2400,
        stream: false,
      };

      if (includeTools && req.tools && req.tools.length > 0) {
        payload.tools = req.tools;
        payload.tool_choice = 'auto';
      }

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const bodyText = await response.text();
      if (!response.ok) {
        throw new OpenAiHttpError(
          `LLM API HTTP ${response.status}: ${bodyText.slice(0, 300)}`,
          response.status,
          bodyText
        );
      }

      let parsed: RawOpenAiResponse;
      try {
        parsed = JSON.parse(bodyText) as RawOpenAiResponse;
      } catch {
        throw new Error(`LLM API 返回非 JSON 响应: ${bodyText.slice(0, 200)}`);
      }

      if (parsed.error?.message) {
        throw new OpenAiHttpError(
          `LLM API Error: ${parsed.error.message}`,
          response.status,
          bodyText
        );
      }

      const message = parsed.choices?.[0]?.message;
      const content = extractTextContent(message?.content);
      const toolCalls: LlmToolCall[] = (message?.tool_calls ?? [])
        .filter((tc) => tc.function?.name)
        .map((tc, idx) => ({
          id: tc.id ?? `tc_${idx}`,
          name: tc.function!.name!,
          argumentsJson: tc.function?.arguments ?? '{}',
        }));

      const cachedTokens =
        parsed.usage?.prompt_tokens_details?.cached_tokens ??
        parsed.usage?.prompt_cache_hit_tokens ??
        0;

      return {
        content,
        truncated: parsed.choices?.[0]?.finish_reason === 'length',
        toolCalls,
        usedMode: includeTools ? 'native_tools' : 'structured_tags',
        model: parsed.model ?? model,
        usage: {
          promptTokens: parsed.usage?.prompt_tokens ?? 0,
          completionTokens: parsed.usage?.completion_tokens ?? 0,
          cachedTokens,
        },
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`LLM API 请求超时（>${config.timeoutMs ?? 90000}ms）`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export class OpenAiHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly responseBody: string
  ) {
    super(message);
    this.name = 'OpenAiHttpError';
  }
}
