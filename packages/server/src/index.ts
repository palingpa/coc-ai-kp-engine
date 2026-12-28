import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServerApp } from './app.js';

export * from './app.js';
export * from './db/store.js';
export * from './llm/types.js';
export * from './llm/openai-client.js';
export * from './llm/parser.js';
export * from './kp/firewall.js';
export * from './kp/prompt-builder.js';
export * from './kp/orchestrator.js';
export * from './kp/state-sync.js';
export * from './diagnostics/telemetry.js';
export * from './companions/companion-agent.js';
export * from './services/module-registry.js';

function safeRealpath(targetPath: string): string {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

const currentFilePath = safeRealpath(fileURLToPath(import.meta.url));
const __dirname = path.dirname(currentFilePath);
const projectRoot = path.resolve(__dirname, '..', '..', '..');

const isMainModule =
  Boolean(process.argv[1]) &&
  safeRealpath(process.argv[1]!).toLowerCase() === currentFilePath.toLowerCase();

if (isMainModule && process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT ?? 3177);
  const dbPath =
    process.env.COC_DB_PATH ?? path.join(projectRoot, 'data', 'engine.sqlite');
  const modulesRoot =
    process.env.COC_MODULES_DIR ?? path.join(projectRoot, 'modules');
  const webDistDir = path.join(projectRoot, 'packages', 'web', 'dist');

  const ctx = createServerApp({ dbPath, modulesRoot, webDistDir });

  const server = ctx.app.listen(port, '127.0.0.1', () => {
    console.log(`[coc-ai-kp-server] running at http://127.0.0.1:${port}`);
    console.log(`[coc-ai-kp-server] SQLite DB: ${dbPath}`);
    console.log(
      `[coc-ai-kp-server] Loaded modules (${ctx.registry.listSummaries().length}): ${
        ctx.registry
          .listSummaries()
          .map((m) => m.id)
          .join(', ') || '(none yet)'
      }`
    );
  });

  const shutdown = () => {
    server.close(() => {
      ctx.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
