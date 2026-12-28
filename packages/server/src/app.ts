import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { ZodError } from 'zod';
import { EngineDatabase } from './db/store.js';
import { DiagnosticsStore } from './diagnostics/telemetry.js';
import { OpenAiCompatibleClient } from './llm/openai-client.js';
import type { LlmClient } from './llm/types.js';
import { GameOrchestrator, HttpError } from './kp/orchestrator.js';
import { ModuleRegistry } from './services/module-registry.js';
import { rollStandardAttributes } from './services/engine-bridge.js';
import { createSettingsRouter } from './routes/settings.js';
import { createModulesRouter } from './routes/modules.js';
import { createSessionsRouter } from './routes/sessions.js';

export interface CreateServerAppOptions {
  dbPath: string;
  modulesRoot: string;
  webDistDir?: string;
  llmClient?: LlmClient;
}

export interface ServerAppContext {
  app: Express;
  db: EngineDatabase;
  diagnostics: DiagnosticsStore;
  registry: ModuleRegistry;
  orchestrator: GameOrchestrator;
  close: () => void;
}

export function createServerApp(options: CreateServerAppOptions): ServerAppContext {
  const db = new EngineDatabase(options.dbPath);
  const diagnostics = new DiagnosticsStore();
  const registry = new ModuleRegistry(options.modulesRoot);
  registry.reload();

  const llmClient = options.llmClient ?? new OpenAiCompatibleClient();
  const orchestrator = new GameOrchestrator(db, registry, llmClient, diagnostics);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'coc-ai-kp-server',
      version: '0.1.0',
      loadedModules: registry.listSummaries().length,
    });
  });

  app.post('/api/coc/roll-attributes', (_req, res) => {
    res.json(rollStandardAttributes());
  });

  app.use('/api/settings', createSettingsRouter(db, llmClient));
  app.use('/api/modules', createModulesRouter(registry));
  app.use('/api/sessions', createSessionsRouter(db, orchestrator));

  // Optional static hosting of built web client (one-click production mode)
  if (options.webDistDir && fs.existsSync(path.join(options.webDistDir, 'index.html'))) {
    app.use(express.static(options.webDistDir, { dotfiles: 'allow' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(options.webDistDir!, 'index.html'), { dotfiles: 'allow' });
    });
  }

  // Centralized error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({
        error: '请求参数校验失败',
        details: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
      return;
    }
    const message = err instanceof Error ? err.message : '服务器内部错误';
    res.status(500).json({ error: message });
  });

  return {
    app,
    db,
    diagnostics,
    registry,
    orchestrator,
    close: () => db.close(),
  };
}
