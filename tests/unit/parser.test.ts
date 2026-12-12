import { afterEach, describe, expect, it } from 'vitest';
import { resolveBackendConfig } from '../../backend/src/config.ts';
import { formatPgVector, parsePgVector } from '../../backend/src/db/postgres.ts';
import {
  buildEmbeddingBatches,
  classifyGeminiError,
  formatGeminiErrorMessage,
} from '../../backend/src/gemini.ts';
import { parseUploadedDocument } from '../../backend/src/parser.ts';
import { normalizeFamilyKey } from '../../backend/src/rag.ts';
import {
  buildMigratedObjectKey,
  transformChunkForPostgres,
  transformDocumentVersionForPostgres,
} from '../../backend/src/scripts/migrate-sqlite-to-postgres.ts';
import { validateUploadedFileBeforeStorage } from '../../backend/src/storage/validation.ts';
import { buildMinimalDocx, buildTestPdf } from '../fixtures/pdfBuilder.ts';

describe('Document Parser & Table Reconstruction', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('extracts multi-page PDF text with accurate page numbers and reconstructs aligned tables', async () => {
    const pdfBuffer = buildTestPdf([
      [
        { x: 72, y: 730, text: '1. Executive Summary' },
        { x: 72, y: 700, text: 'The annual maintenance retainer for Acme Corp begins January 15, 2026.' },
        // Multi-column table on page 1
        { x: 72, y: 650, text: 'Plan Tier' },
        { x: 240, y: 650, text: 'Monthly Fee' },
        { x: 400, y: 650, text: 'Uptime SLA' },
        { x: 72, y: 632, text: 'Starter' },
        { x: 240, y: 632, text: '$490' },
        { x: 400, y: 632, text: '99.5%' },
        { x: 72, y: 614, text: 'Enterprise' },
        { x: 240, y: 614, text: '$3,200' },
        { x: 400, y: 614, text: '99.99%' },
      ],
      [
        { x: 72, y: 730, text: '2. Termination Clause' },
        { x: 72, y: 700, text: 'Either party may terminate upon 45 days prior written notice.' },
      ],
    ]);

    const parsed = await parseUploadedDocument(pdfBuffer, 'Acme_Contract.pdf', 'application/pdf');
    expect(parsed.pageCount).toBe(2);
    expect(parsed.tableCount).toBeGreaterThanOrEqual(1);

    const tableChunk = parsed.chunks.find((c) => c.chunkType === 'table');
    expect(tableChunk).toBeDefined();
    expect(tableChunk?.pageStart).toBe(1);
    expect(tableChunk?.content).toContain('| Plan Tier | Monthly Fee | Uptime SLA |');
    expect(tableChunk?.content).toContain('| Enterprise | $3,200 | 99.99% |');

    const page2Chunk = parsed.chunks.find((c) => c.pageStart === 2);
    expect(page2Chunk).toBeDefined();
    expect(page2Chunk?.content).toContain('45 days');
  });

  it('parses long 12-page PDFs preserving page numbers across all pages', async () => {
    const pages = Array.from({ length: 12 }, (_, idx) => [
      { x: 72, y: 730, text: `Section ${idx + 1}. Operations Policy` },
      {
        x: 72,
        y: 700,
        text: `Page ${idx + 1} specifies compliance audit control ID CTRL-${100 + idx} with quarterly signoff.`,
      },
    ]);

    const longPdf = buildTestPdf(pages);
    const parsed = await parseUploadedDocument(longPdf, 'Long_Manual.pdf', 'application/pdf');

    expect(parsed.pageCount).toBe(12);
    expect(parsed.chunks.some((c) => c.pageStart === 1)).toBe(true);
    expect(parsed.chunks.some((c) => c.pageStart === 12 && c.content.includes('CTRL-111'))).toBe(true);
  });

  it('splits large CSV tables across chunks while repeating table headers on every chunk', async () => {
    const rows = ['Region,Quarter,Revenue,Margin'];
    for (let i = 1; i <= 80; i++) {
      rows.push(`Region-${i},Q${(i % 4) + 1},$${i * 1000},24.${i % 9}%`);
    }
    const csvBuf = Buffer.from(rows.join('\n'), 'utf8');
    const parsed = await parseUploadedDocument(csvBuf, 'revenue_ledger.csv', 'text/csv');

    expect(parsed.tableCount).toBe(1);
    expect(parsed.chunks.length).toBeGreaterThan(1);
    for (const chunk of parsed.chunks) {
      expect(chunk.chunkType).toBe('table');
      expect(chunk.content).toContain('| Region | Quarter | Revenue | Margin |');
    }
  });

  it('parses DOCX files including embedded tables into Markdown tables', async () => {
    const docxBuf = buildMinimalDocx(
      ['Vendor Security Addendum', 'All subcontractors must comply with SOC 2 Type II controls.'],
      [
        ['Control', 'Owner', 'Cadence'],
        ['Access Review', 'Security Ops', 'Quarterly'],
      ]
    );
    const parsed = await parseUploadedDocument(
      docxBuf,
      'Vendor_Addendum.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    expect(parsed.tableCount).toBe(1);
    expect(parsed.chunks.some((c) => c.content.includes('SOC 2 Type II'))).toBe(true);
    expect(parsed.chunks.some((c) => c.content.includes('| Access Review | Security Ops | Quarterly |'))).toBe(true);
  });

  it('rejects empty 0-byte files cleanly', async () => {
    await expect(
      parseUploadedDocument(Buffer.alloc(0), 'empty.txt', 'text/plain')
    ).rejects.toThrow(/empty/i);
  });

  it('rejects corrupted PDFs cleanly', async () => {
    const garbage = Buffer.from('NOT A VALID PDF %garbage binary data', 'utf8');
    await expect(
      parseUploadedDocument(garbage, 'corrupted.pdf', 'application/pdf')
    ).rejects.toThrow(/corrupted|parse/i);
  });

  it('validates file signatures, empty payloads, and size limits before storage', () => {
    const validPdf = buildTestPdf([[{ x: 72, y: 730, text: 'Valid PDF header' }]]);
    expect(
      validateUploadedFileBeforeStorage({
        buffer: validPdf,
        filename: '../secret/contract.pdf',
        mimeType: 'application/octet-stream',
        maxBytes: 1024 * 1024,
      })
    ).toEqual({ ext: '.pdf', normalizedMimeType: 'application/pdf' });

    const validDocx = buildMinimalDocx(['Hello'], [['Col1', 'Col2']]);
    expect(
      validateUploadedFileBeforeStorage({
        buffer: validDocx,
        filename: 'policy.docx',
        mimeType: 'application/octet-stream',
        maxBytes: 1024 * 1024,
      }).ext
    ).toBe('.docx');

    expect(() =>
      validateUploadedFileBeforeStorage({
        buffer: Buffer.from('not-a-pdf-signature', 'utf8'),
        filename: 'fake.pdf',
        mimeType: 'application/pdf',
        maxBytes: 1024 * 1024,
      })
    ).toThrow(/Invalid PDF signature/i);

    expect(() =>
      validateUploadedFileBeforeStorage({
        buffer: Buffer.from('not-a-zip-docx', 'utf8'),
        filename: 'fake.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        maxBytes: 1024 * 1024,
      })
    ).toThrow(/Invalid DOCX signature/i);

    expect(() =>
      validateUploadedFileBeforeStorage({
        buffer: Buffer.from([0x41, 0x00, 0x42]),
        filename: 'binary.txt',
        mimeType: 'text/plain',
        maxBytes: 1024 * 1024,
      })
    ).toThrow(/binary null bytes/i);

    expect(() =>
      validateUploadedFileBeforeStorage({
        buffer: Buffer.alloc(200),
        filename: 'too_big.txt',
        mimeType: 'text/plain',
        maxBytes: 100,
      })
    ).toThrow(/exceeds the maximum/i);
  });

  it('enforces fail-fast production configuration requirements while permitting dev SQLite fallback', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.DATABASE_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_STORAGE_BUCKET;
    delete process.env.SESSION_SECRET;
    const devCfg = resolveBackendConfig();
    expect(devCfg.databaseUrl).toBeNull();
    expect(devCfg.sessionSecret.length).toBeGreaterThanOrEqual(32);

    // Partial Supabase config fails in any environment
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    expect(() => resolveBackendConfig()).toThrow(/Incomplete Supabase Storage configuration/i);

    // Production requires strong SESSION_SECRET, DATABASE_URL, and full Supabase config
    process.env.NODE_ENV = 'production';
    delete process.env.SUPABASE_URL;
    expect(() => resolveBackendConfig()).toThrow(/SESSION_SECRET/i);

    process.env.SESSION_SECRET = 'a'.repeat(40);
    expect(() => resolveBackendConfig()).toThrow(/DATABASE_URL/i);

    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/foliobrief';
    expect(() => resolveBackendConfig()).toThrow(/Private object storage/i);

    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
    process.env.SUPABASE_STORAGE_BUCKET = 'foliobrief-documents';
    const prodCfg = resolveBackendConfig();
    expect(prodCfg.isProduction).toBe(true);
    expect(prodCfg.databaseUrl).toContain('postgres://');
    expect(prodCfg.supabaseStorageBucket).toBe('foliobrief-documents');
  });

  it('formats and parses pgvector literals and transforms SQLite records for PostgreSQL migration', () => {
    const literal = formatPgVector([0.25, -0.5, 1]);
    expect(literal).toBe('[0.25,-0.5,1]');
    expect(parsePgVector(literal)).toEqual([0.25, -0.5, 1]);

    const key = buildMigratedObjectKey({
      userId: 'user-1',
      documentId: 'doc-2',
      versionId: 'ver-3',
      versionNumber: 2,
      filename: 'MSA_Final.pdf',
    });
    expect(key).toBe('users/user-1/documents/doc-2/v2/ver-3.pdf');

    const mappedVersion = transformDocumentVersionForPostgres(
      {
        id: 'ver-3',
        document_id: 'doc-2',
        user_id: 'user-1',
        version_number: 2,
        is_active: 1,
        filename: 'MSA_Final.pdf',
        mime_type: 'application/pdf',
        file_size: 4096,
        file_path: '/tmp/legacy/MSA_Final.pdf',
        sha256: 'abc123',
        page_count: 5,
        chunk_count: 8,
        table_count: 2,
        doc_type: 'Contract',
        summary: 'Summary text',
        key_topics_json: '["SLA","Renewal"]',
        suggested_questions_json: null,
        status: 'ready',
        processing_stage: 'ready',
        progress_pct: 100,
        error_message: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: null,
      },
      key
    );
    expect(mappedVersion.isActive).toBe(true);
    expect(mappedVersion.filePath).toBe(key);
    expect(mappedVersion.keyTopicsJson).toBe('["SLA","Renewal"]');
    expect(mappedVersion.suggestedQuestionsJson).toBe('[]');
    expect(mappedVersion.updatedAt).toBe('2026-01-01T00:00:00.000Z');

    const mappedChunk = transformChunkForPostgres({
      id: 'chk-1',
      version_id: 'ver-3',
      document_id: 'doc-2',
      user_id: 'user-1',
      chunk_index: 0,
      page_start: 1,
      page_end: 1,
      section_title: 'Intro',
      chunk_type: 'prose',
      content: 'Contract text',
      content_sha256: 'hash',
      embedding_model: 'gemini-embedding-2',
      token_estimate: 10,
      embedding_json: '[0.1,0.2,0.3]',
      created_at: '2026-01-01T00:00:00.000Z',
    });
    expect(mappedChunk.embeddingVectorLiteral).toBe('[0.1,0.2,0.3]');
  });

  it('normalizes document family keys across versioned filenames', () => {
    expect(normalizeFamilyKey('Employee_Handbook_v1.pdf')).toBe('employee-handbook');
    expect(normalizeFamilyKey('Employee Handbook v2.pdf')).toBe('employee-handbook');
    expect(normalizeFamilyKey('Employee-Handbook-final.docx')).toBe('employee-handbook');
  });

  it('formats Gemini 429 RESOURCE_EXHAUSTED JSON errors into concise guidance', () => {
    const rawSdkErr = new Error(
      '{"error":{"code":429,"message":"Embed content requests per minute limit exceeded. Please retry in 57.915s.","status":"RESOURCE_EXHAUSTED"}}'
    );
    const formatted = formatGeminiErrorMessage(rawSdkErr, 'gemini-embedding-2');
    expect(formatted).toContain('rate limit reached');
    expect(formatted).toContain('58s');
    expect(formatted).not.toContain('{');
  });

  it('distinguishes daily quota exhaustion from transient RPM rate limits and billing errors', () => {
    const dailyErr = new Error(
      'Quota exceeded for metric: generativelanguage.googleapis.com/generate_requests_per_model_per_day, quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier'
    );
    const daily = classifyGeminiError(dailyErr, 'gemini-4-hydrogen');
    expect(daily.category).toBe('daily_quota');
    expect(daily.retryable).toBe(false);

    const rpmErr = new Error(
      'Embed content requests per minute limit exceeded. Please retry in 12.2s. status RESOURCE_EXHAUSTED'
    );
    const rpm = classifyGeminiError(rpmErr, 'gemini-embedding-2');
    expect(rpm.category).toBe('rpm_rate_limit');
    expect(rpm.retryable).toBe(true);
    expect(rpm.retryDelaySec).toBe(13);

    const authErr = new Error('401 UNAUTHENTICATED: API key not valid');
    const auth = classifyGeminiError(authErr, 'gemini-embedding-2');
    expect(auth.category).toBe('billing_or_permission');
    expect(auth.retryable).toBe(false);
  });

  it('groups chunks into bounded embedding batches by count and character budget', () => {
    const chunks = Array.from({ length: 120 }, (_, i) => `Chunk ${i}: ${'a'.repeat(500)}`);
    const batches = buildEmbeddingBatches(chunks);
    expect(batches.length).toBe(3);
    expect(batches[0].length).toBe(50);
    expect(batches[1].length).toBe(50);
    expect(batches[2].length).toBe(20);

    const largeChunks = Array.from({ length: 10 }, () => 'b'.repeat(20_000));
    const budgetBatches = buildEmbeddingBatches(largeChunks);
    expect(budgetBatches.length).toBe(5);
    expect(budgetBatches.every((b) => b.length === 2)).toBe(true);
  });
});
