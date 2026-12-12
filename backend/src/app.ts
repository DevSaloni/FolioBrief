import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import { resolveBackendConfig } from './config.ts';
import { getDatabase } from './db/index.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createConversationsRouter } from './routes/conversations.ts';
import { createDashboardRouter } from './routes/dashboard.ts';
import { createDocumentsRouter } from './routes/documents.ts';
import { createMonitorRouter } from './routes/monitor.ts';
import { getStorage } from './storage/index.ts';

export function createApp(): Express {
  const app = express();
  const config = resolveBackendConfig();

  app.set('trust proxy', 1);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        try {
          const normalized = new URL(origin).origin;
          if (config.frontendOrigins.includes(normalized)) {
            callback(null, true);
            return;
          }
        } catch {
          // Malformed origin rejected below
        }
        callback(new Error(`Origin ${origin} is not permitted by CORS policy.`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      const [dbHealth, storageHealth] = await Promise.all([
        getDatabase().healthCheck(),
        getStorage().healthCheck(),
      ]);
      const ok = dbHealth.ok && storageHealth.ok;
      res.status(ok ? 200 : 503).json({
        ok,
        database: dbHealth,
        storage: storageHealth,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Health check failed',
      });
    }
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/documents', createDocumentsRouter());
  app.use('/api/conversations', createConversationsRouter());
  app.use('/api/dashboard', createDashboardRouter());
  app.use('/api/monitor', createMonitorRouter());

  app.use(errorHandler);
  return app;
}
