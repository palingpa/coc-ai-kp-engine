import type { LlmConfig, TestLlmConnectionResponse } from '@coc-kp/shared';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface OpenAiToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface LlmCompletionRequest {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  tools?: OpenAiToolDef[];
  purpose: 'kp' | 'companion' | 'summarizer' | 'test';
}

export interface LlmCompletionResponse {
  content: string;
  truncated?: boolean;
  toolCalls: LlmToolCall[];
  usedMode: 'native_tools' | 'structured_tags';
  model: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
  };
}

export interface LlmClient {
  complete(config: LlmConfig, req: LlmCompletionRequest): Promise<LlmCompletionResponse>;
  testConnection(config: LlmConfig): Promise<TestLlmConnectionResponse>;
}
