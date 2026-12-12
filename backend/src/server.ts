import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createApp } from './app.ts';
import { resolveBackendConfig } from './config.ts';
import { closeDatabase, initDatabase } from './db/index.ts';
import { recoverPendingJobs } from './queue.ts';

for (const candidate of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '..', '.env'),
]) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
}

async function startBackend(): Promise<void> {
  const config = resolveBackendConfig();
  await initDatabase();

  const recovered = await recoverPendingJobs();
  if (recovered > 0) {
    console.log(`[queue] recovered ${recovered} interrupted document job(s)`);
  }

  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(
      `[backend] FolioBrief Express API listening on http://0.0.0.0:${config.port} (env=${config.nodeEnv}, db=${config.databaseUrl ? 'postgres' : 'sqlite'}, storage=${config.supabaseUrl ? 'supabase' : 'local'})`
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[backend] received ${signal}, shutting down gracefully...`);
    server.close(() => {
      void closeDatabase().finally(() => {
        process.exit(0);
      });
    });
    server.closeAllConnections?.();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startBackend().catch((err) => {
  console.error('[backend] fatal startup error:', err);
  process.exit(1);
});
