import crypto from 'node:crypto';
import path from 'node:path';

export interface BackendConfig {
  nodeEnv: string;
  isProduction: boolean;
  isTest: boolean;
  port: number;
  sessionSecret: string;
  frontendOrigins: string[];
  databaseUrl: string | null;
  pgSslMode: string | null;
  supabaseUrl: string | null;
  supabaseServiceRoleKey: string | null;
  supabaseStorageBucket: string | null;
  dataDir: string;
  sqliteDbPath: string;
  localUploadsDir: string;
}

let cachedDevSessionSecret: string | null = null;

function parseOrigins(raw: string | undefined, isProduction: boolean): string[] {
  const candidates = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    candidates.push(appUrl);
  }

  if (!isProduction || candidates.length === 0) {
    const frontendPort = process.env.PORT || '3000';
    candidates.push(
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      `http://localhost:${frontendPort}`,
      `http://127.0.0.1:${frontendPort}`
    );
  }

  const normalized = new Set<string>();
  for (const item of candidates) {
    try {
      normalized.add(new URL(item).origin);
    } catch {
      // Ignore malformed origin strings
    }
  }
  return Array.from(normalized);
}

export function resolveBackendConfig(): BackendConfig {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const isTest = Boolean(process.env.VITEST || nodeEnv === 'test');

  const rawPort = process.env.BACKEND_PORT || process.env.PORT || '4000';
  const port = Number(rawPort) || 4000;

  const rawSecret = process.env.SESSION_SECRET?.trim();
  const isPlaceholderSecret =
    !rawSecret ||
    rawSecret === 'MY_SESSION_SECRET' ||
    rawSecret === 'change-me' ||
    rawSecret.length < 32;

  if (isProduction && isPlaceholderSecret) {
    throw new Error(
      'SESSION_SECRET (at least 32 characters) is required in production and cannot use a placeholder or ephemeral fallback.'
    );
  }

  let sessionSecret = rawSecret ?? '';
  if (!sessionSecret || isPlaceholderSecret) {
    if (!cachedDevSessionSecret) {
      cachedDevSessionSecret = crypto.randomBytes(32).toString('hex');
    }
    sessionSecret = cachedDevSessionSecret;
  }

  const databaseUrl = process.env.DATABASE_URL?.trim() || null;
  if (isProduction && !databaseUrl) {
    throw new Error(
      'DATABASE_URL (PostgreSQL + pgvector) is required in production. SQLite fallback is disabled in production.'
    );
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim() || null;
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || null;
  const supabaseStorageBucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || null;

  const hasAnySupabase = Boolean(supabaseUrl || supabaseServiceRoleKey || supabaseStorageBucket);
  const hasFullSupabase = Boolean(supabaseUrl && supabaseServiceRoleKey && supabaseStorageBucket);

  if (hasAnySupabase && !hasFullSupabase) {
    throw new Error(
      'Incomplete Supabase Storage configuration: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET must all be set together.'
    );
  }

  if (isProduction && !hasFullSupabase) {
    throw new Error(
      'Private object storage (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET) is required in production.'
    );
  }

  const rootDir = process.env.FOLIOBRIEF_DATA_ROOT
    ? path.resolve(process.env.FOLIOBRIEF_DATA_ROOT)
    : findWorkspaceRoot();
  const dataDir = path.resolve(rootDir, 'data');
  const sqliteDbPath = path.resolve(dataDir, 'foliobrief.db');
  const localUploadsDir = path.resolve(dataDir, 'uploads');

  return {
    nodeEnv,
    isProduction,
    isTest,
    port,
    sessionSecret,
    frontendOrigins: parseOrigins(process.env.FRONTEND_ORIGIN, isProduction),
    databaseUrl,
    pgSslMode: process.env.PGSSLMODE?.trim() || null,
    supabaseUrl,
    supabaseServiceRoleKey,
    supabaseStorageBucket,
    dataDir,
    sqliteDbPath,
    localUploadsDir,
  };
}

function findWorkspaceRoot(): string {
  const cwd = process.cwd();
  if (path.basename(cwd) === 'backend') {
    return path.resolve(cwd, '..');
  }
  return cwd;
}
