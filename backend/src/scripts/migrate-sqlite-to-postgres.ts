import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import { resolveBackendConfig } from '../config.ts';
import { formatPgVector } from '../db/postgres.ts';
import { SupabaseStorageAdapter } from '../storage/supabase.ts';
import { normalizeSafeExtension } from '../storage/validation.ts';

export interface MigrationCliOptions {
  dryRun: boolean;
  skipStorage: boolean;
  sqlitePath: string;
  uploadsDir: string;
}

export function parseMigrationCliArgs(argv: string[]): MigrationCliOptions {
  const config = resolveBackendConfig();
  let dryRun = false;
  let skipStorage = false;
  let sqlitePath = config.sqliteDbPath;
  let uploadsDir = config.localUploadsDir;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--skip-storage') {
      skipStorage = true;
    } else if (arg === '--sqlite' && argv[i + 1]) {
      sqlitePath = path.resolve(argv[++i]);
    } else if (arg === '--uploads' && argv[i + 1]) {
      uploadsDir = path.resolve(argv[++i]);
    }
  }

  return { dryRun, skipStorage, sqlitePath, uploadsDir };
}

export function parseSqliteJsonArray(raw: string | null | undefined, fallback: unknown[] = []): unknown[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function parseSqliteEmbeddingVector(raw: string | null | undefined): number[] {
  if (!raw) {
    throw new Error('Chunk is missing embedding_json and cannot be migrated to pgvector.');
  }
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new Error('Chunk embedding_json is invalid or empty.');
  }
  return parsed;
}

export function buildMigratedObjectKey(params: {
  userId: string;
  documentId: string;
  versionId: string;
  versionNumber: number;
  filename: string;
}): string {
  const safeUser = params.userId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeDoc = params.documentId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeVer = params.versionId.replace(/[^a-zA-Z0-9_-]/g, '');
  const ext = normalizeSafeExtension(params.filename);
  return `users/${safeUser}/documents/${safeDoc}/v${params.versionNumber}/${safeVer}${ext}`;
}

export interface SqliteVersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  is_active: number;
  filename: string;
  mime_type: string;
  file_size: number;
  file_path: string;
  sha256: string;
  page_count: number;
  chunk_count: number;
  table_count: number;
  doc_type: string | null;
  summary: string | null;
  key_topics_json: string | null;
  suggested_questions_json: string | null;
  status: string;
  processing_stage: string | null;
  progress_pct: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string | null;
}

export function transformDocumentVersionForPostgres(row: SqliteVersionRow, targetFilePath: string) {
  return {
    id: row.id,
    documentId: row.document_id,
    userId: row.user_id,
    versionNumber: Number(row.version_number),
    isActive: Number(row.is_active) === 1,
    filename: row.filename,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    filePath: targetFilePath,
    sha256: row.sha256,
    pageCount: Number(row.page_count ?? 1),
    chunkCount: Number(row.chunk_count ?? 0),
    tableCount: Number(row.table_count ?? 0),
    docType: row.doc_type,
    summary: row.summary,
    keyTopicsJson: JSON.stringify(parseSqliteJsonArray(row.key_topics_json, [])),
    suggestedQuestionsJson: JSON.stringify(parseSqliteJsonArray(row.suggested_questions_json, [])),
    status: row.status,
    processingStage: row.processing_stage || row.status,
    progressPct: Number(row.progress_pct ?? (row.status === 'ready' ? 100 : 0)),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  };
}

export interface SqliteChunkRow {
  id: string;
  version_id: string;
  document_id: string;
  user_id: string;
  chunk_index: number;
  page_start: number;
  page_end: number;
  section_title: string | null;
  chunk_type: string;
  content: string;
  content_sha256: string | null;
  embedding_model: string | null;
  token_estimate: number;
  embedding_json: string;
  created_at: string;
}

export function transformChunkForPostgres(row: SqliteChunkRow) {
  const vec = parseSqliteEmbeddingVector(row.embedding_json);
  return {
    id: row.id,
    versionId: row.version_id,
    documentId: row.document_id,
    userId: row.user_id,
    chunkIndex: Number(row.chunk_index),
    pageStart: Number(row.page_start),
    pageEnd: Number(row.page_end),
    sectionTitle: row.section_title,
    chunkType: row.chunk_type,
    content: row.content,
    contentSha256: row.content_sha256,
    embeddingModel: row.embedding_model,
    tokenEstimate: Number(row.token_estimate),
    embeddingVectorLiteral: formatPgVector(vec),
    createdAt: row.created_at,
  };
}

function resolveLocalSourceFile(rawPath: string, userId: string, uploadsDir: string): string | null {
  if (path.isAbsolute(rawPath) && fs.existsSync(rawPath)) {
    return rawPath;
  }
  const relativeCandidate = path.resolve(uploadsDir, rawPath.replace(/^users\//, ''));
  if (fs.existsSync(relativeCandidate)) {
    return relativeCandidate;
  }
  const basenameCandidate = path.resolve(uploadsDir, userId, path.basename(rawPath));
  if (fs.existsSync(basenameCandidate)) {
    return basenameCandidate;
  }
  return null;
}

export async function runSqliteToPostgresMigration(options: MigrationCliOptions): Promise<void> {
  if (!fs.existsSync(options.sqlitePath)) {
    throw new Error(`Source SQLite database not found at ${options.sqlitePath}`);
  }

  const sqlite = new DatabaseSync(options.sqlitePath, { readOnly: true });
  try {
    const users = sqlite.prepare('SELECT * FROM users').all() as Array<{
      id: string;
      email: string;
      name: string;
      password_hash: string;
      created_at: string;
    }>;
    const documents = sqlite.prepare('SELECT * FROM documents').all() as Array<{
      id: string;
      user_id: string;
      family_key: string;
      title: string;
      created_at: string;
      updated_at: string;
    }>;
    const versions = sqlite.prepare('SELECT * FROM document_versions').all() as unknown as SqliteVersionRow[];
    const chunks = sqlite.prepare('SELECT * FROM chunks').all() as unknown as SqliteChunkRow[];
    const jobs = sqlite.prepare('SELECT * FROM processing_jobs').all() as Array<{
      id: string;
      document_id: string;
      version_id: string;
      user_id: string;
      status: string;
      stage_label: string;
      progress_pct: number;
      attempts: number;
      max_attempts: number;
      total_chunks: number;
      processed_chunks: number;
      embedding_batches: number;
      reused_chunks: number;
      error_category: string | null;
      error_message: string | null;
      next_retry_at: string | null;
      started_at: string | null;
      completed_at: string | null;
      duration_ms: number | null;
      created_at: string;
      updated_at: string;
    }>;
    const conversations = sqlite.prepare('SELECT * FROM conversations').all() as Array<{
      id: string;
      user_id: string;
      title: string;
      scope_document_ids_json: string | null;
      created_at: string;
      updated_at: string;
    }>;
    const messages = sqlite.prepare('SELECT * FROM messages').all() as Array<{
      id: string;
      conversation_id: string;
      user_id: string;
      role: string;
      content: string;
      citations_json: string | null;
      grounding_status: string | null;
      created_at: string;
    }>;

    console.log(
      `[migrate] Source SQLite summary: users=${users.length} documents=${documents.length} versions=${versions.length} chunks=${chunks.length} jobs=${jobs.length} conversations=${conversations.length} messages=${messages.length}`
    );

    if (options.dryRun) {
      // Validate transformations cleanly without modifying Postgres or object storage
      for (const ch of chunks) {
        transformChunkForPostgres(ch);
      }
      for (const v of versions) {
        const key = buildMigratedObjectKey({
          userId: v.user_id,
          documentId: v.document_id,
          versionId: v.id,
          versionNumber: v.version_number,
          filename: v.filename,
        });
        transformDocumentVersionForPostgres(v, key);
      }
      console.log('[migrate] --dry-run succeeded: all rows and vectors validated without modifying data.');
      return;
    }

    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error('DATABASE_URL environment variable is required to migrate into PostgreSQL.');
    }

    const supabaseUrl = process.env.SUPABASE_URL?.trim();
    const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const supabaseStorageBucket = process.env.SUPABASE_STORAGE_BUCKET?.trim();
    const canUploadStorage =
      !options.skipStorage && Boolean(supabaseUrl && supabaseServiceRoleKey && supabaseStorageBucket);

    const storageAdapter = canUploadStorage
      ? new SupabaseStorageAdapter({
          url: supabaseUrl!,
          serviceRoleKey: supabaseServiceRoleKey!,
          bucket: supabaseStorageBucket!,
        })
      : null;

    if (!options.skipStorage && !storageAdapter) {
      throw new Error(
        'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET are required to upload local files (or pass --skip-storage).'
      );
    }

    const schemaSqlPath = path.resolve(path.dirname(path.dirname(new URL(import.meta.url).pathname)), 'db/migrations/001_init.sql');
    const schemaSql = fs.readFileSync(schemaSqlPath, 'utf8');

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(schemaSql);

        for (const u of users) {
          await client.query(
            `INSERT INTO users (id, email, name, password_hash, created_at)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (id) DO NOTHING`,
            [u.id, u.email, u.name, u.password_hash, u.created_at]
          );
        }

        for (const d of documents) {
          await client.query(
            `INSERT INTO documents (id, user_id, family_key, title, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (id) DO NOTHING`,
            [d.id, d.user_id, d.family_key, d.title, d.created_at, d.updated_at]
          );
        }

        const uploadedKeys: Array<{ versionId: string; userId: string; storageKey: string }> = [];
        for (const v of versions) {
          const targetKey = buildMigratedObjectKey({
            userId: v.user_id,
            documentId: v.document_id,
            versionId: v.id,
            versionNumber: v.version_number,
            filename: v.filename,
          });
          const mapped = transformDocumentVersionForPostgres(v, storageAdapter ? targetKey : v.file_path);

          await client.query(
            `INSERT INTO document_versions (
              id, document_id, user_id, version_number, is_active,
              filename, mime_type, file_size, file_path, sha256,
              page_count, chunk_count, table_count, doc_type, summary,
              key_topics_json, suggested_questions_json, status, processing_stage,
              progress_pct, error_message, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17::jsonb, $18, $19, $20, $21, $22, $23)
            ON CONFLICT (id) DO NOTHING`,
            [
              mapped.id,
              mapped.documentId,
              mapped.userId,
              mapped.versionNumber,
              mapped.isActive,
              mapped.filename,
              mapped.mimeType,
              mapped.fileSize,
              mapped.filePath,
              mapped.sha256,
              mapped.pageCount,
              mapped.chunkCount,
              mapped.tableCount,
              mapped.docType,
              mapped.summary,
              mapped.keyTopicsJson,
              mapped.suggestedQuestionsJson,
              mapped.status,
              mapped.processingStage,
              mapped.progressPct,
              mapped.errorMessage,
              mapped.createdAt,
              mapped.updatedAt,
            ]
          );

          if (storageAdapter) {
            const sourceFile = resolveLocalSourceFile(v.file_path, v.user_id, options.uploadsDir);
            if (sourceFile) {
              const body = fs.readFileSync(sourceFile);
              await storageAdapter.putObject({
                userId: v.user_id,
                key: targetKey,
                body,
                contentType: v.mime_type,
              });
              uploadedKeys.push({ versionId: v.id, userId: v.user_id, storageKey: targetKey });
            } else {
              console.warn(`[migrate] Warning: source file not found locally for version ${v.id} (${v.filename})`);
            }
          }
        }

        for (const ch of chunks) {
          const mapped = transformChunkForPostgres(ch);
          await client.query(
            `INSERT INTO chunks (
              id, version_id, document_id, user_id, chunk_index,
              page_start, page_end, section_title, chunk_type,
              content, content_sha256, embedding_model, token_estimate, embedding, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::vector, $15)
            ON CONFLICT (id) DO NOTHING`,
            [
              mapped.id,
              mapped.versionId,
              mapped.documentId,
              mapped.userId,
              mapped.chunkIndex,
              mapped.pageStart,
              mapped.pageEnd,
              mapped.sectionTitle,
              mapped.chunkType,
              mapped.content,
              mapped.contentSha256,
              mapped.embeddingModel,
              mapped.tokenEstimate,
              mapped.embeddingVectorLiteral,
              mapped.createdAt,
            ]
          );
        }

        for (const j of jobs) {
          await client.query(
            `INSERT INTO processing_jobs (
              id, document_id, version_id, user_id, status, stage_label, progress_pct,
              attempts, max_attempts, total_chunks, processed_chunks, embedding_batches,
              reused_chunks, error_category, error_message, next_retry_at,
              started_at, completed_at, duration_ms, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
            ON CONFLICT (id) DO NOTHING`,
            [
              j.id,
              j.document_id,
              j.version_id,
              j.user_id,
              j.status,
              j.stage_label,
              Number(j.progress_pct ?? 0),
              Number(j.attempts ?? 0),
              Number(j.max_attempts ?? 3),
              Number(j.total_chunks ?? 0),
              Number(j.processed_chunks ?? 0),
              Number(j.embedding_batches ?? 0),
              Number(j.reused_chunks ?? 0),
              j.error_category,
              j.error_message,
              j.next_retry_at,
              j.started_at,
              j.completed_at,
              j.duration_ms,
              j.created_at,
              j.updated_at,
            ]
          );
        }

        for (const c of conversations) {
          const scopeArr = c.scope_document_ids_json ? parseSqliteJsonArray(c.scope_document_ids_json, []) : null;
          await client.query(
            `INSERT INTO conversations (id, user_id, title, scope_document_ids_json, created_at, updated_at)
            VALUES ($1, $2, $3, $4::jsonb, $5, $6)
            ON CONFLICT (id) DO NOTHING`,
            [c.id, c.user_id, c.title, scopeArr ? JSON.stringify(scopeArr) : null, c.created_at, c.updated_at]
          );
        }

        for (const m of messages) {
          const citationsArr = m.citations_json ? parseSqliteJsonArray(m.citations_json, []) : null;
          await client.query(
            `INSERT INTO messages (id, conversation_id, user_id, role, content, citations_json, grounding_status, created_at)
            VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
            ON CONFLICT (id) DO NOTHING`,
            [
              m.id,
              m.conversation_id,
              m.user_id,
              m.role,
              m.content,
              citationsArr ? JSON.stringify(citationsArr) : null,
              m.grounding_status,
              m.created_at,
            ]
          );
        }

        await client.query('COMMIT');
        console.log(`[migrate] Migration committed. Files uploaded to Supabase Storage: ${uploadedKeys.length}.`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
    }
  } finally {
    sqlite.close();
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const opts = parseMigrationCliArgs(process.argv.slice(2));
  runSqliteToPostgresMigration(opts).catch((err) => {
    console.error('[migrate] migration failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
