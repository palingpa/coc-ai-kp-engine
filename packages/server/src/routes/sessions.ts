import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  CreateCheckpointRequestSchema,
  CreateSessionRequestSchema,
  RerollTurnRequestSchema,
  ResolvePublicCheckRequestSchema,
  RewindBranchRequestSchema,
  SendPlayerActionRequestSchema,
  TravelActionRequestSchema,
  type SseTurnEvent,
} from '@coc-kp/shared';
import type { EngineDatabase } from '../db/store.js';
import type { GameOrchestrator } from '../kp/orchestrator.js';

function wantsSse(req: Request): boolean {
  const accept = req.headers.accept ?? '';
  return accept.includes('text/event-stream') || req.query.stream === '1' || req.query.stream === 'true';
}

function initSse(res: Response, db: EngineDatabase): (event: SseTurnEvent) => void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  return (event: SseTurnEvent) => {
    const payload = event.type === 'state_synced'
      ? { ...event, tokenStats: db.getTokenStats(event.state.sessionId) }
      : event;
    res.write('data: ' + JSON.stringify(payload) + '\n\n');
  };
}

const CompanionChatBodySchema = z.object({
  message: z.string().min(1).max(4000),
  hookId: z.string().optional(),
});

const OptionsPatchSchema = z.object({
  cinemaCombatEnabled: z.boolean().optional(),
});

export function createSessionsRouter(
  db: EngineDatabase,
  orchestrator: GameOrchestrator
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ sessions: db.listSessions() });
  });

  router.post('/', async (req, res, next) => {
    try {
      const body = CreateSessionRequestSchema.parse(req.body);
      const session = await orchestrator.createSession(body);
      res.status(201).json({ session });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:sessionId', (req, res, next) => {
    try {
      const data = orchestrator.getPublicSession(req.params.sessionId);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:sessionId', (req, res) => {
    const deleted = db.deleteSession(req.params.sessionId);
    if (!deleted) {
      res.status(404).json({ error: '未找到指定存档。' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/:sessionId/action', async (req, res, next) => {
    try {
      const body = SendPlayerActionRequestSchema.parse(req.body);
      if (wantsSse(req)) {
        const emit = initSse(res, db);
        try {
          await orchestrator.handlePlayerAction({
            sessionId: req.params.sessionId,
            input: body.input,
            targetCompanionId: body.targetCompanionId,
            emit,
          });
        } catch (err) {
          emit({
            type: 'error',
            code: 'ACTION_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        } finally {
          res.end();
        }
        return;
      }

      const result = await orchestrator.handlePlayerAction({
        sessionId: req.params.sessionId,
        input: body.input,
        targetCompanionId: body.targetCompanionId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:sessionId/reroll', async (req, res, next) => {
    try {
      const body = RerollTurnRequestSchema.parse(req.body ?? {});
      if (wantsSse(req)) {
        const emit = initSse(res, db);
        try {
          await orchestrator.rerollLastTurn({
            sessionId: req.params.sessionId,
            req: body,
            emit,
          });
        } catch (err) {
          emit({
            type: 'error',
            code: 'REROLL_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        } finally {
          res.end();
        }
        return;
      }

      const result = await orchestrator.rerollLastTurn({
        sessionId: req.params.sessionId,
        req: body,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:sessionId/travel', async (req, res, next) => {
    try {
      const body = TravelActionRequestSchema.parse(req.body);
      if (wantsSse(req)) {
        const emit = initSse(res, db);
        try {
          await orchestrator.handleTravel({
            sessionId: req.params.sessionId,
            req: body,
            emit,
          });
        } catch (err) {
          emit({
            type: 'error',
            code: 'TRAVEL_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        } finally {
          res.end();
        }
        return;
      }

      const result = await orchestrator.handleTravel({
        sessionId: req.params.sessionId,
        req: body,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:sessionId/checks/resolve', async (req, res, next) => {
    try {
      const body = ResolvePublicCheckRequestSchema.parse(req.body);
      if (wantsSse(req)) {
        const emit = initSse(res, db);
        try {
          await orchestrator.resolvePublicCheck({
            sessionId: req.params.sessionId,
            req: body,
            emit,
          });
        } catch (err) {
          emit({
            type: 'error',
            code: 'CHECK_RESOLVE_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        } finally {
          res.end();
        }
        return;
      }

      const result = await orchestrator.resolvePublicCheck({
        sessionId: req.params.sessionId,
        req: body,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  const handleCompanionChatRoute = async (req: Request, res: Response, next: (e?: unknown) => void) => {
    try {
      const body = CompanionChatBodySchema.parse(req.body);
      const sessionId = String(req.params.sessionId);
      const companionId = String(req.params.companionId);
      if (wantsSse(req)) {
        const emit = initSse(res, db);
        try {
          await orchestrator.handleCompanionChat({
            sessionId,
            companionId,
            message: body.message,
            hookId: body.hookId,
            emit,
          });
        } catch (err) {
          emit({
            type: 'error',
            code: 'COMPANION_CHAT_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        } finally {
          res.end();
        }
        return;
      }

      const result = await orchestrator.handleCompanionChat({
        sessionId,
        companionId,
        message: body.message,
        hookId: body.hookId,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  router.post('/:sessionId/companions/:companionId/chat', handleCompanionChatRoute);
  // Alias for convenience
  router.post('/:sessionId/companions/:companionId/messages', handleCompanionChatRoute);

  router.post('/:sessionId/companions/:companionId/mark-read', (req, res, next) => {
    try {
      const session = orchestrator.markCompanionMessagesRead(
        req.params.sessionId,
        req.params.companionId
      );
      res.json({ session });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:sessionId/branches', (req, res, next) => {
    try {
      const snap = db.getCurrentSnapshot(req.params.sessionId);
      if (!snap) {
        res.status(404).json({ error: '未找到存档。' });
        return;
      }
      res.json({
        branches: db.listBranches(req.params.sessionId),
        currentBranchNodeId: snap.node.id,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:sessionId/checkpoints', (req, res, next) => {
    try {
      const body = CreateCheckpointRequestSchema.parse(req.body);
      const result = orchestrator.createCheckpoint(req.params.sessionId, body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:sessionId/rewind', (req, res, next) => {
    try {
      const body = RewindBranchRequestSchema.parse(req.body);
      const session = orchestrator.rewindBranch(req.params.sessionId, body);
      res.json({ session });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:sessionId/diagnostics', (req, res, next) => {
    try {
      const logs = orchestrator.getSessionDiagnostics(req.params.sessionId);
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:sessionId/state-sync', async (req, res, next) => {
    try {
      const result = await orchestrator.triggerStateSync(req.params.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:sessionId/options', (req, res, next) => {
    try {
      const body = OptionsPatchSchema.parse(req.body);
      const session = orchestrator.updateSessionOptions(req.params.sessionId, body);
      res.json({ session });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
