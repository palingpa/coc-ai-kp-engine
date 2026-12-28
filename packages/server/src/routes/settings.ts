import { Router } from 'express';
import {
  LlmConfigSchema,
  UpdateLlmConfigRequestSchema,
  type LlmConfig,
  type PublicLlmConfigView,
} from '@coc-kp/shared';
import type { EngineDatabase } from '../db/store.js';
import type { LlmClient } from '../llm/types.js';
import { maskApiKey } from '../llm/openai-client.js';

function toPublicConfigView(cfg: LlmConfig | null): PublicLlmConfigView {
  if (!cfg) {
    return {
      configured: false,
      baseUrl: 'https://api.openai.com/v1',
      apiKeyMasked: '',
      kpModel: 'gpt-4o',
      toolMode: 'auto',
      temperature: 0.75,
      maxTokens: 2400,
      timeoutMs: 90000,
      stateSyncIntervalTurns: 10,
    };
  }
  return {
    configured: Boolean(cfg.apiKey),
    baseUrl: cfg.baseUrl,
    apiKeyMasked: maskApiKey(cfg.apiKey),
    kpModel: cfg.kpModel,
    companionModel: cfg.companionModel,
    summarizerModel: cfg.summarizerModel,
    toolMode: cfg.toolMode,
    temperature: cfg.temperature,
    maxTokens: cfg.maxTokens,
    timeoutMs: cfg.timeoutMs ?? 90000,
    stateSyncIntervalTurns: cfg.stateSyncIntervalTurns ?? 10,
  };
}

export function createSettingsRouter(db: EngineDatabase, llmClient: LlmClient): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json(toPublicConfigView(db.getLlmConfig()));
  });

  router.put('/', (req, res, next) => {
    try {
      const patch = UpdateLlmConfigRequestSchema.parse(req.body ?? {});
      const existing = db.getLlmConfig();
      const merged = LlmConfigSchema.parse({
        baseUrl: patch.baseUrl ?? existing?.baseUrl ?? 'https://api.openai.com/v1',
        apiKey: patch.apiKey?.trim() || existing?.apiKey || '',
        kpModel: patch.kpModel ?? existing?.kpModel ?? 'gpt-4o',
        companionModel:
          patch.companionModel !== undefined
            ? patch.companionModel.trim() || undefined
            : existing?.companionModel,
        summarizerModel:
          patch.summarizerModel !== undefined
            ? patch.summarizerModel.trim() || undefined
            : existing?.summarizerModel,
        toolMode: patch.toolMode ?? existing?.toolMode ?? 'auto',
        temperature: patch.temperature ?? existing?.temperature ?? 0.75,
        maxTokens: patch.maxTokens ?? existing?.maxTokens ?? 2400,
        timeoutMs: patch.timeoutMs ?? existing?.timeoutMs ?? 90000,
        stateSyncIntervalTurns:
          patch.stateSyncIntervalTurns ?? existing?.stateSyncIntervalTurns ?? 10,
      });

      db.saveLlmConfig(merged);
      res.json(toPublicConfigView(merged));
    } catch (err) {
      next(err);
    }
  });

  router.post('/test', async (req, res, next) => {
    try {
      const patch = UpdateLlmConfigRequestSchema.parse(req.body ?? {});
      const existing = db.getLlmConfig();
      const candidate = LlmConfigSchema.parse({
        baseUrl: patch.baseUrl ?? existing?.baseUrl ?? 'https://api.openai.com/v1',
        apiKey: patch.apiKey?.trim() || existing?.apiKey || '',
        kpModel: patch.kpModel ?? existing?.kpModel ?? 'gpt-4o',
        companionModel: patch.companionModel ?? existing?.companionModel,
        summarizerModel: patch.summarizerModel ?? existing?.summarizerModel,
        toolMode: patch.toolMode ?? existing?.toolMode ?? 'auto',
        temperature: patch.temperature ?? existing?.temperature ?? 0.75,
        maxTokens: patch.maxTokens ?? existing?.maxTokens ?? 2400,
        timeoutMs: patch.timeoutMs ?? existing?.timeoutMs ?? 30000,
        stateSyncIntervalTurns:
          patch.stateSyncIntervalTurns ?? existing?.stateSyncIntervalTurns ?? 10,
      });

      const result = await llmClient.testConnection(candidate);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
