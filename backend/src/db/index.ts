import { resolveBackendConfig } from '../config.ts';
import { PostgresDatabaseAdapter } from './postgres.ts';
import { SqliteDatabaseAdapter } from './sqlite.ts';
import type { DatabaseAdapter } from './types.ts';

let dbInstance: DatabaseAdapter | null = null;
let initPromise: Promise<DatabaseAdapter> | null = null;

export function getDatabase(): DatabaseAdapter {
  if (dbInstance) return dbInstance;
  const config = resolveBackendConfig();
  if (config.databaseUrl) {
    dbInstance = new PostgresDatabaseAdapter(config.databaseUrl, config.pgSslMode);
  } else {
    dbInstance = new SqliteDatabaseAdapter(config.sqliteDbPath);
  }
  return dbInstance;
}

export async function initDatabase(): Promise<DatabaseAdapter> {
  if (initPromise) return initPromise;
  const adapter = getDatabase();
  initPromise = adapter.init().then(() => adapter);
  return initPromise;
}

export async function closeDatabase(): Promise<void> {
  initPromise = null;
  if (dbInstance) {
    await dbInstance.close();
    dbInstance = null;
  }
}

export type * from './types.ts';
