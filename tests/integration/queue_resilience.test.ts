import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../backend/src/app.ts';
import { resolveBackendConfig } from '../../backend/src/config.ts';
import { closeDatabase, getDatabase, initDatabase } from '../../backend/src/db/index.ts';
import { SqliteDatabaseAdapter } from '../../backend/src/db/sqlite.ts';
import {
  getGeminiTelemetry,
  resetGeminiTelemetryForTest,
  setAiClientFactoryForTest,
  type AiClientLike,
} from '../../backend/src/gemini.ts';
import {
  DOC_WORKER_CONCURRENCY,
  getQueueRuntimeStats,
  recoverPendingJobs,
  resetPeakWorkerCountForTest,
  waitForVersionTerminalState,
} from '../../backend/src/queue.ts';
import { buildTestPdf } from '../fixtures/pdfBuilder.ts';

function deterministicVector(seedText: string, dim = 64): number[] {
  const hash = crypto.createHash('sha256').update(seedText).digest();
  const vec: number[] = [];
  for (let i = 0; i < dim; i++) {
    vec.push(((hash[i % hash.length] / 255) - 0.5) * 2);
  }
  return vec;
}

function createMockAiClient(options?: {
  onEmbed?: (callNum: number, contentsCount: number) => void;
  embedHandler?: (callNum: number, texts: string[]) => Promise<Array<{ values: number[] }>>;
  generateHandler?: (promptText: string) => Promise<string>;
}): AiClientLike {
  let embedCallCount = 0;
  return {
    models: {
      embedContent: async (params) => {
        embedCallCount += 1;
        const rawContents = params.contents as Array<{ parts?: Array<{ text?: string }> }> | string;
        const texts = Array.isArray(rawContents)
          ? rawContents.map((c) => c.parts?.map((p) => p.text ?? '').join('') ?? '')
          : [String(rawContents ?? '')];
        options?.onEmbed?.(embedCallCount, texts.length);
        if (options?.embedHandler) {
          return { embeddings: await options.embedHandler(embedCallCount, texts) };
        }
        return {
          embeddings: texts.map((t) => ({ values: deterministicVector(t) })),
        };
      },
      generateContent: async (params) => {
        const contents = String(params.contents ?? '');
        if (options?.generateHandler) {
          return { text: await options.generateHandler(contents) };
        }
        if (contents.includes('Analyze this document excerpt')) {
          return {
            text: JSON.stringify({
              docType: 'Policy',
              summary: 'Deterministic test briefing summary.',
              keyTopics: ['Compliance', 'Operations'],
              suggestedQuestions: ['What are the key requirements?'],
            }),
          };
        }
        return {
          text: JSON.stringify({
            answerMarkdown: 'The value is confirmed in the document [1].',
            groundingStatus: 'grounded',
            citedNumbers: [1],
            unverifiedNotes: '',
          }),
        };
      },
    },
  };
}

function getSqliteRaw() {
  const adapter = getDatabase();
  if (!(adapter instanceof SqliteDatabaseAdapter)) {
    throw new Error('Expected SQLite adapter in local integration test run.');
  }
  return adapter.getRawConnection();
}

const app = createApp();
const createdUserIds: string[] = [];

describe('Async Queue, Batching, Caching & Rate-Limit Resilience (Test Cases C–J)', () => {
  const unique = Date.now();
  let tokenA = '';
  let userAId = '';
  let convAId = '';
  let tokenB = '';
  let userBId = '';

  beforeAll(async () => {
    await initDatabase();

    const resA = await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Queue Tester A', email: `queue_a_${unique}@example.com`, password: 'Password123!' });
    tokenA = resA.body.token;
    userAId = resA.body.user.id;
    createdUserIds.push(userAId);

    const convs = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${tokenA}`);
    convAId = convs.body.conversations[0].id;

    const resB = await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Queue Tester B', email: `queue_b_${unique}@example.com`, password: 'Password123!' });
    tokenB = resB.body.token;
    userBId = resB.body.user.id;
    createdUserIds.push(userBId);
  });

  afterEach(() => {
    setAiClientFactoryForTest(null);
    resetGeminiTelemetryForTest();
  });

  afterAll(async () => {
    setAiClientFactoryForTest(null);
    const db = getDatabase();
    const config = resolveBackendConfig();
    for (const uid of createdUserIds) {
      await db.deleteUser(uid);
      const dir = path.resolve(config.localUploadsDir, uid);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    await closeDatabase();
  });

  it('Test Case C: uploads 5 PDFs concurrently, bounds worker concurrency, batches embeddings, and indexes all cleanly', async () => {
    resetGeminiTelemetryForTest();
    resetPeakWorkerCountForTest();
    let batchCalls = 0;
    setAiClientFactoryForTest(() =>
      createMockAiClient({
        onEmbed: () => {
          batchCalls += 1;
        },
      })
    );

    const req = request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`);

    for (let i = 1; i <= 5; i++) {
      const pdf = buildTestPdf([
        [
          { x: 72, y: 730, text: `Multi-Doc Policy ${i}` },
          { x: 72, y: 700, text: `Clause ${i}.1: Retention window for dataset ${i} is ${i * 30} days.` },
        ],
      ]);
      req.attach('files', pdf, `Policy_Batch_${i}.pdf`);
    }

    const res = await req;
    expect(res.status).toBe(202);
    expect(res.body.results.length).toBe(5);
    expect(res.body.results.every((r: { status: string }) => r.status === 'queued')).toBe(true);

    const terminalStates = await Promise.all(
      res.body.results.map((r: { versionId: string }) => waitForVersionTerminalState(r.versionId, 20_000))
    );
    expect(terminalStates.every((t) => t.status === 'ready')).toBe(true);

    const queueStats = getQueueRuntimeStats();
    expect(queueStats.peakActiveWorkers).toBeLessThanOrEqual(DOC_WORKER_CONCURRENCY);
    expect(batchCalls).toBe(5);

    const monitorRes = await request(app)
      .get('/api/monitor')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(monitorRes.status).toBe(200);
    expect(monitorRes.body.summary.completedJobs).toBe(5);
    expect(monitorRes.body.summary.failedJobs).toBe(0);
  });

  it('Test Case D: retries transient 429 RPM errors with backoff and inserts zero duplicate chunks', async () => {
    resetGeminiTelemetryForTest();
    let embedAttempts = 0;
    setAiClientFactoryForTest(() =>
      createMockAiClient({
        embedHandler: async (_callNum, texts) => {
          embedAttempts += 1;
          if (embedAttempts <= 2) {
            const err = new Error(
              '{"error":{"code":429,"message":"Embed content requests per minute limit exceeded. Please retry in 1s.","status":"RESOURCE_EXHAUSTED"}}'
            );
            throw err;
          }
          return texts.map((t) => ({ values: deterministicVector(t) }));
        },
      })
    );

    const content = Array.from(
      { length: 4 },
      (_, idx) => `Paragraph ${idx + 1}: Retry resilience validation text with unique token RTY-${idx + 1}.`
    ).join('\n\n');

    const up = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', Buffer.from(content, 'utf8'), 'Retry_Test_Doc.txt');
    expect(up.status).toBe(202);
    const versionId = up.body.results[0].versionId;

    const term = await waitForVersionTerminalState(versionId, 20_000);
    expect(term.status).toBe('ready');

    const telem = getGeminiTelemetry();
    expect(telem.retryCount).toBe(2);

    const chunks = getSqliteRaw()
      .prepare('SELECT chunk_index FROM chunks WHERE version_id = ? ORDER BY chunk_index ASC')
      .all(versionId) as Array<{ chunk_index: number }>;
    expect(chunks.length).toBeGreaterThan(0);
    expect(new Set(chunks.map((c) => c.chunk_index)).size).toBe(chunks.length);
  });

  it('Test Case E: transitions to waiting_quota without infinite retries on daily quota exhaustion', async () => {
    resetGeminiTelemetryForTest();
    let embedCalls = 0;
    setAiClientFactoryForTest(() =>
      createMockAiClient({
        embedHandler: async () => {
          embedCalls += 1;
          throw new Error(
            '{"error":{"code":429,"message":"Quota exceeded for metric: EmbedContentRequestsPerDayPerProjectPerModel-FreeTier (PerDay)","status":"RESOURCE_EXHAUSTED"}}'
          );
        },
      })
    );

    const up = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', Buffer.from('Daily quota test document body.', 'utf8'), 'Daily_Quota_Doc.txt');
    expect(up.status).toBe(202);
    const docId = up.body.results[0].documentId;
    const versionId = up.body.results[0].versionId;

    const term = await waitForVersionTerminalState(versionId, 15_000);
    expect(term.status).toBe('waiting_quota');
    expect(term.error_message).toMatch(/daily gemini api quota/i);
    expect(embedCalls).toBe(1);

    setAiClientFactoryForTest(() => createMockAiClient());
    const retryRes = await request(app)
      .post(`/api/documents/${docId}/versions/${versionId}/retry`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(retryRes.status).toBe(202);
    const recovered = await waitForVersionTerminalState(versionId, 15_000);
    expect(recovered.status).toBe('ready');
  });

  it('Test Case F & G & Reuse: recovers interrupted jobs after restart, deduplicates identical uploads, and reuses chunk embeddings', async () => {
    setAiClientFactoryForTest(() => createMockAiClient());

    const dupContent = Buffer.from('Deduplicated Master Policy: All records persist for 7 years.', 'utf8');
    const firstUp = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', dupContent, 'Dedup_Policy.txt');
    expect(firstUp.status).toBe(202);
    const docId = firstUp.body.results[0].documentId;
    const firstVerId = firstUp.body.results[0].versionId;
    await waitForVersionTerminalState(firstVerId, 15_000);

    const secondSameUp = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', dupContent, 'Dedup_Policy.txt');
    expect(secondSameUp.status).toBe(202);
    expect(secondSameUp.body.results[0].status).toBe('duplicate');
    expect(secondSameUp.body.results[0].duplicateReason).toBe('identical_content');

    resetGeminiTelemetryForTest();
    let embeddedTextsOnV2: string[] = [];
    setAiClientFactoryForTest(() =>
      createMockAiClient({
        embedHandler: async (_callNum, texts) => {
          embeddedTextsOnV2 = texts;
          return texts.map((t) => ({ values: deterministicVector(t) }));
        },
      })
    );

    const basePara = 'Shared Baseline Clause: ' + 'Standard compliance text. '.repeat(55);
    const sharedV1 = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', Buffer.from(`${basePara}\n\nOriginal Annex: Value Alpha.`, 'utf8'), 'Shared_Chunks.txt');
    await waitForVersionTerminalState(sharedV1.body.results[0].versionId, 15_000);
    const sharedDocId = sharedV1.body.results[0].documentId;

    embeddedTextsOnV2 = [];
    const sharedV2 = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('targetDocumentId', sharedDocId)
      .attach('files', Buffer.from(`${basePara}\n\nRevised Annex: Value Beta.`, 'utf8'), 'Shared_Chunks_v2.txt');
    await waitForVersionTerminalState(sharedV2.body.results[0].versionId, 15_000);
    expect(getGeminiTelemetry().embeddingChunksReused).toBeGreaterThanOrEqual(1);
    expect(embeddedTextsOnV2.every((t) => !t.includes('Original Annex'))).toBe(true);

    const crashDocRes = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', Buffer.from('Crash Recovery Clause: Backups run nightly at 02:00 UTC.', 'utf8'), 'Crash_Recovery.txt');
    const crashDocId = crashDocRes.body.results[0].documentId;
    const crashVerId = crashDocRes.body.results[0].versionId;
    await waitForVersionTerminalState(crashVerId, 15_000);

    const rawDb = getSqliteRaw();
    rawDb
      .prepare("UPDATE processing_jobs SET status = 'embedding', stage_label = 'Interrupted mid-run' WHERE version_id = ?")
      .run(crashVerId);
    rawDb
      .prepare("UPDATE document_versions SET status = 'processing', processing_stage = 'embedding', is_active = 0 WHERE id = ?")
      .run(crashVerId);
    rawDb
      .prepare(
        `INSERT INTO chunks (id, version_id, document_id, user_id, chunk_index, page_start, page_end, section_title, chunk_type, content, content_sha256, embedding_model, token_estimate, embedding_json, created_at)
        VALUES (?, ?, ?, ?, 99, 1, 1, NULL, 'prose', 'STALE PARTIAL CHUNK', 'stale', 'gemini-embedding-2', 5, '[0.1]', ?)`
      )
      .run(crypto.randomUUID(), crashVerId, crashDocId, userAId, new Date().toISOString());

    const recoveredCount = await recoverPendingJobs();
    expect(recoveredCount).toBe(1);
    const recoveredTerm = await waitForVersionTerminalState(crashVerId, 15_000);
    expect(recoveredTerm.status).toBe('ready');

    const staleCount = rawDb
      .prepare("SELECT COUNT(*) AS cnt FROM chunks WHERE version_id = ? AND content = 'STALE PARTIAL CHUNK'")
      .get(crashVerId) as { cnt: number };
    expect(Number(staleCount.cnt)).toBe(0);

    const docVersions = rawDb
      .prepare('SELECT COUNT(*) AS cnt FROM document_versions WHERE document_id = ?')
      .get(docId) as { cnt: number };
    expect(Number(docVersions.cnt)).toBe(1);
  });

  it('Test Case H, I & J: preserves active v1 while v2 fails, blocks unready chat with 409, isolates users, and keeps valid docs usable when another fails', async () => {
    setAiClientFactoryForTest(() => createMockAiClient());

    const validV1 = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', Buffer.from('Contract SLA: Priority support is 30 minutes.', 'utf8'), 'SLA_Contract.txt');
    const slaDocId = validV1.body.results[0].documentId;
    const slaV1Id = validV1.body.results[0].versionId;
    await waitForVersionTerminalState(slaV1Id, 15_000);

    // Structurally corrupted PDF with valid %PDF- header passes pre-storage check, then fails in pdfjs worker
    const corruptV2 = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('targetDocumentId', slaDocId)
      .attach('files', Buffer.from('%PDF-1.4\n%corrupt_v2_unreadable_payload'), 'SLA_Contract_v2.pdf');
    expect(corruptV2.status).toBe(202);
    const slaV2Id = corruptV2.body.results[0].versionId;
    const v2State = await waitForVersionTerminalState(slaV2Id, 15_000);
    expect(v2State.status).toBe('failed');

    const rawDb = getSqliteRaw();
    const v1Row = rawDb
      .prepare('SELECT is_active, status FROM document_versions WHERE id = ?')
      .get(slaV1Id) as { is_active: number; status: string };
    expect(v1Row.is_active).toBe(1);
    expect(v1Row.status).toBe('ready');

    const askSla = await request(app)
      .post(`/api/conversations/${convAId}/ask`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ question: 'What is the Priority support SLA?', scopeDocumentIds: [slaDocId] });
    expect(askSla.status).toBe(200);
    expect(askSla.body.assistantMessage.citations[0].versionNumber).toBe(1);

    const bConvs = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${tokenB}`);
    const convBId = bConvs.body.conversations[0].id;

    const bCorrupt = await request(app)
      .post('/api/documents/upload')
      .set('Authorization', `Bearer ${tokenB}`)
      .attach('files', Buffer.from('%PDF-1.4\n%corrupt_pdf_only'), 'Only_Corrupt.pdf');
    expect(bCorrupt.status).toBe(202);
    const bCorruptVerId = bCorrupt.body.results[0].versionId;
    await waitForVersionTerminalState(bCorruptVerId, 15_000);

    const bAskUnready = await request(app)
      .post(`/api/conversations/${convBId}/ask`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ question: 'Anything in here?' });
    expect(bAskUnready.status).toBe(409);

    const bRetryA = await request(app)
      .post(`/api/documents/${slaDocId}/versions/${slaV2Id}/retry`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bRetryA.status).toBe(404);

    const bMon = await request(app)
      .get('/api/monitor')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bMon.status).toBe(200);
    expect(bMon.body.jobs.every((j: { filename: string }) => j.filename === 'Only_Corrupt.pdf')).toBe(true);
  });

  it('auto-names conversations from searched questions, backfills legacy default titles, and preserves manual renames', async () => {
    setAiClientFactoryForTest(() => createMockAiClient());

    const createRes = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expect(createRes.status).toBe(201);
    const freshConvId = createRes.body.conversation.id as string;
    expect(createRes.body.conversation.title).toBe('New conversation');

    const askRes = await request(app)
      .post(`/api/conversations/${freshConvId}/ask`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ question: '  what is the priority support response time for enterprise customers?  ' });
    expect(askRes.status).toBe(200);
    expect(askRes.body.conversation).toBeDefined();
    expect(askRes.body.conversation.title).toBe('What is the priority support response time for…');

    const legacyId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const rawDb = getSqliteRaw();
    rawDb
      .prepare('INSERT INTO conversations (id, user_id, title, scope_document_ids_json, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)')
      .run(legacyId, userAId, 'New research thread', nowIso, nowIso);
    rawDb
      .prepare('INSERT INTO messages (id, conversation_id, user_id, role, content, citations_json, grounding_status, created_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)')
      .run(crypto.randomUUID(), legacyId, userAId, 'user', 'internship stipend and role details', nowIso);

    const listRes = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listRes.status).toBe(200);
    const backfilled = (listRes.body.conversations as Array<{ id: string; title: string }>).find(
      (c) => c.id === legacyId
    );
    expect(backfilled?.title).toBe('Internship stipend and role details');

    const renameRes = await request(app)
      .patch(`/api/conversations/${freshConvId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Enterprise SLA Review' });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.conversation.title).toBe('Enterprise SLA Review');

    const followUp = await request(app)
      .post(`/api/conversations/${freshConvId}/ask`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ question: 'Another question in renamed thread' });
    expect(followUp.status).toBe(200);
    expect(followUp.body.conversation.title).toBe('Enterprise SLA Review');
  });
});
