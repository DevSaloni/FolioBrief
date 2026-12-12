import { Router } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../auth.ts';
import { getDatabase } from '../db/index.ts';
import { getGeminiTelemetry } from '../gemini.ts';
import { getQueueRuntimeStats } from '../queue.ts';

export function createMonitorRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const monitorDb = await getDatabase().getMonitorData(req.user!.id);
      res.json({
        summary: monitorDb.summary,
        gemini: getGeminiTelemetry(),
        queue: getQueueRuntimeStats(),
        jobs: monitorDb.jobs,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
