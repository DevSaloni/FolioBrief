import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import type {
  ActiveChunkCandidate,
  ChunkPreviewRecord,
  ClaimedJob,
  CompleteIndexingParams,
  ConversationRecord,
  CreateQueuedVersionParams,
  DashboardPayload,
  DatabaseAdapter,
  DocumentRecord,
  DocumentVersionWithJobRecord,
  JobVersionPayload,
  MarkJobOutcomeParams,
  MessageRecord,
  MonitorDbPayload,
  RecordAskExchangeParams,
  UpdateStageParams,
  UserRecord,
  UserWithHash,
  VersionDetailHeader,
} from './types.ts';

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function toIsoOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toIso(val);
}

function parseJsonArrayStrings(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val.filter((v): v is string => typeof v === 'string');
  }
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseCitationsJson(val: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(val)) {
    return val.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function formatPgVector(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}

export function parsePgVector(val: unknown): number[] | null {
  if (Array.isArray(val)) {
    const nums = val.map(Number);
    return nums.length > 0 && nums.every(Number.isFinite) ? nums : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'number') {
        return parsed as number[];
      }
    } catch {
      return null;
    }
  }
  return null;
}

function resolveSslOption(databaseUrl: string, pgSslMode: string | null): boolean | { rejectUnauthorized: boolean } {
  const mode = (pgSslMode || '').toLowerCase();
  if (mode === 'disable') return false;
  if (mode === 'require' || mode === 'verify-ca' || mode === 'verify-full') {
    return { rejectUnauthorized: mode !== 'require' };
  }
  try {
    const u = new URL(databaseUrl);
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.searchParams.get('sslmode') === 'disable') {
      return false;
    }
    if (u.searchParams.get('sslmode') === 'require' || u.hostname.includes('supabase')) {
      return { rejectUnauthorized: false };
    }
  } catch {
    // Unix socket Cloud SQL paths don't parse as URLs and don't use TLS
    if (databaseUrl.includes('/cloudsql/')) {
      return false;
    }
  }
  return false;
}

export class PostgresDatabaseAdapter implements DatabaseAdapter {
  readonly provider = 'postgres' as const;
  private readonly pool: Pool;
  private initialized = false;

  constructor(databaseUrl: string, pgSslMode: string | null = null) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      ssl: resolveSslOption(databaseUrl, pgSslMode),
      max: Math.max(4, Math.min(20, Number(process.env.PG_POOL_MAX || 10))),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }

  private async withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const migrationPath = path.resolve(__dirname, 'migrations', '001_init.sql');
    const sql = fs.readFileSync(migrationPath, 'utf8');
    await this.withTx(async (client) => {
      await client.query(sql);
    });
    this.initialized = true;
  }

  async close(): Promise<void> {
    await this.pool.end();
    this.initialized = false;
  }

  async healthCheck(): Promise<{ ok: boolean; provider: string; detail?: string }> {
    try {
      await this.pool.query('SELECT 1');
      return { ok: true, provider: 'postgres' };
    } catch (err) {
      return {
        ok: false,
        provider: 'postgres',
        detail: err instanceof Error ? err.message : 'PostgreSQL health check failed',
      };
    }
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const res = await this.pool.query(
      'SELECT id, email, name, created_at FROM users WHERE id = $1 LIMIT 1',
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      createdAt: toIso(row.created_at),
    };
  }

  async findUserByEmail(email: string): Promise<UserWithHash | null> {
    const res = await this.pool.query(
      'SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1 LIMIT 1',
      [email]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      passwordHash: String(row.password_hash),
      createdAt: toIso(row.created_at),
    };
  }

  async createUserWithDefaultConversation(params: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    conversationId: string;
    now: string;
  }): Promise<void> {
    await this.withTx(async (client) => {
      await client.query(
        'INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)',
        [params.id, params.email, params.name, params.passwordHash, params.now]
      );
      await client.query(
        'INSERT INTO conversations (id, user_id, title, scope_document_ids_json, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [params.conversationId, params.id, 'New conversation', null, params.now, params.now]
      );
    });
  }

  async updateUserName(userId: string, name: string): Promise<void> {
    await this.pool.query('UPDATE users SET name = $1 WHERE id = $2', [name, userId]);
  }

  async updateUserPasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, userId]);
  }

  async deleteUser(userId: string): Promise<void> {
    await this.pool.query('DELETE FROM users WHERE id = $1', [userId]);
  }

  async listUserDocumentsWithVersions(userId: string): Promise<{
    documents: DocumentRecord[];
    versions: DocumentVersionWithJobRecord[];
  }> {
    const [docsRes, versionsRes] = await Promise.all([
      this.pool.query(
        'SELECT id, family_key, title, created_at, updated_at FROM documents WHERE user_id = $1 ORDER BY updated_at DESC',
        [userId]
      ),
      this.pool.query(
        `SELECT dv.id, dv.document_id, dv.version_number, dv.is_active, dv.filename, dv.mime_type, dv.file_size,
          dv.page_count, dv.chunk_count, dv.table_count, dv.doc_type, dv.summary, dv.key_topics_json,
          dv.suggested_questions_json, dv.status, dv.processing_stage, dv.progress_pct,
          dv.error_message, dv.created_at, COALESCE(dv.updated_at, dv.created_at) AS updated_at,
          pj.id AS job_id, pj.stage_label, pj.attempts, pj.max_attempts,
          pj.total_chunks, pj.processed_chunks, pj.embedding_batches, pj.reused_chunks,
          pj.error_category, pj.next_retry_at, pj.duration_ms
        FROM document_versions dv
        LEFT JOIN processing_jobs pj ON pj.version_id = dv.id AND pj.user_id = dv.user_id
        WHERE dv.user_id = $1
        ORDER BY dv.version_number DESC`,
        [userId]
      ),
    ]);

    return {
      documents: docsRes.rows.map((d) => ({
        id: String(d.id),
        familyKey: String(d.family_key),
        title: String(d.title),
        createdAt: toIso(d.created_at),
        updatedAt: toIso(d.updated_at),
      })),
      versions: versionsRes.rows.map((v) => ({
        id: String(v.id),
        documentId: String(v.document_id),
        versionNumber: Number(v.version_number),
        isActive: Boolean(v.is_active),
        filename: String(v.filename),
        mimeType: String(v.mime_type),
        fileSize: Number(v.file_size),
        pageCount: Number(v.page_count),
        chunkCount: Number(v.chunk_count),
        tableCount: Number(v.table_count),
        docType: v.doc_type ? String(v.doc_type) : 'Document',
        summary: v.summary ? String(v.summary) : '',
        keyTopics: parseJsonArrayStrings(v.key_topics_json),
        suggestedQuestions: parseJsonArrayStrings(v.suggested_questions_json),
        status: String(v.status),
        processingStage: v.processing_stage ? String(v.processing_stage) : String(v.status),
        progressPct: Number(v.progress_pct ?? (v.status === 'ready' ? 100 : 0)),
        errorMessage: v.error_message ? String(v.error_message) : null,
        createdAt: toIso(v.created_at),
        updatedAt: toIso(v.updated_at),
        jobId: v.job_id ? String(v.job_id) : null,
        stageLabel: v.stage_label ? String(v.stage_label) : null,
        attempts: Number(v.attempts ?? 0),
        maxAttempts: Number(v.max_attempts ?? 3),
        totalChunks: Number(v.total_chunks ?? v.chunk_count ?? 0),
        processedChunks: Number(v.processed_chunks ?? v.chunk_count ?? 0),
        embeddingBatches: Number(v.embedding_batches ?? 0),
        reusedChunks: Number(v.reused_chunks ?? 0),
        errorCategory: v.error_category ? String(v.error_category) : null,
        nextRetryAt: toIsoOrNull(v.next_retry_at),
        durationMs: v.duration_ms !== null && v.duration_ms !== undefined ? Number(v.duration_ms) : null,
      })),
    };
  }

  async findDocumentByIdForUser(
    documentId: string,
    userId: string
  ): Promise<{ id: string; title: string } | null> {
    const res = await this.pool.query(
      'SELECT id, title FROM documents WHERE id = $1 AND user_id = $2 LIMIT 1',
      [documentId, userId]
    );
    const row = res.rows[0];
    return row ? { id: String(row.id), title: String(row.title) } : null;
  }

  async findDocumentByFamilyKeyForUser(
    familyKey: string,
    userId: string
  ): Promise<{ id: string; title: string } | null> {
    const res = await this.pool.query(
      'SELECT id, title FROM documents WHERE user_id = $1 AND family_key = $2 LIMIT 1',
      [userId, familyKey]
    );
    const row = res.rows[0];
    return row ? { id: String(row.id), title: String(row.title) } : null;
  }

  async findInFlightSameHashVersion(
    documentId: string,
    userId: string,
    sha256: string
  ): Promise<{ versionId: string; versionNumber: number; jobId: string } | null> {
    const res = await this.pool.query(
      `SELECT dv.id AS version_id, dv.version_number, pj.id AS job_id
      FROM document_versions dv
      INNER JOIN processing_jobs pj ON pj.version_id = dv.id
      WHERE dv.document_id = $1 AND dv.user_id = $2 AND dv.sha256 = $3
        AND pj.status IN ('queued', 'extracting', 'chunking', 'embedding', 'indexing')
      LIMIT 1`,
      [documentId, userId, sha256]
    );
    const row = res.rows[0];
    return row
      ? {
          versionId: String(row.version_id),
          versionNumber: Number(row.version_number),
          jobId: String(row.job_id),
        }
      : null;
  }

  async findReadyActiveSameHashVersion(
    documentId: string,
    userId: string,
    sha256: string
  ): Promise<{ versionId: string; versionNumber: number } | null> {
    const res = await this.pool.query(
      `SELECT id, version_number FROM document_versions
      WHERE document_id = $1 AND user_id = $2 AND sha256 = $3 AND status = 'ready' AND is_active = TRUE
      LIMIT 1`,
      [documentId, userId, sha256]
    );
    const row = res.rows[0];
    return row ? { versionId: String(row.id), versionNumber: Number(row.version_number) } : null;
  }

  async getNextVersionNumber(documentId: string, userId: string): Promise<number> {
    const res = await this.pool.query(
      'SELECT MAX(version_number) AS max_ver FROM document_versions WHERE document_id = $1 AND user_id = $2',
      [documentId, userId]
    );
    const maxVer = res.rows[0]?.max_ver;
    return maxVer !== null && maxVer !== undefined ? Number(maxVer) + 1 : 1;
  }

  async createQueuedVersionAndJob(params: CreateQueuedVersionParams): Promise<void> {
    await this.withTx(async (client) => {
      if (params.isNewDocument) {
        await client.query(
          'INSERT INTO documents (id, user_id, family_key, title, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)',
          [params.documentId, params.userId, params.familyKey, params.title, params.now, params.now]
        );
      } else {
        await client.query('UPDATE documents SET updated_at = $1 WHERE id = $2 AND user_id = $3', [
          params.now,
          params.documentId,
          params.userId,
        ]);
      }

      await client.query(
        `INSERT INTO document_versions (
          id, document_id, user_id, version_number, is_active,
          filename, mime_type, file_size, file_path, sha256,
          page_count, chunk_count, table_count,
          doc_type, summary, key_topics_json, suggested_questions_json,
          status, processing_stage, progress_pct, error_message, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, FALSE, $5, $6, $7, $8, $9, 1, 0, 0, 'Document', 'Queued for text extraction and indexing.', '[]'::jsonb, '[]'::jsonb, 'queued', 'queued', 0, NULL, $10, $11)`,
        [
          params.versionId,
          params.documentId,
          params.userId,
          params.versionNumber,
          params.filename,
          params.mimeType,
          params.fileSize,
          params.filePath,
          params.sha256,
          params.now,
          params.now,
        ]
      );

      await client.query(
        `INSERT INTO processing_jobs (
          id, document_id, version_id, user_id, status, stage_label, progress_pct,
          attempts, max_attempts, total_chunks, processed_chunks, embedding_batches, reused_chunks,
          created_at, updated_at
        ) VALUES ($1, $2, $3, $4, 'queued', 'Queued for processing', 0, 0, 3, 0, 0, 0, 0, $5, $6)`,
        [params.jobId, params.documentId, params.versionId, params.userId, params.now, params.now]
      );
    });
  }

  async getDocumentVersionForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<VersionDetailHeader | null> {
    const res = await this.pool.query(
      `SELECT dv.id, dv.version_number, dv.is_active, dv.filename, d.title
      FROM document_versions dv
      INNER JOIN documents d ON dv.document_id = d.id
      WHERE dv.id = $1 AND dv.document_id = $2 AND dv.user_id = $3 AND d.user_id = $3
      LIMIT 1`,
      [versionId, documentId, userId]
    );
    const row = res.rows[0];
    return row
      ? {
          id: String(row.id),
          versionNumber: Number(row.version_number),
          isActive: Boolean(row.is_active),
          filename: String(row.filename),
          title: String(row.title),
        }
      : null;
  }

  async getVersionFileRecordForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<{ filename: string; mimeType: string; filePath: string } | null> {
    const res = await this.pool.query(
      'SELECT filename, mime_type, file_path FROM document_versions WHERE id = $1 AND document_id = $2 AND user_id = $3 LIMIT 1',
      [versionId, documentId, userId]
    );
    const row = res.rows[0];
    return row
      ? {
          filename: String(row.filename),
          mimeType: String(row.mime_type),
          filePath: String(row.file_path),
        }
      : null;
  }

  async getVersionChunksForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<ChunkPreviewRecord[]> {
    const res = await this.pool.query(
      `SELECT id, chunk_index, page_start, page_end, section_title, chunk_type, content, token_estimate
      FROM chunks
      WHERE version_id = $1 AND document_id = $2 AND user_id = $3
      ORDER BY chunk_index ASC`,
      [versionId, documentId, userId]
    );
    return res.rows.map((c) => ({
      id: String(c.id),
      chunkIndex: Number(c.chunk_index),
      pageStart: Number(c.page_start),
      pageEnd: Number(c.page_end),
      sectionTitle: c.section_title ? String(c.section_title) : null,
      chunkType: String(c.chunk_type),
      content: String(c.content),
      tokenEstimate: Number(c.token_estimate),
    }));
  }

  async getVersionStatus(
    versionId: string
  ): Promise<{ status: string; processingStage: string; errorMessage: string | null } | null> {
    const res = await this.pool.query(
      'SELECT status, processing_stage, error_message FROM document_versions WHERE id = $1 LIMIT 1',
      [versionId]
    );
    const row = res.rows[0];
    return row
      ? {
          status: String(row.status),
          processingStage: String(row.processing_stage),
          errorMessage: row.error_message ? String(row.error_message) : null,
        }
      : null;
  }

  async activateDocumentVersion(
    userId: string,
    documentId: string,
    versionId: string,
    now: string
  ): Promise<boolean> {
    return await this.withTx(async (client) => {
      const check = await client.query(
        'SELECT id, status FROM document_versions WHERE id = $1 AND document_id = $2 AND user_id = $3 LIMIT 1',
        [versionId, documentId, userId]
      );
      const row = check.rows[0];
      if (!row || row.status !== 'ready') return false;

      await client.query(
        'UPDATE document_versions SET is_active = FALSE, updated_at = $1 WHERE document_id = $2 AND user_id = $3',
        [now, documentId, userId]
      );
      await client.query(
        'UPDATE document_versions SET is_active = TRUE, updated_at = $1 WHERE id = $2 AND document_id = $3 AND user_id = $4',
        [now, versionId, documentId, userId]
      );
      await client.query('UPDATE documents SET updated_at = $1 WHERE id = $2 AND user_id = $3', [
        now,
        documentId,
        userId,
      ]);
      return true;
    });
  }

  async hardDeleteDocument(
    userId: string,
    documentId: string
  ): Promise<{ deleted: boolean; fileKeys: string[]; chunksPurged: number }> {
    return await this.withTx(async (client) => {
      const versionsRes = await client.query(
        'SELECT id, file_path FROM document_versions WHERE document_id = $1 AND user_id = $2',
        [documentId, userId]
      );
      const fileKeys = versionsRes.rows.map((r) => String(r.file_path));

      if (versionsRes.rows.length === 0) {
        const docCheck = await client.query(
          'SELECT id FROM documents WHERE id = $1 AND user_id = $2 LIMIT 1',
          [documentId, userId]
        );
        if (docCheck.rows.length === 0) {
          return { deleted: false, fileKeys: [], chunksPurged: 0 };
        }
      }

      const cntRes = await client.query(
        'SELECT COUNT(*) AS cnt FROM chunks WHERE document_id = $1 AND user_id = $2',
        [documentId, userId]
      );
      const chunksPurged = Number(cntRes.rows[0]?.cnt ?? 0);

      await client.query('DELETE FROM processing_jobs WHERE document_id = $1 AND user_id = $2', [
        documentId,
        userId,
      ]);
      await client.query('DELETE FROM chunks WHERE document_id = $1 AND user_id = $2', [
        documentId,
        userId,
      ]);
      await client.query('DELETE FROM document_versions WHERE document_id = $1 AND user_id = $2', [
        documentId,
        userId,
      ]);
      await client.query('DELETE FROM documents WHERE id = $1 AND user_id = $2', [documentId, userId]);

      return { deleted: true, fileKeys, chunksPurged };
    });
  }

  async hardDeleteVersion(
    userId: string,
    documentId: string,
    versionId: string
  ): Promise<{ deleted: boolean; documentDeleted: boolean; fileKeys: string[]; chunksPurged: number }> {
    const versionCountRes = await this.pool.query(
      'SELECT COUNT(*) AS cnt FROM document_versions WHERE document_id = $1 AND user_id = $2',
      [documentId, userId]
    );
    const totalVersions = Number(versionCountRes.rows[0]?.cnt ?? 0);

    if (totalVersions <= 1) {
      const check = await this.pool.query(
        'SELECT id FROM document_versions WHERE id = $1 AND document_id = $2 AND user_id = $3 LIMIT 1',
        [versionId, documentId, userId]
      );
      if (check.rows.length === 0) {
        return { deleted: false, documentDeleted: false, fileKeys: [], chunksPurged: 0 };
      }
      const full = await this.hardDeleteDocument(userId, documentId);
      return {
        deleted: full.deleted,
        documentDeleted: true,
        fileKeys: full.fileKeys,
        chunksPurged: full.chunksPurged,
      };
    }

    return await this.withTx(async (client) => {
      const verRes = await client.query(
        'SELECT id, is_active, file_path FROM document_versions WHERE id = $1 AND document_id = $2 AND user_id = $3 LIMIT 1',
        [versionId, documentId, userId]
      );
      const ver = verRes.rows[0];
      if (!ver) {
        return { deleted: false, documentDeleted: false, fileKeys: [], chunksPurged: 0 };
      }

      const cntRes = await client.query(
        'SELECT COUNT(*) AS cnt FROM chunks WHERE version_id = $1 AND user_id = $2',
        [versionId, userId]
      );
      const chunksPurged = Number(cntRes.rows[0]?.cnt ?? 0);

      await client.query('DELETE FROM processing_jobs WHERE version_id = $1 AND user_id = $2', [
        versionId,
        userId,
      ]);
      await client.query('DELETE FROM chunks WHERE version_id = $1 AND user_id = $2', [
        versionId,
        userId,
      ]);
      await client.query('DELETE FROM document_versions WHERE id = $1 AND user_id = $2', [
        versionId,
        userId,
      ]);

      if (ver.is_active) {
        const nextReady = await client.query(
          `SELECT id FROM document_versions
          WHERE document_id = $1 AND user_id = $2 AND status = 'ready'
          ORDER BY version_number DESC LIMIT 1`,
          [documentId, userId]
        );
        if (nextReady.rows[0]) {
          await client.query(
            'UPDATE document_versions SET is_active = TRUE WHERE id = $1 AND user_id = $2',
            [nextReady.rows[0].id, userId]
          );
        }
      }

      return {
        deleted: true,
        documentDeleted: false,
        fileKeys: [String(ver.file_path)],
        chunksPurged,
      };
    });
  }

  async recordPendingStorageDeletion(
    userId: string,
    storageKey: string,
    errorMessage: string,
    now: string
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO pending_storage_deletions (id, user_id, storage_key, last_error, attempts, created_at, updated_at)
      VALUES ($1, $2, $3, $4, 1, $5, $5)`,
      [crypto.randomUUID(), userId, storageKey, errorMessage, now]
    );
  }

  async listPendingStorageDeletions(
    limit = 25
  ): Promise<Array<{ id: string; userId: string; storageKey: string }>> {
    const res = await this.pool.query(
      'SELECT id, user_id, storage_key FROM pending_storage_deletions ORDER BY created_at ASC LIMIT $1',
      [limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      storageKey: String(r.storage_key),
    }));
  }

  async removePendingStorageDeletion(id: string): Promise<void> {
    await this.pool.query('DELETE FROM pending_storage_deletions WHERE id = $1', [id]);
  }

  async claimNextQueuedJob(
    inFlightVersionIds: Set<string>,
    nowIso: string
  ): Promise<{ job: ClaimedJob | null; nextScheduledRetryAt: string | null }> {
    return await this.withTx(async (client) => {
      const excluded = Array.from(inFlightVersionIds);
      const query =
        excluded.length > 0
          ? `SELECT id, document_id, version_id, user_id, attempts, max_attempts
            FROM processing_jobs
            WHERE status = 'queued' AND (next_retry_at IS NULL OR next_retry_at <= $1)
              AND NOT (version_id = ANY($2::text[]))
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1`
          : `SELECT id, document_id, version_id, user_id, attempts, max_attempts
            FROM processing_jobs
            WHERE status = 'queued' AND (next_retry_at IS NULL OR next_retry_at <= $1)
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1`;

      const res = await client.query(query, excluded.length > 0 ? [nowIso, excluded] : [nowIso]);
      const candidate = res.rows[0];

      if (candidate) {
        const claimed = await client.query(
          `UPDATE processing_jobs
          SET status = 'extracting',
            stage_label = 'Starting worker',
            attempts = attempts + 1,
            started_at = COALESCE(started_at, $1),
            next_retry_at = NULL,
            updated_at = $1
          WHERE id = $2 AND status = 'queued'
          RETURNING id, document_id, version_id, user_id, attempts, max_attempts`,
          [nowIso, candidate.id]
        );
        const row = claimed.rows[0];
        if (row) {
          return {
            job: {
              id: String(row.id),
              documentId: String(row.document_id),
              versionId: String(row.version_id),
              userId: String(row.user_id),
              attempts: Number(row.attempts),
              maxAttempts: Number(row.max_attempts),
            },
            nextScheduledRetryAt: null,
          };
        }
      }

      const nextRetryRes = await client.query(
        `SELECT next_retry_at FROM processing_jobs
        WHERE status = 'queued' AND next_retry_at > $1
        ORDER BY next_retry_at ASC LIMIT 1`,
        [nowIso]
      );
      return {
        job: null,
        nextScheduledRetryAt: toIsoOrNull(nextRetryRes.rows[0]?.next_retry_at),
      };
    });
  }

  async hasReadyOrUpcomingQueuedJob(
    nowIso: string
  ): Promise<{ hasReady: boolean; nextScheduledRetryAt: string | null }> {
    const readyRes = await this.pool.query(
      `SELECT 1 FROM processing_jobs
      WHERE status = 'queued' AND (next_retry_at IS NULL OR next_retry_at <= $1)
      LIMIT 1`,
      [nowIso]
    );
    if (readyRes.rows.length > 0) {
      return { hasReady: true, nextScheduledRetryAt: null };
    }
    const delayedRes = await this.pool.query(
      `SELECT next_retry_at FROM processing_jobs
      WHERE status = 'queued' AND next_retry_at IS NOT NULL
      ORDER BY next_retry_at ASC LIMIT 1`
    );
    return {
      hasReady: false,
      nextScheduledRetryAt: toIsoOrNull(delayedRes.rows[0]?.next_retry_at),
    };
  }

  async getJobWithVersion(jobId: string): Promise<JobVersionPayload | null> {
    const res = await this.pool.query(
      `SELECT pj.id, pj.document_id, pj.version_id, pj.user_id,
        dv.filename, dv.mime_type, dv.file_path, dv.version_number
      FROM processing_jobs pj
      INNER JOIN document_versions dv ON pj.version_id = dv.id
      WHERE pj.id = $1 LIMIT 1`,
      [jobId]
    );
    const row = res.rows[0];
    return row
      ? {
          id: String(row.id),
          documentId: String(row.document_id),
          versionId: String(row.version_id),
          userId: String(row.user_id),
          filename: String(row.filename),
          mimeType: String(row.mime_type),
          filePath: String(row.file_path),
          versionNumber: Number(row.version_number),
        }
      : null;
  }

  async updateProcessingStage(params: UpdateStageParams): Promise<void> {
    await this.pool.query(
      `UPDATE document_versions
      SET status = $1, processing_stage = $2, progress_pct = $3, updated_at = $4
      WHERE id = $5 AND user_id = $6`,
      [params.versionStatus, params.stage, params.progressPct, params.now, params.versionId, params.userId]
    );

    const extra = params.extraJobFields ?? {};
    await this.pool.query(
      `UPDATE processing_jobs
      SET status = $1,
        stage_label = $2,
        progress_pct = $3,
        total_chunks = COALESCE($4, total_chunks),
        processed_chunks = COALESCE($5, processed_chunks),
        embedding_batches = COALESCE($6, embedding_batches),
        reused_chunks = COALESCE($7, reused_chunks),
        updated_at = $8
      WHERE id = $9 AND user_id = $10`,
      [
        params.jobStatus,
        params.stageLabel,
        params.progressPct,
        typeof extra.totalChunks === 'number' ? extra.totalChunks : null,
        typeof extra.processedChunks === 'number' ? extra.processedChunks : null,
        typeof extra.embeddingBatches === 'number' ? extra.embeddingBatches : null,
        typeof extra.reusedChunks === 'number' ? extra.reusedChunks : null,
        params.now,
        params.jobId,
        params.userId,
      ]
    );
  }

  async updateVersionDocumentStats(params: {
    versionId: string;
    userId: string;
    pageCount: number;
    tableCount: number;
    now: string;
  }): Promise<void> {
    await this.pool.query(
      'UPDATE document_versions SET page_count = $1, table_count = $2, updated_at = $3 WHERE id = $4 AND user_id = $5',
      [params.pageCount, params.tableCount, params.now, params.versionId, params.userId]
    );
  }

  async lookupUserCachedEmbeddings(
    userId: string,
    embeddingModel: string,
    hashes: string[]
  ): Promise<Map<string, number[]>> {
    const result = new Map<string, number[]>();
    const unique = Array.from(new Set(hashes));
    if (unique.length === 0) return result;

    const res = await this.pool.query(
      `SELECT DISTINCT ON (content_sha256) content_sha256, embedding::text AS embedding_text
      FROM chunks
      WHERE user_id = $1 AND embedding_model = $2 AND content_sha256 = ANY($3::text[])`,
      [userId, embeddingModel, unique]
    );

    for (const row of res.rows) {
      if (!row.content_sha256) continue;
      const vec = parsePgVector(row.embedding_text);
      if (vec) {
        result.set(String(row.content_sha256), vec);
      }
    }
    return result;
  }

  async completeVersionIndexing(params: CompleteIndexingParams): Promise<void> {
    await this.withTx(async (client) => {
      const stillExists = await client.query(
        'SELECT id FROM document_versions WHERE id = $1 AND document_id = $2 AND user_id = $3 LIMIT 1',
        [params.versionId, params.documentId, params.userId]
      );
      if (stillExists.rows.length === 0) {
        return;
      }

      await client.query('DELETE FROM chunks WHERE version_id = $1 AND user_id = $2', [
        params.versionId,
        params.userId,
      ]);

      for (const ch of params.chunks) {
        await client.query(
          `INSERT INTO chunks (
            id, version_id, document_id, user_id, chunk_index,
            page_start, page_end, section_title, chunk_type,
            content, content_sha256, embedding_model, token_estimate, embedding, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::vector, $15)`,
          [
            ch.id,
            params.versionId,
            params.documentId,
            params.userId,
            ch.chunkIndex,
            ch.pageStart,
            ch.pageEnd,
            ch.sectionTitle,
            ch.chunkType,
            ch.content,
            ch.contentSha256,
            ch.embeddingModel,
            ch.tokenEstimate,
            formatPgVector(ch.embedding),
            params.completedAt,
          ]
        );
      }

      await client.query(
        'UPDATE document_versions SET is_active = FALSE, updated_at = $1 WHERE document_id = $2 AND user_id = $3 AND id != $4',
        [params.completedAt, params.documentId, params.userId, params.versionId]
      );

      await client.query(
        `UPDATE document_versions
        SET is_active = TRUE,
          page_count = $1,
          chunk_count = $2,
          table_count = $3,
          doc_type = $4,
          summary = $5,
          key_topics_json = $6::jsonb,
          suggested_questions_json = $7::jsonb,
          status = 'ready',
          processing_stage = 'ready',
          progress_pct = 100,
          error_message = NULL,
          updated_at = $8
        WHERE id = $9 AND user_id = $10`,
        [
          params.pageCount,
          params.chunks.length,
          params.tableCount,
          params.docType,
          params.summary,
          JSON.stringify(params.keyTopics),
          JSON.stringify(params.suggestedQuestions),
          params.completedAt,
          params.versionId,
          params.userId,
        ]
      );

      await client.query('UPDATE documents SET updated_at = $1 WHERE id = $2 AND user_id = $3', [
        params.completedAt,
        params.documentId,
        params.userId,
      ]);

      await client.query(
        `UPDATE processing_jobs
        SET status = 'completed',
          stage_label = 'Ready',
          progress_pct = 100,
          total_chunks = $1,
          processed_chunks = $2,
          reused_chunks = $3,
          error_category = NULL,
          error_message = NULL,
          next_retry_at = NULL,
          completed_at = $4,
          duration_ms = $5,
          updated_at = $4
        WHERE id = $6 AND user_id = $7`,
        [
          params.chunks.length,
          params.chunks.length,
          params.reusedCount,
          params.completedAt,
          params.durationMs,
          params.jobId,
          params.userId,
        ]
      );
    });
  }

  async deleteChunksForVersion(versionId: string, userId: string): Promise<void> {
    await this.pool.query('DELETE FROM chunks WHERE version_id = $1 AND user_id = $2', [
      versionId,
      userId,
    ]);
  }

  async markJobOutcome(params: MarkJobOutcomeParams): Promise<void> {
    await this.withTx(async (client) => {
      await client.query(
        `UPDATE processing_jobs
        SET status = $1,
          stage_label = $2,
          error_category = $3,
          error_message = $4,
          next_retry_at = $5,
          updated_at = $6
        WHERE id = $7 AND user_id = $8`,
        [
          params.jobStatus,
          params.stageLabel,
          params.errorCategory,
          params.errorMessage,
          params.nextRetryAt,
          params.now,
          params.jobId,
          params.userId,
        ]
      );

      await client.query(
        `UPDATE document_versions
        SET status = $1,
          processing_stage = $1,
          error_message = $2,
          updated_at = $3
        WHERE id = $4 AND user_id = $5`,
        [params.versionStatus, params.errorMessage, params.now, params.versionId, params.userId]
      );
    });
  }

  async retryDocumentJob(
    userId: string,
    documentId: string,
    versionId: string,
    nowIso: string
  ): Promise<boolean> {
    return await this.withTx(async (client) => {
      const check = await client.query(
        `SELECT pj.id, pj.status
        FROM processing_jobs pj
        INNER JOIN document_versions dv ON pj.version_id = dv.id
        WHERE pj.version_id = $1 AND pj.document_id = $2 AND pj.user_id = $3
        LIMIT 1`,
        [versionId, documentId, userId]
      );
      const row = check.rows[0];
      if (!row || !['failed', 'waiting_quota', 'queued'].includes(String(row.status))) {
        return false;
      }

      await client.query('DELETE FROM chunks WHERE version_id = $1 AND user_id = $2', [
        versionId,
        userId,
      ]);

      await client.query(
        `UPDATE processing_jobs
        SET status = 'queued',
          stage_label = 'Queued for retry',
          progress_pct = 0,
          attempts = 0,
          error_category = NULL,
          error_message = NULL,
          next_retry_at = NULL,
          updated_at = $1
        WHERE id = $2 AND user_id = $3`,
        [nowIso, row.id, userId]
      );

      await client.query(
        `UPDATE document_versions
        SET status = 'queued',
          processing_stage = 'queued',
          progress_pct = 0,
          error_message = NULL,
          updated_at = $1
        WHERE id = $2 AND user_id = $3`,
        [nowIso, versionId, userId]
      );
      return true;
    });
  }

  async recoverPendingJobs(nowIso: string): Promise<{ recoveredCount: number; totalQueued: number }> {
    const recoveredCount = await this.withTx(async (client) => {
      const interrupted = await client.query(
        `SELECT id, version_id, user_id
        FROM processing_jobs
        WHERE status IN ('extracting', 'chunking', 'embedding', 'indexing')`
      );
      for (const job of interrupted.rows) {
        await client.query('DELETE FROM chunks WHERE version_id = $1 AND user_id = $2', [
          job.version_id,
          job.user_id,
        ]);
        await client.query(
          `UPDATE processing_jobs
          SET status = 'queued',
            stage_label = 'Recovered after server restart',
            progress_pct = 0,
            next_retry_at = NULL,
            updated_at = $1
          WHERE id = $2`,
          [nowIso, job.id]
        );
        await client.query(
          `UPDATE document_versions
          SET status = 'queued',
            processing_stage = 'queued',
            progress_pct = 0,
            updated_at = $1
          WHERE id = $2`,
          [nowIso, job.version_id]
        );
      }
      return interrupted.rows.length;
    });

    const cntRes = await this.pool.query(
      "SELECT COUNT(*) AS cnt FROM processing_jobs WHERE status = 'queued'"
    );
    return {
      recoveredCount,
      totalQueued: Number(cntRes.rows[0]?.cnt ?? 0),
    };
  }

  async searchActiveChunksHybrid(params: {
    userId: string;
    embeddingModel: string;
    queryVector: number[];
    scopeDocumentIds?: string[];
  }): Promise<ActiveChunkCandidate[]> {
    const queryVecLit = formatPgVector(params.queryVector);
    const hasScope = Boolean(params.scopeDocumentIds && params.scopeDocumentIds.length > 0);

    const sql = `SELECT
        c.id, c.version_id, c.document_id, d.title AS document_title,
        dv.version_number, c.page_start, c.page_end, c.section_title,
        c.chunk_type, c.content, c.embedding_model,
        CASE
          WHEN (c.embedding_model IS NULL OR c.embedding_model = $2)
           AND vector_dims(c.embedding) = vector_dims($1::vector)
          THEN 1 - (c.embedding <=> $1::vector)
          ELSE 0
        END AS semantic_score
      FROM chunks c
      INNER JOIN document_versions dv ON c.version_id = dv.id
      INNER JOIN documents d ON c.document_id = d.id
      WHERE c.user_id = $3 AND dv.user_id = $3 AND d.user_id = $3
        AND dv.is_active = TRUE AND dv.status = 'ready'
        ${hasScope ? 'AND c.document_id = ANY($4::text[])' : ''}
      ORDER BY semantic_score DESC`;

    const args = hasScope
      ? [queryVecLit, params.embeddingModel, params.userId, params.scopeDocumentIds]
      : [queryVecLit, params.embeddingModel, params.userId];

    const res = await this.pool.query(sql, args);
    return res.rows.map((r) => ({
      id: String(r.id),
      versionId: String(r.version_id),
      documentId: String(r.document_id),
      documentTitle: String(r.document_title),
      versionNumber: Number(r.version_number),
      pageStart: Number(r.page_start),
      pageEnd: Number(r.page_end),
      sectionTitle: r.section_title ? String(r.section_title) : null,
      chunkType: String(r.chunk_type),
      content: String(r.content),
      embeddingModel: r.embedding_model ? String(r.embedding_model) : null,
      embedding: null,
      semanticScore: Number.isFinite(Number(r.semantic_score)) ? Number(r.semantic_score) : 0,
    }));
  }

  async listConversations(userId: string): Promise<ConversationRecord[]> {
    const res = await this.pool.query(
      `SELECT c.id, c.title, c.scope_document_ids_json, c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
        (
          SELECT m.content
          FROM messages m
          WHERE m.conversation_id = c.id AND m.role = 'user'
          ORDER BY m.created_at ASC
          LIMIT 1
        ) AS first_user_message
      FROM conversations c
      WHERE c.user_id = $1
      ORDER BY c.updated_at DESC`,
      [userId]
    );
    return res.rows.map((c) => ({
      id: String(c.id),
      title: String(c.title),
      scopeDocumentIds: parseJsonArrayStrings(c.scope_document_ids_json),
      messageCount: Number(c.message_count ?? 0),
      createdAt: toIso(c.created_at),
      updatedAt: toIso(c.updated_at),
      firstUserMessage: c.first_user_message ? String(c.first_user_message) : null,
    }));
  }

  async updateConversationTitle(convId: string, userId: string, title: string): Promise<void> {
    await this.pool.query('UPDATE conversations SET title = $1 WHERE id = $2 AND user_id = $3', [
      title,
      convId,
      userId,
    ]);
  }

  async createConversation(params: {
    id: string;
    userId: string;
    title: string;
    scopeDocumentIds: string[];
    now: string;
  }): Promise<ConversationRecord> {
    await this.pool.query(
      'INSERT INTO conversations (id, user_id, title, scope_document_ids_json, created_at, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5, $6)',
      [
        params.id,
        params.userId,
        params.title,
        params.scopeDocumentIds.length > 0 ? JSON.stringify(params.scopeDocumentIds) : null,
        params.now,
        params.now,
      ]
    );
    return {
      id: params.id,
      title: params.title,
      scopeDocumentIds: params.scopeDocumentIds,
      messageCount: 0,
      createdAt: params.now,
      updatedAt: params.now,
    };
  }

  async findConversationForUser(convId: string, userId: string): Promise<ConversationRecord | null> {
    const res = await this.pool.query(
      'SELECT id, title, scope_document_ids_json, created_at, updated_at FROM conversations WHERE id = $1 AND user_id = $2 LIMIT 1',
      [convId, userId]
    );
    const row = res.rows[0];
    return row
      ? {
          id: String(row.id),
          title: String(row.title),
          scopeDocumentIds: parseJsonArrayStrings(row.scope_document_ids_json),
          messageCount: 0,
          createdAt: toIso(row.created_at),
          updatedAt: toIso(row.updated_at),
        }
      : null;
  }

  async updateConversation(params: {
    convId: string;
    userId: string;
    title: string;
    scopeDocumentIds: string[];
    now: string;
  }): Promise<void> {
    await this.pool.query(
      'UPDATE conversations SET title = $1, scope_document_ids_json = $2::jsonb, updated_at = $3 WHERE id = $4 AND user_id = $5',
      [
        params.title,
        params.scopeDocumentIds.length > 0 ? JSON.stringify(params.scopeDocumentIds) : null,
        params.now,
        params.convId,
        params.userId,
      ]
    );
  }

  async deleteConversation(convId: string, userId: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM conversations WHERE id = $1 AND user_id = $2', [
      convId,
      userId,
    ]);
    return (res.rowCount ?? 0) > 0;
  }

  async filterOwnedDocumentIds(userId: string, docIds: string[]): Promise<string[]> {
    if (docIds.length === 0) return [];
    const res = await this.pool.query(
      'SELECT id FROM documents WHERE user_id = $1 AND id = ANY($2::text[])',
      [userId, docIds]
    );
    const owned = new Set(res.rows.map((r) => String(r.id)));
    return docIds.filter((id) => owned.has(id));
  }

  async listExistingDocumentIds(userId: string): Promise<Set<string>> {
    const res = await this.pool.query('SELECT id FROM documents WHERE user_id = $1', [userId]);
    return new Set(res.rows.map((r) => String(r.id)));
  }

  async listConversationMessages(convId: string, userId: string): Promise<MessageRecord[]> {
    const res = await this.pool.query(
      'SELECT id, role, content, citations_json, grounding_status, created_at FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at ASC',
      [convId, userId]
    );
    return res.rows.map((m) => ({
      id: String(m.id),
      role: m.role === 'user' ? 'user' : 'assistant',
      content: String(m.content),
      citations: parseCitationsJson(m.citations_json),
      groundingStatus: m.grounding_status ? String(m.grounding_status) : null,
      createdAt: toIso(m.created_at),
    }));
  }

  async listConversationHistoryText(
    convId: string,
    userId: string
  ): Promise<Array<{ role: 'user' | 'assistant'; content: string }>> {
    const res = await this.pool.query(
      'SELECT role, content FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at ASC',
      [convId, userId]
    );
    return res.rows.map((r) => ({
      role: r.role === 'user' ? 'user' : 'assistant',
      content: String(r.content),
    }));
  }

  async getUserDocumentReadiness(
    userId: string
  ): Promise<Array<{ id: string; hasReady: boolean; hasProcessing: boolean }>> {
    const res = await this.pool.query(
      `SELECT d.id,
        EXISTS(
          SELECT 1 FROM document_versions dv
          WHERE dv.document_id = d.id AND dv.user_id = d.user_id AND dv.is_active = TRUE AND dv.status = 'ready'
        ) AS has_ready,
        EXISTS(
          SELECT 1 FROM document_versions dv
          WHERE dv.document_id = d.id AND dv.user_id = d.user_id AND dv.status IN ('queued', 'processing')
        ) AS has_processing
      FROM documents d
      WHERE d.user_id = $1`,
      [userId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      hasReady: Boolean(r.has_ready),
      hasProcessing: Boolean(r.has_processing),
    }));
  }

  async recordAskExchange(params: RecordAskExchangeParams): Promise<void> {
    await this.withTx(async (client) => {
      await client.query(
        'INSERT INTO messages (id, conversation_id, user_id, role, content, citations_json, grounding_status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [params.userMsgId, params.convId, params.userId, 'user', params.question, null, null, params.userMsgTime]
      );
      await client.query(
        'INSERT INTO messages (id, conversation_id, user_id, role, content, citations_json, grounding_status, created_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)',
        [
          params.assistantMsgId,
          params.convId,
          params.userId,
          'assistant',
          params.answerMarkdown,
          JSON.stringify(params.citations),
          params.groundingStatus,
          params.assistantMsgTime,
        ]
      );
      await client.query('UPDATE conversations SET title = $1, updated_at = $2 WHERE id = $3 AND user_id = $4', [
        params.nextTitle,
        params.assistantMsgTime,
        params.convId,
        params.userId,
      ]);
    });
  }

  async getDashboardData(userId: string): Promise<DashboardPayload> {
    const [docStatsRes, convStatsRes, recentVerRes, recentMsgRes] = await Promise.all([
      this.pool.query(
        `SELECT
          COUNT(DISTINCT d.id) AS total_documents,
          COUNT(DISTINCT CASE WHEN dv.status = 'ready' AND dv.is_active = TRUE THEN d.id END) AS indexed_documents,
          COUNT(dv.id) AS total_versions,
          COALESCE(SUM(CASE WHEN dv.is_active = TRUE AND dv.status = 'ready' THEN dv.chunk_count ELSE 0 END), 0) AS total_chunks,
          COALESCE(SUM(CASE WHEN dv.is_active = TRUE AND dv.status = 'ready' THEN dv.table_count ELSE 0 END), 0) AS total_tables
        FROM documents d
        LEFT JOIN document_versions dv ON d.id = dv.document_id AND dv.user_id = d.user_id
        WHERE d.user_id = $1`,
        [userId]
      ),
      this.pool.query(
        `SELECT
          COUNT(DISTINCT c.id) AS total_conversations,
          COUNT(m.id) AS total_messages
        FROM conversations c
        LEFT JOIN messages m ON c.id = m.conversation_id AND m.user_id = c.user_id
        WHERE c.user_id = $1`,
        [userId]
      ),
      this.pool.query(
        `SELECT dv.id, dv.document_id, d.title, dv.version_number, dv.page_count, dv.table_count, dv.chunk_count, dv.created_at
        FROM document_versions dv
        INNER JOIN documents d ON dv.document_id = d.id
        WHERE dv.user_id = $1 AND dv.is_active = TRUE AND dv.status = 'ready'
        ORDER BY dv.created_at DESC
        LIMIT 5`,
        [userId]
      ),
      this.pool.query(
        `SELECT m.id, m.conversation_id, c.title AS conversation_title, m.content, m.created_at
        FROM messages m
        INNER JOIN conversations c ON m.conversation_id = c.id
        WHERE m.user_id = $1 AND m.role = 'user'
        ORDER BY m.created_at DESC
        LIMIT 5`,
        [userId]
      ),
    ]);

    const ds = docStatsRes.rows[0] ?? {};
    const cs = convStatsRes.rows[0] ?? {};
    const activity = [
      ...recentVerRes.rows.map((v) => ({
        id: `doc-${v.id}`,
        type: (Number(v.version_number) > 1 ? 'version_updated' : 'document_uploaded') as
          | 'version_updated'
          | 'document_uploaded',
        title: `${v.title} (v${v.version_number})`,
        detail: `${v.page_count} pages · ${v.table_count} tables · ${v.chunk_count} chunks`,
        timestamp: toIso(v.created_at),
        targetId: String(v.document_id),
      })),
      ...recentMsgRes.rows.map((m) => ({
        id: `msg-${m.id}`,
        type: 'question_asked' as const,
        title: String(m.content).slice(0, 90),
        detail: `In thread: ${m.conversation_title}`,
        timestamp: toIso(m.created_at),
        targetId: String(m.conversation_id),
      })),
    ]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 6);

    return {
      stats: {
        totalDocuments: Number(ds.total_documents ?? 0),
        indexedDocuments: Number(ds.indexed_documents ?? 0),
        totalVersions: Number(ds.total_versions ?? 0),
        totalChunks: Number(ds.total_chunks ?? 0),
        totalTables: Number(ds.total_tables ?? 0),
        totalConversations: Number(cs.total_conversations ?? 0),
        totalMessages: Number(cs.total_messages ?? 0),
      },
      recentActivity: activity,
    };
  }

  async getMonitorData(userId: string): Promise<MonitorDbPayload> {
    const [docCntRes, jobCntRes, recentJobsRes] = await Promise.all([
      this.pool.query('SELECT COUNT(*) AS cnt FROM documents WHERE user_id = $1', [userId]),
      this.pool.query(
        `SELECT
          COUNT(*) AS total_jobs,
          COUNT(CASE WHEN status = 'queued' THEN 1 END) AS queued_jobs,
          COUNT(CASE WHEN status IN ('extracting', 'chunking', 'embedding', 'indexing') THEN 1 END) AS processing_jobs,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) AS completed_jobs,
          COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed_jobs,
          COUNT(CASE WHEN status = 'waiting_quota' THEN 1 END) AS waiting_quota_jobs,
          COALESCE(SUM(embedding_batches), 0) AS total_batches,
          COALESCE(SUM(reused_chunks), 0) AS total_reused_chunks,
          AVG(CASE WHEN duration_ms IS NOT NULL THEN duration_ms END) AS avg_duration_ms
        FROM processing_jobs
        WHERE user_id = $1`,
        [userId]
      ),
      this.pool.query(
        `SELECT
          pj.id, pj.document_id, pj.version_id, d.title AS document_title,
          dv.filename, dv.version_number, pj.status, pj.stage_label, pj.progress_pct,
          pj.attempts, pj.max_attempts, pj.total_chunks, pj.processed_chunks,
          pj.embedding_batches, pj.reused_chunks, pj.error_category, pj.error_message,
          pj.next_retry_at, pj.duration_ms, pj.created_at, pj.updated_at, pj.completed_at
        FROM processing_jobs pj
        INNER JOIN documents d ON pj.document_id = d.id AND d.user_id = pj.user_id
        INNER JOIN document_versions dv ON pj.version_id = dv.id AND dv.user_id = pj.user_id
        WHERE pj.user_id = $1
        ORDER BY pj.updated_at DESC
        LIMIT 30`,
        [userId]
      ),
    ]);

    const jc = jobCntRes.rows[0] ?? {};
    return {
      summary: {
        totalDocuments: Number(docCntRes.rows[0]?.cnt ?? 0),
        totalJobs: Number(jc.total_jobs ?? 0),
        queuedJobs: Number(jc.queued_jobs ?? 0),
        processingJobs: Number(jc.processing_jobs ?? 0),
        completedJobs: Number(jc.completed_jobs ?? 0),
        failedJobs: Number(jc.failed_jobs ?? 0),
        waitingQuotaJobs: Number(jc.waiting_quota_jobs ?? 0),
        totalEmbeddingBatches: Number(jc.total_batches ?? 0),
        totalReusedChunks: Number(jc.total_reused_chunks ?? 0),
        avgDurationMs: jc.avg_duration_ms ? Math.round(Number(jc.avg_duration_ms)) : null,
      },
      jobs: recentJobsRes.rows.map((j) => ({
        id: String(j.id),
        documentId: String(j.document_id),
        versionId: String(j.version_id),
        documentTitle: String(j.document_title),
        filename: String(j.filename),
        versionNumber: Number(j.version_number),
        status: String(j.status),
        stageLabel: String(j.stage_label),
        progressPct: Number(j.progress_pct),
        attempts: Number(j.attempts),
        maxAttempts: Number(j.max_attempts),
        totalChunks: Number(j.total_chunks),
        processedChunks: Number(j.processed_chunks),
        embeddingBatches: Number(j.embedding_batches),
        reusedChunks: Number(j.reused_chunks),
        errorCategory: j.error_category ? String(j.error_category) : null,
        errorMessage: j.error_message ? String(j.error_message) : null,
        nextRetryAt: toIsoOrNull(j.next_retry_at),
        durationMs: j.duration_ms !== null && j.duration_ms !== undefined ? Number(j.duration_ms) : null,
        createdAt: toIso(j.created_at),
        updatedAt: toIso(j.updated_at),
        completedAt: toIsoOrNull(j.completed_at),
      })),
    };
  }
}
