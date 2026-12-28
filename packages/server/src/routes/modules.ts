import { Router } from 'express';
import type { ModuleRegistry } from '../services/module-registry.js';

export function createModulesRouter(registry: ModuleRegistry): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ modules: registry.listSummaries() });
  });

  router.post('/reload', (_req, res) => {
    registry.reload();
    res.json({ modules: registry.listSummaries() });
  });

  router.get('/:moduleId', (req, res) => {
    const mod = registry.get(req.params.moduleId);
    if (!mod) {
      res.status(404).json({ error: `未找到模组: ${req.params.moduleId}` });
      return;
    }
    res.json(mod.publicSummary);
  });

  /**
   * Physical map whitelist endpoint:
   * Strictly serves ONLY visibility === 'public' files under assets/maps/public/.
   * Any attempt to access kp_internal, *_kp.*, or path traversal returns 403 Forbidden.
   */
  router.get('/:moduleId/maps/:mapIdOrFile', (req, res) => {
    const { moduleId, mapIdOrFile } = req.params;
    const raw = decodeURIComponent(mapIdOrFile);

    if (
      raw.includes('..') ||
      raw.includes('/') ||
      raw.includes('\\') ||
      raw.toLowerCase().includes('kp_internal') ||
      raw.toLowerCase().includes('_kp')
    ) {
      res.status(403).json({ error: 'Forbidden: 禁止访问受保护的守秘人内部地图资源。' });
      return;
    }

    const safeFile = registry.resolveSafePublicMapFile(moduleId, raw);
    if (!safeFile) {
      res.status(404).json({ error: '未找到公开地图文件。' });
      return;
    }

    res.sendFile(safeFile, { dotfiles: 'allow' });
  });

  return router;
}
