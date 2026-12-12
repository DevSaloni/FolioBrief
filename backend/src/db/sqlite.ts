import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

function safeParseArray(jsonStr: string | null): string[] {
  if (!jsonStr) return [];
  try {
    const parsed = JSON.parse(jsonStr);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export class SqliteDatabaseAdapter implements DatabaseAdapter {
  readonly provider = 'sqlite' as const;
  private readonly dbPath: string;
  private sqlite: DatabaseSync | null = null;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
  }

  private get conn(): DatabaseSync {
    if (!this.sqlite) {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      this.sqlite = new DatabaseSync(this.dbPath);
      this.ensureSchema(this.sqlite);
    }
    return this.sqlite;
  }

  private ensureSchema(db: DatabaseSync): void {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        family_key TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE (user_id, family_key)
      );

      CREATE TABLE IF NOT EXISTS document_versions (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        version_number INTEGER NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        file_path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        page_count INTEGER NOT NULL DEFAULT 1,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        table_count INTEGER NOT NULL DEFAULT 0,
        doc_type TEXT,
        summary TEXT,
        key_topics_json TEXT,
        suggested_questions_json TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        processing_stage TEXT NOT NULL DEFAULT 'queued',
        progress_pct INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        page_start INTEGER NOT NULL,
        page_end INTEGER NOT NULL,
        section_title TEXT,
        chunk_type TEXT NOT NULL,
        content TEXT NOT NULL,
        content_sha256 TEXT,
        embedding_model TEXT,
        token_estimate INTEGER NOT NULL,
        embedding_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (version_id) REFERENCES document_versions(id) ON DELETE CASCADE,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS processing_jobs (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        version_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        stage_label TEXT NOT NULL DEFAULT 'Queued for processing',
        progress_pct INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        total_chunks INTEGER NOT NULL DEFAULT 0,
        processed_chunks INTEGER NOT NULL DEFAULT 0,
        embedding_batches INTEGER NOT NULL DEFAULT 0,
        reused_chunks INTEGER NOT NULL DEFAULT 0,
        error_category TEXT,
        error_message TEXT,
        next_retry_at TEXT,
        started_at TEXT,
        completed_at TEXT,
        duration_ms INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
        FOREIGN KEY (version_id) REFERENCES document_versions(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_chunks_user_version ON chunks(user_id, version_id);
      CREATE INDEX IF NOT EXISTS idx_versions_doc_active ON document_versions(document_id, is_active);
      CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON processing_jobs(user_id, status);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        scope_document_ids_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        citations_json TEXT,
        grounding_status TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS pending_storage_deletions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        last_error TEXT,
        attempts INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const ensureColumn = (table: string, column: string, definition: string) => {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    };

    ensureColumn('document_versions', 'processing_stage', "TEXT NOT NULL DEFAULT 'ready'");
    ensureColumn('document_versions', 'progress_pct', 'INTEGER NOT NULL DEFAULT 100');
    ensureColumn('document_versions', 'updated_at', 'TEXT');
    ensureColumn('chunks', 'content_sha256', 'TEXT');
    ensureColumn('chunks', 'embedding_model', 'TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_chunks_user_hash ON chunks(user_id, content_sha256, embedding_model);');
  }

  private withTx<T>(fn: (db: DatabaseSync) => T): T {
    const db = this.conn;
    db.exec('BEGIN');
    try {
      const result = fn(db);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  getRawConnection(): DatabaseSync {
    return this.conn;
  }

  async init(): Promise<void> {
    void this.conn;
  }

  async close(): Promise<void> {
    if (this.sqlite) {
      this.sqlite.close();
      this.sqlite = null;
    }
  }

  async healthCheck(): Promise<{ ok: boolean; provider: string; detail?: string }> {
    try {
      this.conn.prepare('SELECT 1').get();
      return { ok: true, provider: 'sqlite' };
    } catch (err) {
      return {
        ok: false,
        provider: 'sqlite',
        detail: err instanceof Error ? err.message : 'SQLite check failed',
      };
    }
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const row = this.conn
      .prepare('SELECT id, email, name, created_at FROM users WHERE id = ?')
      .get(id) as { id: string; email: string; name: string; created_at: string } | undefined;
    if (!row) return null;
    return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
  }

  async findUserByEmail(email: string): Promise<UserWithHash | null> {
    const row = this.conn
      .prepare('SELECT id, email, name, password_hash, created_at FROM users WHERE email = ?')
      .get(email) as
      | { id: string; email: string; name: string; password_hash: string; created_at: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      passwordHash: row.password_hash,
      createdAt: row.created_at,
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
    this.withTx((db) => {
      db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
        params.id,
        params.email,
        params.name,
        params.passwordHash,
        params.now
      );
      db.prepare(
        'INSERT INTO conversations (id, user_id, title, scope_document_ids_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(params.conversationId, params.id, 'New conversation', null, params.now, params.now);
    });
  }

  async updateUserName(userId: string, name: string): Promise<void> {
    this.conn.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, userId);
  }

  async updateUserPasswordHash(userId: string, passwordHash: string): Promise<void> {
    this.conn.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
  }

  async deleteUser(userId: string): Promise<void> {
    this.conn.prepare('DELETE FROM users WHERE id = ?').run(userId);
  }

  async listUserDocumentsWithVersions(userId: string): Promise<{
    documents: DocumentRecord[];
    versions: DocumentVersionWithJobRecord[];
  }> {
    const docs = this.conn
      .prepare('SELECT id, family_key, title, created_at, updated_at FROM documents WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as Array<{
      id: string;
      family_key: string;
      title: string;
      created_at: string;
      updated_at: string;
    }>;

    const versions = this.conn
      .prepare(
        `SELECT dv.id, dv.document_id, dv.version_number, dv.is_active, dv.filename, dv.mime_type, dv.file_size,
          dv.page_count, dv.chunk_count, dv.table_count, dv.doc_type, dv.summary, dv.key_topics_json,
          dv.suggested_questions_json, dv.status, dv.processing_stage, dv.progress_pct,
          dv.error_message, dv.created_at, COALESCE(dv.updated_at, dv.created_at) AS updated_at,
          pj.id AS job_id, pj.stage_label, pj.attempts, pj.max_attempts,
          pj.total_chunks, pj.processed_chunks, pj.embedding_batches, pj.reused_chunks,
          pj.error_category, pj.next_retry_at, pj.duration_ms
        FROM document_versions dv
        LEFT JOIN processing_jobs pj ON pj.version_id = dv.id AND pj.user_id = dv.user_id
        WHERE dv.user_id = ?
        ORDER BY dv.version_number DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    return {
      documents: docs.map((d) => ({
        id: d.id,
        familyKey: d.family_key,
        title: d.title,
        createdAt: d.created_at,
        updatedAt: d.updated_at,
      })),
      versions: versions.map((v) => ({
        id: String(v.id),
        documentId: String(v.document_id),
        versionNumber: Number(v.version_number),
        isActive: Number(v.is_active) === 1,
        filename: String(v.filename),
        mimeType: String(v.mime_type),
        fileSize: Number(v.file_size),
        pageCount: Number(v.page_count),
        chunkCount: Number(v.chunk_count),
        tableCount: Number(v.table_count),
        docType: v.doc_type ? String(v.doc_type) : 'Document',
        summary: v.summary ? String(v.summary) : '',
        keyTopics: safeParseArray((v.key_topics_json as string | null) ?? null),
        suggestedQuestions: safeParseArray((v.suggested_questions_json as string | null) ?? null),
        status: String(v.status),
        processingStage: v.processing_stage ? String(v.processing_stage) : String(v.status),
        progressPct: Number(v.progress_pct ?? (v.status === 'ready' ? 100 : 0)),
        errorMessage: v.error_message ? String(v.error_message) : null,
        createdAt: String(v.created_at),
        updatedAt: String(v.updated_at),
        jobId: v.job_id ? String(v.job_id) : null,
        stageLabel: v.stage_label ? String(v.stage_label) : null,
        attempts: Number(v.attempts ?? 0),
        maxAttempts: Number(v.max_attempts ?? 3),
        totalChunks: Number(v.total_chunks ?? v.chunk_count ?? 0),
        processedChunks: Number(v.processed_chunks ?? v.chunk_count ?? 0),
        embeddingBatches: Number(v.embedding_batches ?? 0),
        reusedChunks: Number(v.reused_chunks ?? 0),
        errorCategory: v.error_category ? String(v.error_category) : null,
        nextRetryAt: v.next_retry_at ? String(v.next_retry_at) : null,
        durationMs: v.duration_ms !== null && v.duration_ms !== undefined ? Number(v.duration_ms) : null,
      })),
    };
  }

  async findDocumentByIdForUser(
    documentId: string,
    userId: string
  ): Promise<{ id: string; title: string } | null> {
    const row = this.conn
      .prepare('SELECT id, title FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as { id: string; title: string } | undefined;
    return row ?? null;
  }

  async findDocumentByFamilyKeyForUser(
    familyKey: string,
    userId: string
  ): Promise<{ id: string; title: string } | null> {
    const row = this.conn
      .prepare('SELECT id, title FROM documents WHERE user_id = ? AND family_key = ?')
      .get(userId, familyKey) as { id: string; title: string } | undefined;
    return row ?? null;
  }

  async findInFlightSameHashVersion(
    documentId: string,
    userId: string,
    sha256: string
  ): Promise<{ versionId: string; versionNumber: number; jobId: string } | null> {
    const row = this.conn
      .prepare(
        `SELECT dv.id AS version_id, dv.version_number, pj.id AS job_id
        FROM document_versions dv
        INNER JOIN processing_jobs pj ON pj.version_id = dv.id
        WHERE dv.document_id = ? AND dv.user_id = ? AND dv.sha256 = ?
          AND pj.status IN ('queued', 'extracting', 'chunking', 'embedding', 'indexing')
        LIMIT 1`
      )
      .get(documentId, userId, sha256) as
      | { version_id: string; version_number: number; job_id: string }
      | undefined;

    return row
      ? { versionId: row.version_id, versionNumber: row.version_number, jobId: row.job_id }
      : null;
  }

  async findReadyActiveSameHashVersion(
    documentId: string,
    userId: string,
    sha256: string
  ): Promise<{ versionId: string; versionNumber: number } | null> {
    const row = this.conn
      .prepare(
        `SELECT id, version_number FROM document_versions
        WHERE document_id = ? AND user_id = ? AND sha256 = ? AND status = 'ready' AND is_active = 1
        LIMIT 1`
      )
      .get(documentId, userId, sha256) as { id: string; version_number: number } | undefined;
    return row ? { versionId: row.id, versionNumber: row.version_number } : null;
  }

  async getNextVersionNumber(documentId: string, userId: string): Promise<number> {
    const row = this.conn
      .prepare('SELECT MAX(version_number) AS max_ver FROM document_versions WHERE document_id = ? AND user_id = ?')
      .get(documentId, userId) as { max_ver: number | null } | undefined;
    return row && typeof row.max_ver === 'number' ? row.max_ver + 1 : 1;
  }

  async createQueuedVersionAndJob(params: CreateQueuedVersionParams): Promise<void> {
    this.withTx((db) => {
      if (params.isNewDocument) {
        db.prepare(
          'INSERT INTO documents (id, user_id, family_key, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(params.documentId, params.userId, params.familyKey, params.title, params.now, params.now);
      } else {
        db.prepare('UPDATE documents SET updated_at = ? WHERE id = ? AND user_id = ?').run(
          params.now,
          params.documentId,
          params.userId
        );
      }

      db.prepare(
        `INSERT INTO document_versions (
          id, document_id, user_id, version_number, is_active,
          filename, mime_type, file_size, file_path, sha256,
          page_count, chunk_count, table_count,
          doc_type, summary, key_topics_json, suggested_questions_json,
          status, processing_stage, progress_pct, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 1, 0, 0, 'Document', 'Queued for text extraction and indexing.', '[]', '[]', 'queued', 'queued', 0, NULL, ?, ?)`
      ).run(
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
        params.now
      );

      db.prepare(
        `INSERT INTO processing_jobs (
          id, document_id, version_id, user_id, status, stage_label, progress_pct,
          attempts, max_attempts, total_chunks, processed_chunks, embedding_batches, reused_chunks,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'queued', 'Queued for processing', 0, 0, 3, 0, 0, 0, 0, ?, ?)`
      ).run(params.jobId, params.documentId, params.versionId, params.userId, params.now, params.now);
    });
  }

  async getDocumentVersionForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<VersionDetailHeader | null> {
    const row = this.conn
      .prepare(
        `SELECT dv.id, dv.version_number, dv.is_active, dv.filename, d.title
        FROM document_versions dv
        INNER JOIN documents d ON dv.document_id = d.id
        WHERE dv.id = ? AND dv.document_id = ? AND dv.user_id = ?`
      )
      .get(versionId, documentId, userId) as
      | { id: string; version_number: number; is_active: number; filename: string; title: string }
      | undefined;

    return row
      ? {
          id: row.id,
          versionNumber: row.version_number,
          isActive: row.is_active === 1,
          filename: row.filename,
          title: row.title,
        }
      : null;
  }

  async getVersionFileRecordForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<{ filename: string; mimeType: string; filePath: string } | null> {
    const row = this.conn
      .prepare(
        'SELECT filename, mime_type, file_path FROM document_versions WHERE id = ? AND document_id = ? AND user_id = ?'
      )
      .get(versionId, documentId, userId) as
      | { filename: string; mime_type: string; file_path: string }
      | undefined;
    return row ? { filename: row.filename, mimeType: row.mime_type, filePath: row.file_path } : null;
  }

  async getVersionChunksForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<ChunkPreviewRecord[]> {
    const rows = this.conn
      .prepare(
        `SELECT id, chunk_index, page_start, page_end, section_title, chunk_type, content, token_estimate
        FROM chunks
        WHERE version_id = ? AND document_id = ? AND user_id = ?
        ORDER BY chunk_index ASC`
      )
      .all(versionId, documentId, userId) as Array<Record<string, unknown>>;
    return rows.map((c) => ({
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
    const row = this.conn
      .prepare('SELECT status, processing_stage, error_message FROM document_versions WHERE id = ?')
      .get(versionId) as
      | { status: string; processing_stage: string; error_message: string | null }
      | undefined;
    return row
      ? { status: row.status, processingStage: row.processing_stage, errorMessage: row.error_message }
      : null;
  }

  async activateDocumentVersion(
    userId: string,
    documentId: string,
    versionId: string,
    now: string
  ): Promise<boolean> {
    const row = this.conn
      .prepare("SELECT id, status FROM document_versions WHERE id = ? AND document_id = ? AND user_id = ?")
      .get(versionId, documentId, userId) as { id: string; status: string } | undefined;
    if (!row || row.status !== 'ready') return false;

    this.withTx((db) => {
      db.prepare('UPDATE document_versions SET is_active = 0, updated_at = ? WHERE document_id = ? AND user_id = ?').run(
        now,
        documentId,
        userId
      );
      db.prepare(
        'UPDATE document_versions SET is_active = 1, updated_at = ? WHERE id = ? AND document_id = ? AND user_id = ?'
      ).run(now, versionId, documentId, userId);
      db.prepare('UPDATE documents SET updated_at = ? WHERE id = ? AND user_id = ?').run(
        now,
        documentId,
        userId
      );
    });
    return true;
  }

  async hardDeleteDocument(
    userId: string,
    documentId: string
  ): Promise<{ deleted: boolean; fileKeys: string[]; chunksPurged: number }> {
    const versions = this.conn
      .prepare('SELECT id, file_path FROM document_versions WHERE document_id = ? AND user_id = ?')
      .all(documentId, userId) as Array<{ id: string; file_path: string }>;

    if (versions.length === 0) {
      const docExists = this.conn
        .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
        .get(documentId, userId);
      if (!docExists) return { deleted: false, fileKeys: [], chunksPurged: 0 };
    }

    const chunkCountRow = this.conn
      .prepare('SELECT COUNT(*) AS cnt FROM chunks WHERE document_id = ? AND user_id = ?')
      .get(documentId, userId) as { cnt: number } | undefined;
    const chunksPurged = Number(chunkCountRow?.cnt ?? 0);

    this.withTx((db) => {
      db.prepare('DELETE FROM processing_jobs WHERE document_id = ? AND user_id = ?').run(documentId, userId);
      db.prepare('DELETE FROM chunks WHERE document_id = ? AND user_id = ?').run(documentId, userId);
      db.prepare('DELETE FROM document_versions WHERE document_id = ? AND user_id = ?').run(documentId, userId);
      db.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(documentId, userId);
    });

    return {
      deleted: true,
      fileKeys: versions.map((v) => v.file_path),
      chunksPurged,
    };
  }

  async hardDeleteVersion(
    userId: string,
    documentId: string,
    versionId: string
  ): Promise<{ deleted: boolean; documentDeleted: boolean; fileKeys: string[]; chunksPurged: number }> {
    const version = this.conn
      .prepare('SELECT id, is_active, file_path FROM document_versions WHERE id = ? AND document_id = ? AND user_id = ?')
      .get(versionId, documentId, userId) as { id: string; is_active: number; file_path: string } | undefined;

    if (!version) {
      return { deleted: false, documentDeleted: false, fileKeys: [], chunksPurged: 0 };
    }

    const allVersions = this.conn
      .prepare('SELECT id FROM document_versions WHERE document_id = ? AND user_id = ? ORDER BY version_number DESC')
      .all(documentId, userId) as Array<{ id: string }>;

    if (allVersions.length <= 1) {
      const full = await this.hardDeleteDocument(userId, documentId);
      return {
        deleted: full.deleted,
        documentDeleted: true,
        fileKeys: full.fileKeys,
        chunksPurged: full.chunksPurged,
      };
    }

    const chunkCountRow = this.conn
      .prepare('SELECT COUNT(*) AS cnt FROM chunks WHERE version_id = ? AND user_id = ?')
      .get(versionId, userId) as { cnt: number } | undefined;
    const chunksPurged = Number(chunkCountRow?.cnt ?? 0);

    this.withTx((db) => {
      db.prepare('DELETE FROM processing_jobs WHERE version_id = ? AND user_id = ?').run(versionId, userId);
      db.prepare('DELETE FROM chunks WHERE version_id = ? AND user_id = ?').run(versionId, userId);
      db.prepare('DELETE FROM document_versions WHERE id = ? AND user_id = ?').run(versionId, userId);

      if (version.is_active === 1) {
        const nextReady = db
          .prepare(
            "SELECT id FROM document_versions WHERE document_id = ? AND user_id = ? AND status = 'ready' ORDER BY version_number DESC LIMIT 1"
          )
          .get(documentId, userId) as { id: string } | undefined;
        if (nextReady) {
          db.prepare('UPDATE document_versions SET is_active = 1 WHERE id = ? AND user_id = ?').run(
            nextReady.id,
            userId
          );
        }
      }
    });

    return {
      deleted: true,
      documentDeleted: false,
      fileKeys: [version.file_path],
      chunksPurged,
    };
  }

  async recordPendingStorageDeletion(
    userId: string,
    storageKey: string,
    errorMessage: string,
    now: string
  ): Promise<void> {
    this.conn
      .prepare(
        `INSERT INTO pending_storage_deletions (id, user_id, storage_key, last_error, attempts, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(crypto.randomUUID(), userId, storageKey, errorMessage, now, now);
  }

  async listPendingStorageDeletions(
    limit = 25
  ): Promise<Array<{ id: string; userId: string; storageKey: string }>> {
    const rows = this.conn
      .prepare('SELECT id, user_id, storage_key FROM pending_storage_deletions ORDER BY created_at ASC LIMIT ?')
      .all(limit) as Array<{ id: string; user_id: string; storage_key: string }>;
    return rows.map((r) => ({ id: r.id, userId: r.user_id, storageKey: r.storage_key }));
  }

  async removePendingStorageDeletion(id: string): Promise<void> {
    this.conn.prepare('DELETE FROM pending_storage_deletions WHERE id = ?').run(id);
  }

  async claimNextQueuedJob(
    inFlightVersionIds: Set<string>,
    nowIso: string
  ): Promise<{ job: ClaimedJob | null; nextScheduledRetryAt: string | null }> {
    const candidates = this.conn
      .prepare(
        `SELECT id, document_id, version_id, user_id, attempts, max_attempts
        FROM processing_jobs
        WHERE status = 'queued' AND (next_retry_at IS NULL OR next_retry_at <= ?)
        ORDER BY created_at ASC
        LIMIT 10`
      )
      .all(nowIso) as Array<{
      id: string;
      document_id: string;
      version_id: string;
      user_id: string;
      attempts: number;
      max_attempts: number;
    }>;

    for (const job of candidates) {
      if (inFlightVersionIds.has(job.version_id)) continue;

      const claim = this.conn
        .prepare(
          `UPDATE processing_jobs
          SET status = 'extracting',
            stage_label = 'Starting worker',
            attempts = attempts + 1,
            started_at = COALESCE(started_at, ?),
            next_retry_at = NULL,
            updated_at = ?
          WHERE id = ? AND status = 'queued'`
        )
        .run(nowIso, nowIso, job.id);

      if (Number(claim.changes) === 1) {
        return {
          job: {
            id: job.id,
            documentId: job.document_id,
            versionId: job.version_id,
            userId: job.user_id,
            attempts: job.attempts + 1,
            maxAttempts: job.max_attempts,
          },
          nextScheduledRetryAt: null,
        };
      }
    }

    const nextRetry = this.conn
      .prepare(
        `SELECT next_retry_at
        FROM processing_jobs
        WHERE status = 'queued' AND next_retry_at > ?
        ORDER BY next_retry_at ASC
        LIMIT 1`
      )
      .get(nowIso) as { next_retry_at: string } | undefined;

    return {
      job: null,
      nextScheduledRetryAt: nextRetry?.next_retry_at ?? null,
    };
  }

  async hasReadyOrUpcomingQueuedJob(
    nowIso: string
  ): Promise<{ hasReady: boolean; nextScheduledRetryAt: string | null }> {
    const ready = this.conn
      .prepare(
        `SELECT 1 FROM processing_jobs
        WHERE status = 'queued' AND (next_retry_at IS NULL OR next_retry_at <= ?)
        LIMIT 1`
      )
      .get(nowIso);
    if (ready) {
      return { hasReady: true, nextScheduledRetryAt: null };
    }

    const delayed = this.conn
      .prepare(
        `SELECT next_retry_at FROM processing_jobs
        WHERE status = 'queued' AND next_retry_at IS NOT NULL
        ORDER BY next_retry_at ASC LIMIT 1`
      )
      .get() as { next_retry_at: string } | undefined;

    return {
      hasReady: false,
      nextScheduledRetryAt: delayed?.next_retry_at ?? null,
    };
  }

  async getJobWithVersion(jobId: string): Promise<JobVersionPayload | null> {
    const row = this.conn
      .prepare(
        `SELECT pj.id, pj.document_id, pj.version_id, pj.user_id,
          dv.filename, dv.mime_type, dv.file_path, dv.version_number
        FROM processing_jobs pj
        INNER JOIN document_versions dv ON pj.version_id = dv.id
        WHERE pj.id = ?`
      )
      .get(jobId) as
      | {
          id: string;
          document_id: string;
          version_id: string;
          user_id: string;
          filename: string;
          mime_type: string;
          file_path: string;
          version_number: number;
        }
      | undefined;

    return row
      ? {
          id: row.id,
          documentId: row.document_id,
          versionId: row.version_id,
          userId: row.user_id,
          filename: row.filename,
          mimeType: row.mime_type,
          filePath: row.file_path,
          versionNumber: row.version_number,
        }
      : null;
  }

  async updateProcessingStage(params: UpdateStageParams): Promise<void> {
    this.conn
      .prepare(
        `UPDATE document_versions
        SET status = ?, processing_stage = ?, progress_pct = ?, updated_at = ?
        WHERE id = ? AND user_id = ?`
      )
      .run(params.versionStatus, params.stage, params.progressPct, params.now, params.versionId, params.userId);

    const extra = params.extraJobFields ?? {};
    this.conn
      .prepare(
        `UPDATE processing_jobs
        SET status = ?,
          stage_label = ?,
          progress_pct = ?,
          total_chunks = COALESCE(?, total_chunks),
          processed_chunks = COALESCE(?, processed_chunks),
          embedding_batches = COALESCE(?, embedding_batches),
          reused_chunks = COALESCE(?, reused_chunks),
          updated_at = ?
        WHERE id = ? AND user_id = ?`
      )
      .run(
        params.jobStatus,
        params.stageLabel,
        params.progressPct,
        typeof extra.totalChunks === 'number' ? extra.totalChunks : null,
        typeof extra.processedChunks === 'number' ? extra.processedChunks : null,
        typeof extra.embeddingBatches === 'number' ? extra.embeddingBatches : null,
        typeof extra.reusedChunks === 'number' ? extra.reusedChunks : null,
        params.now,
        params.jobId,
        params.userId
      );
  }

  async updateVersionDocumentStats(params: {
    versionId: string;
    userId: string;
    pageCount: number;
    tableCount: number;
    now: string;
  }): Promise<void> {
    this.conn
      .prepare('UPDATE document_versions SET page_count = ?, table_count = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(params.pageCount, params.tableCount, params.now, params.versionId, params.userId);
  }

  async lookupUserCachedEmbeddings(
    userId: string,
    embeddingModel: string,
    hashes: string[]
  ): Promise<Map<string, number[]>> {
    const result = new Map<string, number[]>();
    const unique = Array.from(new Set(hashes));
    if (unique.length === 0) return result;

    for (let i = 0; i < unique.length; i += 100) {
      const slice = unique.slice(i, i + 100);
      const placeholders = slice.map(() => '?').join(', ');
      const rows = this.conn
        .prepare(
          `SELECT content_sha256, embedding_json
          FROM chunks
          WHERE user_id = ? AND embedding_model = ? AND content_sha256 IN (${placeholders})`
        )
        .all(userId, embeddingModel, ...slice) as Array<{
        content_sha256: string;
        embedding_json: string;
      }>;

      for (const row of rows) {
        if (!row.content_sha256 || result.has(row.content_sha256)) continue;
        try {
          const parsed = JSON.parse(row.embedding_json) as unknown;
          if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'number') {
            result.set(row.content_sha256, parsed as number[]);
          }
        } catch {
          // ignore
        }
      }
    }
    return result;
  }

  async completeVersionIndexing(params: CompleteIndexingParams): Promise<void> {
    this.withTx((db) => {
      const stillExists = db
        .prepare('SELECT id FROM document_versions WHERE id = ? AND document_id = ? AND user_id = ?')
        .get(params.versionId, params.documentId, params.userId);
      if (!stillExists) return;

      db.prepare('DELETE FROM chunks WHERE version_id = ? AND user_id = ?').run(
        params.versionId,
        params.userId
      );

      const insertChunk = db.prepare(
        `INSERT INTO chunks (
          id, version_id, document_id, user_id, chunk_index,
          page_start, page_end, section_title, chunk_type,
          content, content_sha256, embedding_model, token_estimate, embedding_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const ch of params.chunks) {
        insertChunk.run(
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
          JSON.stringify(ch.embedding),
          params.completedAt
        );
      }

      db.prepare(
        'UPDATE document_versions SET is_active = 0, updated_at = ? WHERE document_id = ? AND user_id = ? AND id != ?'
      ).run(params.completedAt, params.documentId, params.userId, params.versionId);

      db.prepare(
        `UPDATE document_versions
        SET is_active = 1,
          page_count = ?,
          chunk_count = ?,
          table_count = ?,
          doc_type = ?,
          summary = ?,
          key_topics_json = ?,
          suggested_questions_json = ?,
          status = 'ready',
          processing_stage = 'ready',
          progress_pct = 100,
          error_message = NULL,
          updated_at = ?
        WHERE id = ? AND user_id = ?`
      ).run(
        params.pageCount,
        params.chunks.length,
        params.tableCount,
        params.docType,
        params.summary,
        JSON.stringify(params.keyTopics),
        JSON.stringify(params.suggestedQuestions),
        params.completedAt,
        params.versionId,
        params.userId
      );

      db.prepare('UPDATE documents SET updated_at = ? WHERE id = ? AND user_id = ?').run(
        params.completedAt,
        params.documentId,
        params.userId
      );

      db.prepare(
        `UPDATE processing_jobs
        SET status = 'completed',
          stage_label = 'Ready',
          progress_pct = 100,
          total_chunks = ?,
          processed_chunks = ?,
          reused_chunks = ?,
          error_category = NULL,
          error_message = NULL,
          next_retry_at = NULL,
          completed_at = ?,
          duration_ms = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ?`
      ).run(
        params.chunks.length,
        params.chunks.length,
        params.reusedCount,
        params.completedAt,
        params.durationMs,
        params.completedAt,
        params.jobId,
        params.userId
      );
    });
  }

  async deleteChunksForVersion(versionId: string, userId: string): Promise<void> {
    this.conn.prepare('DELETE FROM chunks WHERE version_id = ? AND user_id = ?').run(versionId, userId);
  }

  async markJobOutcome(params: MarkJobOutcomeParams): Promise<void> {
    this.withTx((db) => {
      db.prepare(
        `UPDATE processing_jobs
        SET status = ?,
          stage_label = ?,
          error_category = ?,
          error_message = ?,
          next_retry_at = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ?`
      ).run(
        params.jobStatus,
        params.stageLabel,
        params.errorCategory,
        params.errorMessage,
        params.nextRetryAt,
        params.now,
        params.jobId,
        params.userId
      );

      db.prepare(
        `UPDATE document_versions
        SET status = ?,
          processing_stage = ?,
          error_message = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ?`
      ).run(params.versionStatus, params.versionStatus, params.errorMessage, params.now, params.versionId, params.userId);
    });
  }

  async retryDocumentJob(
    userId: string,
    documentId: string,
    versionId: string,
    nowIso: string
  ): Promise<boolean> {
    const row = this.conn
      .prepare(
        `SELECT pj.id, pj.status
        FROM processing_jobs pj
        INNER JOIN document_versions dv ON pj.version_id = dv.id
        WHERE pj.version_id = ? AND pj.document_id = ? AND pj.user_id = ?`
      )
      .get(versionId, documentId, userId) as { id: string; status: string } | undefined;

    if (!row || !['failed', 'waiting_quota', 'queued'].includes(row.status)) {
      return false;
    }

    this.withTx((db) => {
      db.prepare('DELETE FROM chunks WHERE version_id = ? AND user_id = ?').run(versionId, userId);
      db.prepare(
        `UPDATE processing_jobs
        SET status = 'queued',
          stage_label = 'Queued for retry',
          progress_pct = 0,
          attempts = 0,
          error_category = NULL,
          error_message = NULL,
          next_retry_at = NULL,
          updated_at = ?
        WHERE id = ? AND user_id = ?`
      ).run(nowIso, row.id, userId);

      db.prepare(
        `UPDATE document_versions
        SET status = 'queued',
          processing_stage = 'queued',
          progress_pct = 0,
          error_message = NULL,
          updated_at = ?
        WHERE id = ? AND user_id = ?`
      ).run(nowIso, versionId, userId);
    });
    return true;
  }

  async recoverPendingJobs(nowIso: string): Promise<{ recoveredCount: number; totalQueued: number }> {
    const interrupted = this.conn
      .prepare(
        `SELECT id, version_id, user_id
        FROM processing_jobs
        WHERE status IN ('extracting', 'chunking', 'embedding', 'indexing')`
      )
      .all() as Array<{ id: string; version_id: string; user_id: string }>;

    if (interrupted.length > 0) {
      this.withTx((db) => {
        for (const job of interrupted) {
          db.prepare('DELETE FROM chunks WHERE version_id = ? AND user_id = ?').run(
            job.version_id,
            job.user_id
          );
          db.prepare(
            `UPDATE processing_jobs
            SET status = 'queued',
              stage_label = 'Recovered after server restart',
              progress_pct = 0,
              next_retry_at = NULL,
              updated_at = ?
            WHERE id = ?`
          ).run(nowIso, job.id);

          db.prepare(
            `UPDATE document_versions
            SET status = 'queued',
              processing_stage = 'queued',
              progress_pct = 0,
              updated_at = ?
            WHERE id = ?`
          ).run(nowIso, job.version_id);
        }
      });
    }

    const queuedRow = this.conn
      .prepare("SELECT COUNT(*) AS cnt FROM processing_jobs WHERE status = 'queued'")
      .get() as { cnt: number } | undefined;

    return {
      recoveredCount: interrupted.length,
      totalQueued: Number(queuedRow?.cnt ?? 0),
    };
  }

  async searchActiveChunksHybrid(params: {
    userId: string;
    embeddingModel: string;
    queryVector: number[];
    scopeDocumentIds?: string[];
  }): Promise<ActiveChunkCandidate[]> {
    const rows = this.conn
      .prepare(
        `SELECT
          c.id, c.version_id, c.document_id, d.title AS document_title,
          dv.version_number, c.page_start, c.page_end, c.section_title,
          c.chunk_type, c.content, c.embedding_json, c.embedding_model
        FROM chunks c
        INNER JOIN document_versions dv ON c.version_id = dv.id
        INNER JOIN documents d ON c.document_id = d.id
        WHERE c.user_id = ? AND dv.user_id = ? AND d.user_id = ?
          AND dv.is_active = 1 AND dv.status = 'ready'`
      )
      .all(params.userId, params.userId, params.userId) as Array<Record<string, unknown>>;

    const scoped =
      params.scopeDocumentIds && params.scopeDocumentIds.length > 0
        ? rows.filter((r) => params.scopeDocumentIds!.includes(String(r.document_id)))
        : rows;

    return scoped.map((row) => {
      let embedding: number[] | null = null;
      try {
        embedding = JSON.parse(String(row.embedding_json)) as number[];
      } catch {
        embedding = null;
      }
      return {
        id: String(row.id),
        versionId: String(row.version_id),
        documentId: String(row.document_id),
        documentTitle: String(row.document_title),
        versionNumber: Number(row.version_number),
        pageStart: Number(row.page_start),
        pageEnd: Number(row.page_end),
        sectionTitle: row.section_title ? String(row.section_title) : null,
        chunkType: String(row.chunk_type),
        content: String(row.content),
        embeddingModel: row.embedding_model ? String(row.embedding_model) : null,
        embedding,
        semanticScore: null,
      };
    });
  }

  async listConversations(userId: string): Promise<ConversationRecord[]> {
    const rows = this.conn
      .prepare(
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
        WHERE c.user_id = ?
        ORDER BY c.updated_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    return rows.map((c) => ({
      id: String(c.id),
      title: String(c.title),
      scopeDocumentIds: safeParseArray((c.scope_document_ids_json as string | null) ?? null),
      messageCount: Number(c.message_count ?? 0),
      createdAt: String(c.created_at),
      updatedAt: String(c.updated_at),
      firstUserMessage: c.first_user_message ? String(c.first_user_message) : null,
    }));
  }

  async updateConversationTitle(convId: string, userId: string, title: string): Promise<void> {
    this.conn
      .prepare('UPDATE conversations SET title = ? WHERE id = ? AND user_id = ?')
      .run(title, convId, userId);
  }

  async createConversation(params: {
    id: string;
    userId: string;
    title: string;
    scopeDocumentIds: string[];
    now: string;
  }): Promise<ConversationRecord> {
    this.conn
      .prepare(
        'INSERT INTO conversations (id, user_id, title, scope_document_ids_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        params.id,
        params.userId,
        params.title,
        params.scopeDocumentIds.length > 0 ? JSON.stringify(params.scopeDocumentIds) : null,
        params.now,
        params.now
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
    const row = this.conn
      .prepare('SELECT id, title, scope_document_ids_json, created_at, updated_at FROM conversations WHERE id = ? AND user_id = ?')
      .get(convId, userId) as
      | { id: string; title: string; scope_document_ids_json: string | null; created_at: string; updated_at: string }
      | undefined;

    return row
      ? {
          id: row.id,
          title: row.title,
          scopeDocumentIds: safeParseArray(row.scope_document_ids_json),
          messageCount: 0,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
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
    this.conn
      .prepare('UPDATE conversations SET title = ?, scope_document_ids_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(
        params.title,
        params.scopeDocumentIds.length > 0 ? JSON.stringify(params.scopeDocumentIds) : null,
        params.now,
        params.convId,
        params.userId
      );
  }

  async deleteConversation(convId: string, userId: string): Promise<boolean> {
    const info = this.conn
      .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
      .run(convId, userId);
    return Number(info.changes) > 0;
  }

  async filterOwnedDocumentIds(userId: string, docIds: string[]): Promise<string[]> {
    if (docIds.length === 0) return [];
    const owned = new Set(
      (this.conn.prepare('SELECT id FROM documents WHERE user_id = ?').all(userId) as Array<{ id: string }>).map(
        (r) => r.id
      )
    );
    return docIds.filter((id) => owned.has(id));
  }

  async listExistingDocumentIds(userId: string): Promise<Set<string>> {
    const rows = this.conn
      .prepare('SELECT id FROM documents WHERE user_id = ?')
      .all(userId) as Array<{ id: string }>;
    return new Set(rows.map((r) => r.id));
  }

  async listConversationMessages(convId: string, userId: string): Promise<MessageRecord[]> {
    const rows = this.conn
      .prepare(
        'SELECT id, role, content, citations_json, grounding_status, created_at FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC'
      )
      .all(convId, userId) as Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      citations_json: string | null;
      grounding_status: string | null;
      created_at: string;
    }>;

    return rows.map((m) => {
      let citations: Array<Record<string, unknown>> = [];
      if (m.citations_json) {
        try {
          const parsed = JSON.parse(m.citations_json);
          if (Array.isArray(parsed)) {
            citations = parsed as Array<Record<string, unknown>>;
          }
        } catch {
          citations = [];
        }
      }
      return {
        id: m.id,
        role: m.role,
        content: m.content,
        citations,
        groundingStatus: m.grounding_status,
        createdAt: m.created_at,
      };
    });
  }

  async listConversationHistoryText(
    convId: string,
    userId: string
  ): Promise<Array<{ role: 'user' | 'assistant'; content: string }>> {
    return this.conn
      .prepare('SELECT role, content FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC')
      .all(convId, userId) as Array<{ role: 'user' | 'assistant'; content: string }>;
  }

  async getUserDocumentReadiness(
    userId: string
  ): Promise<Array<{ id: string; hasReady: boolean; hasProcessing: boolean }>> {
    const rows = this.conn
      .prepare(
        `SELECT d.id,
          EXISTS(
            SELECT 1 FROM document_versions dv
            WHERE dv.document_id = d.id AND dv.user_id = d.user_id AND dv.is_active = 1 AND dv.status = 'ready'
          ) AS has_ready,
          EXISTS(
            SELECT 1 FROM document_versions dv
            WHERE dv.document_id = d.id AND dv.user_id = d.user_id AND dv.status IN ('queued', 'processing')
          ) AS has_processing
        FROM documents d
        WHERE d.user_id = ?`
      )
      .all(userId) as Array<{ id: string; has_ready: number; has_processing: number }>;

    return rows.map((r) => ({
      id: r.id,
      hasReady: Number(r.has_ready) === 1,
      hasProcessing: Number(r.has_processing) === 1,
    }));
  }

  async recordAskExchange(params: RecordAskExchangeParams): Promise<void> {
    this.withTx((db) => {
      db.prepare(
        'INSERT INTO messages (id, conversation_id, user_id, role, content, citations_json, grounding_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(params.userMsgId, params.convId, params.userId, 'user', params.question, null, null, params.userMsgTime);

      db.prepare(
        'INSERT INTO messages (id, conversation_id, user_id, role, content, citations_json, grounding_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        params.assistantMsgId,
        params.convId,
        params.userId,
        'assistant',
        params.answerMarkdown,
        JSON.stringify(params.citations),
        params.groundingStatus,
        params.assistantMsgTime
      );

      db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
        params.nextTitle,
        params.assistantMsgTime,
        params.convId,
        params.userId
      );
    });
  }

  async getDashboardData(userId: string): Promise<DashboardPayload> {
    const docStats = this.conn
      .prepare(
        `SELECT
          COUNT(DISTINCT d.id) AS total_documents,
          COUNT(DISTINCT CASE WHEN dv.status = 'ready' AND dv.is_active = 1 THEN d.id END) AS indexed_documents,
          COUNT(dv.id) AS total_versions,
          COALESCE(SUM(CASE WHEN dv.is_active = 1 AND dv.status = 'ready' THEN dv.chunk_count ELSE 0 END), 0) AS total_chunks,
          COALESCE(SUM(CASE WHEN dv.is_active = 1 AND dv.status = 'ready' THEN dv.table_count ELSE 0 END), 0) AS total_tables
        FROM documents d
        LEFT JOIN document_versions dv ON d.id = dv.document_id AND dv.user_id = d.user_id
        WHERE d.user_id = ?`
      )
      .get(userId) as Record<string, unknown>;

    const convStats = this.conn
      .prepare(
        `SELECT
          COUNT(DISTINCT c.id) AS total_conversations,
          COUNT(m.id) AS total_messages
        FROM conversations c
        LEFT JOIN messages m ON c.id = m.conversation_id AND m.user_id = c.user_id
        WHERE c.user_id = ?`
      )
      .get(userId) as Record<string, unknown>;

    const recentVersions = this.conn
      .prepare(
        `SELECT dv.id, dv.document_id, d.title, dv.version_number, dv.page_count, dv.table_count, dv.chunk_count, dv.created_at
        FROM document_versions dv
        INNER JOIN documents d ON dv.document_id = d.id
        WHERE dv.user_id = ? AND dv.is_active = 1 AND dv.status = 'ready'
        ORDER BY dv.created_at DESC
        LIMIT 5`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const recentMessages = this.conn
      .prepare(
        `SELECT m.id, m.conversation_id, c.title AS conversation_title, m.content, m.created_at
        FROM messages m
        INNER JOIN conversations c ON m.conversation_id = c.id
        WHERE m.user_id = ? AND m.role = 'user'
        ORDER BY m.created_at DESC
        LIMIT 5`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const activity = [
      ...recentVersions.map((v) => ({
        id: `doc-${v.id}`,
        type: (Number(v.version_number) > 1 ? 'version_updated' : 'document_uploaded') as
          | 'version_updated'
          | 'document_uploaded',
        title: `${v.title} (v${v.version_number})`,
        detail: `${v.page_count} pages · ${v.table_count} tables · ${v.chunk_count} chunks`,
        timestamp: String(v.created_at),
        targetId: String(v.document_id),
      })),
      ...recentMessages.map((m) => ({
        id: `msg-${m.id}`,
        type: 'question_asked' as const,
        title: String(m.content).slice(0, 90),
        detail: `In thread: ${m.conversation_title}`,
        timestamp: String(m.created_at),
        targetId: String(m.conversation_id),
      })),
    ]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 6);

    return {
      stats: {
        totalDocuments: Number(docStats?.total_documents ?? 0),
        indexedDocuments: Number(docStats?.indexed_documents ?? 0),
        totalVersions: Number(docStats?.total_versions ?? 0),
        totalChunks: Number(docStats?.total_chunks ?? 0),
        totalTables: Number(docStats?.total_tables ?? 0),
        totalConversations: Number(convStats?.total_conversations ?? 0),
        totalMessages: Number(convStats?.total_messages ?? 0),
      },
      recentActivity: activity,
    };
  }

  async getMonitorData(userId: string): Promise<MonitorDbPayload> {
    const docCountRow = this.conn
      .prepare('SELECT COUNT(*) AS cnt FROM documents WHERE user_id = ?')
      .get(userId) as { cnt: number } | undefined;

    const jobCounts = this.conn
      .prepare(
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
        WHERE user_id = ?`
      )
      .get(userId) as Record<string, unknown>;

    const recentJobs = this.conn
      .prepare(
        `SELECT
          pj.id, pj.document_id, pj.version_id, d.title AS document_title,
          dv.filename, dv.version_number, pj.status, pj.stage_label, pj.progress_pct,
          pj.attempts, pj.max_attempts, pj.total_chunks, pj.processed_chunks,
          pj.embedding_batches, pj.reused_chunks, pj.error_category, pj.error_message,
          pj.next_retry_at, pj.duration_ms, pj.created_at, pj.updated_at, pj.completed_at
        FROM processing_jobs pj
        INNER JOIN documents d ON pj.document_id = d.id AND d.user_id = pj.user_id
        INNER JOIN document_versions dv ON pj.version_id = dv.id AND dv.user_id = pj.user_id
        WHERE pj.user_id = ?
        ORDER BY pj.updated_at DESC
        LIMIT 30`
      )
      .all(userId) as Array<Record<string, unknown>>;

    return {
      summary: {
        totalDocuments: Number(docCountRow?.cnt ?? 0),
        totalJobs: Number(jobCounts?.total_jobs ?? 0),
        queuedJobs: Number(jobCounts?.queued_jobs ?? 0),
        processingJobs: Number(jobCounts?.processing_jobs ?? 0),
        completedJobs: Number(jobCounts?.completed_jobs ?? 0),
        failedJobs: Number(jobCounts?.failed_jobs ?? 0),
        waitingQuotaJobs: Number(jobCounts?.waiting_quota_jobs ?? 0),
        totalEmbeddingBatches: Number(jobCounts?.total_batches ?? 0),
        totalReusedChunks: Number(jobCounts?.total_reused_chunks ?? 0),
        avgDurationMs: jobCounts?.avg_duration_ms ? Math.round(Number(jobCounts.avg_duration_ms)) : null,
      },
      jobs: recentJobs.map((j) => ({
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
        nextRetryAt: j.next_retry_at ? String(j.next_retry_at) : null,
        durationMs: j.duration_ms !== null && j.duration_ms !== undefined ? Number(j.duration_ms) : null,
        createdAt: String(j.created_at),
        updatedAt: String(j.updated_at),
        completedAt: j.completed_at ? String(j.completed_at) : null,
      })),
    };
  }
}
