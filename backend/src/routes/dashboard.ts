import { Router } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../auth.ts';
import { getDatabase } from '../db/index.ts';

export function createDashboardRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const payload = await getDatabase().getDashboardData(req.user!.id);
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
