import crypto from 'node:crypto';
import path from 'node:path';
import { getDatabase } from './db/index.ts';
import {
  EMBEDDING_MODEL,
  embedTexts,
  generateDocumentBriefing,
  recordReusedEmbeddingChunks,
} from './gemini.ts';
import { parseUploadedDocument } from './parser.ts';
import {
  getStorage,
  sanitizeUploadFilename,
  validateUploadedFileBeforeStorage,
} from './storage/index.ts';

export interface ActiveChunkRow {
  id: string;
  versionId: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: string;
  content: string;
  embedding: number[];
}

export interface RetrievedChunk extends ActiveChunkRow {
  citationNumber: number;
  score: number;
  semanticScore: number;
  lexicalScore: number;
}

export interface EnqueueUploadResult {
  status: 'queued' | 'duplicate';
  duplicateReason?: 'identical_content' | 'already_processing';
  documentId: string;
  versionId: string;
  versionNumber: number;
  title: string;
  jobId: string | null;
  supersededPreviousVersion: boolean;
}

const DEFAULT_MAX_UPLOAD_BYTES = Math.max(1, Math.min(200, Number(process.env.MAX_UPLOAD_MB || 50))) * 1024 * 1024;

export function normalizeFamilyKey(filename: string): string {
  const base = path.basename(filename, path.extname(filename));
  const stripped = base
    .replace(/[_\-\s]+(?:v(?:er(?:sion)?)?\s*\d+(?:\.\d+)*|rev\s*\d+|final|draft|updated|copy)$/i, '')
    .replace(/\s*\(\d+\)$/, '')
    .trim()
    .toLowerCase();
  const slug = stripped.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || `doc-${crypto.createHash('sha1').update(filename).digest('hex').slice(0, 8)}`;
}

export function deriveReadableTitle(filename: string): string {
  const base = path.basename(filename, path.extname(filename));
  return (
    base
      .replace(/[_\-\s]+(?:v(?:er(?:sion)?)?\s*\d+(?:\.\d+)*|rev\s*\d+)$/i, '')
      .replace(/\s*\(\d+\)$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim() || filename
  );
}

export async function enqueueDocumentForUser(params: {
  userId: string;
  buffer: Buffer;
  filename: string;
  mimeType: string;
  targetDocumentId?: string;
  maxUploadBytes?: number;
}): Promise<EnqueueUploadResult> {
  const { userId, buffer, targetDocumentId } = params;
  const safeFilename = sanitizeUploadFilename(params.filename);

  // Validate file extension, non-empty payload, size limit, and magic bytes BEFORE storing anywhere
  const { normalizedMimeType } = validateUploadedFileBeforeStorage({
    buffer,
    filename: safeFilename,
    mimeType: params.mimeType || 'application/octet-stream',
    maxBytes: params.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES,
  });

  const db = getDatabase();
  const storage = getStorage();
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const now = new Date().toISOString();
  const familyKey = normalizeFamilyKey(safeFilename);

  const existingDoc = targetDocumentId
    ? await db.findDocumentByIdForUser(targetDocumentId, userId)
    : await db.findDocumentByFamilyKeyForUser(familyKey, userId);

  if (targetDocumentId && !existingDoc) {
    throw new Error('Target document not found for this account.');
  }

  if (existingDoc) {
    const inFlightSameHash = await db.findInFlightSameHashVersion(existingDoc.id, userId, sha256);
    if (inFlightSameHash) {
      return {
        status: 'duplicate',
        duplicateReason: 'already_processing',
        documentId: existingDoc.id,
        versionId: inFlightSameHash.versionId,
        versionNumber: inFlightSameHash.versionNumber,
        title: existingDoc.title,
        jobId: inFlightSameHash.jobId,
        supersededPreviousVersion: false,
      };
    }

    const readySameHash = await db.findReadyActiveSameHashVersion(existingDoc.id, userId, sha256);
    if (readySameHash) {
      return {
        status: 'duplicate',
        duplicateReason: 'identical_content',
        documentId: existingDoc.id,
        versionId: readySameHash.versionId,
        versionNumber: readySameHash.versionNumber,
        title: existingDoc.title,
        jobId: null,
        supersededPreviousVersion: false,
      };
    }
  }

  const documentId = existingDoc?.id ?? crypto.randomUUID();
  const title = existingDoc?.title ?? deriveReadableTitle(safeFilename);
  const versionId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const versionNumber = existingDoc ? await db.getNextVersionNumber(documentId, userId) : 1;

  const storageKey = storage.buildObjectKey({
    userId,
    documentId,
    versionId,
    versionNumber,
    filename: safeFilename,
  });

  await storage.putObject({
    userId,
    key: storageKey,
    body: buffer,
    contentType: normalizedMimeType,
  });

  try {
    await db.createQueuedVersionAndJob({
      userId,
      documentId,
      isNewDocument: !existingDoc,
      familyKey,
      title,
      versionId,
      versionNumber,
      filename: safeFilename,
      mimeType: normalizedMimeType,
      fileSize: buffer.byteLength,
      filePath: storageKey,
      sha256,
      jobId,
      now,
    });
  } catch (err) {
    // Roll back uploaded object if DB transaction fails
    await storage.deleteObject({ userId, key: storageKey }).catch((cleanupErr) => {
      console.warn(
        '[storage] rollback deleteObject failed:',
        cleanupErr instanceof Error ? cleanupErr.message : cleanupErr
      );
    });
    throw err;
  }

  return {
    status: 'queued',
    documentId,
    versionId,
    versionNumber,
    title,
    jobId,
    supersededPreviousVersion: versionNumber > 1,
  };
}

export async function processQueuedJob(jobId: string): Promise<void> {
  const startedMs = Date.now();
  const db = getDatabase();
  const storage = getStorage();

  const job = await db.getJobWithVersion(jobId);
  if (!job) {
    return;
  }

  const { userId, documentId, versionId } = job;

  await db.updateProcessingStage({
    jobId,
    versionId,
    userId,
    jobStatus: 'extracting',
    versionStatus: 'processing',
    stage: 'extracting',
    stageLabel: 'Extracting text and tables',
    progressPct: 15,
    now: new Date().toISOString(),
  });

  const downloaded = await storage.getObject({ userId, key: job.filePath });
  const parsed = await parseUploadedDocument(downloaded.buffer, job.filename, job.mimeType);

  await db.updateProcessingStage({
    jobId,
    versionId,
    userId,
    jobStatus: 'chunking',
    versionStatus: 'processing',
    stage: 'chunking',
    stageLabel: `Preparing ${parsed.chunks.length} page-aware chunks`,
    progressPct: 35,
    now: new Date().toISOString(),
    extraJobFields: { totalChunks: parsed.chunks.length },
  });

  await db.updateVersionDocumentStats({
    versionId,
    userId,
    pageCount: parsed.pageCount,
    tableCount: parsed.tableCount,
    now: new Date().toISOString(),
  });

  const chunkPayloads = parsed.chunks.map((c) => {
    const text = `${c.sectionTitle ? `Section: ${c.sectionTitle}\n` : ''}${c.content}`;
    const contentSha256 = crypto.createHash('sha256').update(text).digest('hex');
    return { text, contentSha256 };
  });

  const cachedByHash = await db.lookupUserCachedEmbeddings(
    userId,
    EMBEDDING_MODEL,
    chunkPayloads.map((p) => p.contentSha256)
  );

  const finalVectors: Array<number[] | null> = new Array(chunkPayloads.length).fill(null);
  const missingIndices: number[] = [];
  const missingTexts: string[] = [];
  let reusedCount = 0;

  for (let i = 0; i < chunkPayloads.length; i++) {
    const cached = cachedByHash.get(chunkPayloads[i].contentSha256);
    if (cached) {
      finalVectors[i] = cached;
      reusedCount += 1;
    } else {
      missingIndices.push(i);
      missingTexts.push(chunkPayloads[i].text);
    }
  }

  if (reusedCount > 0) {
    recordReusedEmbeddingChunks(reusedCount);
  }

  await db.updateProcessingStage({
    jobId,
    versionId,
    userId,
    jobStatus: 'embedding',
    versionStatus: 'processing',
    stage: 'embedding',
    stageLabel:
      missingTexts.length === 0
        ? `Reused ${reusedCount} cached embeddings`
        : `Generating embeddings (${reusedCount} cached, ${missingTexts.length} to embed)`,
    progressPct: 45,
    now: new Date().toISOString(),
    extraJobFields: {
      totalChunks: parsed.chunks.length,
      processedChunks: reusedCount,
      reusedChunks: reusedCount,
    },
  });

  const [newVectors, briefing] = await Promise.all([
    missingTexts.length > 0
      ? embedTexts(missingTexts, 'RETRIEVAL_DOCUMENT', {
          onBatchComplete: ({ batchIndex, totalBatches, embeddedCount }) => {
            const totalDone = reusedCount + embeddedCount;
            const pct = Math.min(88, 45 + Math.round((totalDone / Math.max(1, parsed.chunks.length)) * 43));
            void db
              .updateProcessingStage({
                jobId,
                versionId,
                userId,
                jobStatus: 'embedding',
                versionStatus: 'processing',
                stage: 'embedding',
                stageLabel: `Generating embeddings (batch ${batchIndex}/${totalBatches})`,
                progressPct: pct,
                now: new Date().toISOString(),
                extraJobFields: {
                  processedChunks: totalDone,
                  embeddingBatches: batchIndex,
                  reusedChunks: reusedCount,
                },
              })
              .catch(() => {
                // Ignore mid-batch progress race if version was concurrently deleted
              });
          },
        })
      : Promise.resolve([] as number[][]),
    generateDocumentBriefing(job.filename, parsed.sampleText).catch(() => ({
      docType: 'Document',
      summary: 'Uploaded document parsed and indexed for grounded retrieval.',
      keyTopics: [],
      suggestedQuestions: [],
    })),
  ]);

  for (let i = 0; i < missingIndices.length; i++) {
    finalVectors[missingIndices[i]] = newVectors[i] ?? null;
  }

  let expectedDim: number | null = null;
  for (let i = 0; i < finalVectors.length; i++) {
    const vec = finalVectors[i];
    if (!vec || vec.length === 0) {
      throw new Error(`Missing embedding vector for chunk ${i + 1} before indexing.`);
    }
    if (expectedDim === null) {
      expectedDim = vec.length;
    } else if (vec.length !== expectedDim) {
      throw new Error(
        `Incompatible embedding dimension at chunk ${i + 1}: expected ${expectedDim}, got ${vec.length}.`
      );
    }
  }

  await db.updateProcessingStage({
    jobId,
    versionId,
    userId,
    jobStatus: 'indexing',
    versionStatus: 'processing',
    stage: 'indexing',
    stageLabel: 'Storing searchable chunks and activating version',
    progressPct: 94,
    now: new Date().toISOString(),
  });

  const completedAt = new Date().toISOString();
  const durationMs = Math.max(1, Date.now() - startedMs);

  await db.completeVersionIndexing({
    jobId,
    documentId,
    versionId,
    userId,
    pageCount: parsed.pageCount,
    tableCount: parsed.tableCount,
    docType: briefing.docType,
    summary: briefing.summary,
    keyTopics: briefing.keyTopics,
    suggestedQuestions: briefing.suggestedQuestions,
    reusedCount,
    completedAt,
    durationMs,
    chunks: parsed.chunks.map((ch, i) => ({
      id: crypto.randomUUID(),
      chunkIndex: ch.chunkIndex,
      pageStart: ch.pageStart,
      pageEnd: ch.pageEnd,
      sectionTitle: ch.sectionTitle,
      chunkType: ch.chunkType,
      content: ch.content,
      contentSha256: chunkPayloads[i].contentSha256,
      embeddingModel: EMBEDDING_MODEL,
      tokenEstimate: ch.tokenEstimate,
      embedding: finalVectors[i]!,
    })),
  });
}

export async function activateDocumentVersion(
  userId: string,
  documentId: string,
  versionId: string
): Promise<boolean> {
  return await getDatabase().activateDocumentVersion(
    userId,
    documentId,
    versionId,
    new Date().toISOString()
  );
}

async function deleteStorageKeysWithRetryTracking(
  userId: string,
  fileKeys: string[]
): Promise<{ filesPurged: number; pendingStorageDeletions: number }> {
  const db = getDatabase();
  const storage = getStorage();
  let filesPurged = 0;
  let pendingStorageDeletions = 0;

  for (const key of fileKeys) {
    if (!key) continue;
    try {
      const removed = await storage.deleteObject({ userId, key });
      if (removed) {
        filesPurged += 1;
      }
    } catch (err) {
      pendingStorageDeletions += 1;
      const msg = err instanceof Error ? err.message : 'Object storage deletion error';
      console.warn(`[storage] failed deleting key="${key}", queued for retry: ${msg}`);
      await db.recordPendingStorageDeletion(userId, key, msg, new Date().toISOString());
    }
  }

  return { filesPurged, pendingStorageDeletions };
}

export async function processPendingStorageDeletions(): Promise<number> {
  const db = getDatabase();
  const storage = getStorage();
  const pending = await db.listPendingStorageDeletions(25);
  let cleaned = 0;

  for (const item of pending) {
    try {
      await storage.deleteObject({ userId: item.userId, key: item.storageKey });
      await db.removePendingStorageDeletion(item.id);
      cleaned += 1;
    } catch {
      // Leave queued for next retry pass
    }
  }
  return cleaned;
}

export async function hardDeleteDocument(
  userId: string,
  documentId: string
): Promise<{
  deleted: boolean;
  filesPurged: number;
  chunksPurged: number;
  pendingStorageDeletions: number;
}> {
  const db = getDatabase();
  const dbResult = await db.hardDeleteDocument(userId, documentId);
  if (!dbResult.deleted) {
    return {
      deleted: false,
      filesPurged: 0,
      chunksPurged: 0,
      pendingStorageDeletions: 0,
    };
  }

  const storageRes = await deleteStorageKeysWithRetryTracking(userId, dbResult.fileKeys);
  return {
    deleted: true,
    filesPurged: storageRes.filesPurged,
    chunksPurged: dbResult.chunksPurged,
    pendingStorageDeletions: storageRes.pendingStorageDeletions,
  };
}

export async function hardDeleteVersion(
  userId: string,
  documentId: string,
  versionId: string
): Promise<{
  deleted: boolean;
  documentDeleted: boolean;
  filesPurged: number;
  chunksPurged: number;
  pendingStorageDeletions: number;
}> {
  const db = getDatabase();
  const dbResult = await db.hardDeleteVersion(userId, documentId, versionId);
  if (!dbResult.deleted) {
    return {
      deleted: false,
      documentDeleted: false,
      filesPurged: 0,
      chunksPurged: 0,
      pendingStorageDeletions: 0,
    };
  }

  const storageRes = await deleteStorageKeysWithRetryTracking(userId, dbResult.fileKeys);
  return {
    deleted: true,
    documentDeleted: dbResult.documentDeleted,
    filesPurged: storageRes.filesPurged,
    chunksPurged: dbResult.chunksPurged,
    pendingStorageDeletions: storageRes.pendingStorageDeletions,
  };
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'that',
  'this', 'it', 'what', 'which', 'who', 'whom', 'where', 'when', 'why', 'how', 'do',
  'does', 'did', 'can', 'could', 'would', 'should', 'will', 'my', 'our', 'your',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.%$-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

export async function retrieveActiveChunks(params: {
  userId: string;
  query: string;
  scopeDocumentIds?: string[];
  topK?: number;
}): Promise<RetrievedChunk[]> {
  const { userId, query, scopeDocumentIds, topK = 8 } = params;
  const db = getDatabase();

  const [queryVec] = await embedTexts([query], 'RETRIEVAL_QUERY');
  const candidates = await db.searchActiveChunksHybrid({
    userId,
    embeddingModel: EMBEDDING_MODEL,
    queryVector: queryVec,
    scopeDocumentIds,
  });

  if (candidates.length === 0) return [];

  const queryTerms = tokenize(query);
  const docTokensList = candidates.map((r) =>
    tokenize(`${r.documentTitle} ${r.sectionTitle ?? ''} ${r.content}`)
  );
  const avgDocLen =
    docTokensList.reduce((sum, toks) => sum + toks.length, 0) / Math.max(1, docTokensList.length);

  const df = new Map<string, number>();
  for (const toks of docTokensList) {
    const unique = new Set(toks);
    for (const term of unique) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }

  const N = docTokensList.length;
  const k1 = 1.4;
  const b = 0.75;

  const bm25Scores = docTokensList.map((toks) => {
    if (queryTerms.length === 0 || toks.length === 0) return 0;
    const tfMap = new Map<string, number>();
    for (const t of toks) tfMap.set(t, (tfMap.get(t) ?? 0) + 1);

    let score = 0;
    for (const term of queryTerms) {
      const tf = tfMap.get(term) ?? 0;
      if (tf === 0) continue;
      const nq = df.get(term) ?? 0;
      const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1);
      const denom = tf + k1 * (1 - b + (b * toks.length) / avgDocLen);
      score += idf * ((tf * (k1 + 1)) / denom);
    }
    return score;
  });

  const maxBm25 = Math.max(0.0001, ...bm25Scores);

  const scored = candidates.map((row, idx) => {
    const isCompatibleModel = !row.embeddingModel || row.embeddingModel === EMBEDDING_MODEL;
    const semanticScore = !isCompatibleModel
      ? 0
      : typeof row.semanticScore === 'number'
      ? row.semanticScore
      : cosineSimilarity(queryVec, row.embedding ?? []);
    const lexicalScore = bm25Scores[idx] / maxBm25;
    const score = semanticScore * 0.74 + lexicalScore * 0.26;

    return {
      id: row.id,
      versionId: row.versionId,
      documentId: row.documentId,
      documentTitle: row.documentTitle,
      versionNumber: row.versionNumber,
      pageStart: row.pageStart,
      pageEnd: row.pageEnd,
      sectionTitle: row.sectionTitle,
      chunkType: row.chunkType,
      content: row.content,
      embedding: row.embedding ?? [],
      score,
      semanticScore,
      lexicalScore,
    };
  });

  scored.sort((a, bScore) => bScore.score - a.score);

  const relevant = scored.filter((item) => item.semanticScore >= 0.28 || item.lexicalScore >= 0.35);
  const selected = (relevant.length > 0 ? relevant : scored.slice(0, 2)).slice(0, topK);

  if (selected.length > 0 && selected[0].semanticScore < 0.24 && selected[0].lexicalScore < 0.25) {
    return [];
  }

  return selected.map((item, idx) => ({
    ...item,
    citationNumber: idx + 1,
  }));
}
