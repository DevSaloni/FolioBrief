import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { requireAuth, type AuthenticatedRequest } from '../auth.ts';
import { getDatabase } from '../db/index.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import { kickQueueWorker, retryDocumentJob } from '../queue.ts';
import {
  activateDocumentVersion,
  enqueueDocumentForUser,
  hardDeleteDocument,
  hardDeleteVersion,
} from '../rag.ts';
import { ALLOWED_UPLOAD_EXTENSIONS, getStorage } from '../storage/index.ts';

export const MAX_UPLOAD_MB = Math.max(1, Math.min(200, Number(process.env.MAX_UPLOAD_MB || 50)));
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const MAX_FILES_PER_BATCH = Math.max(1, Math.min(50, Number(process.env.MAX_FILES_PER_BATCH || 20)));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: MAX_FILES_PER_BATCH,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      cb(
        new HttpError(
          400,
          `Unsupported file type "${ext || 'unknown'}". Supported: PDF, DOCX, CSV, TSV, MD, TXT, JSON, HTML.`
        )
      );
      return;
    }
    cb(null, true);
  },
});

export function createDocumentsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const { documents: docs, versions } = await db.listUserDocumentsWithVersions(req.user!.id);

      const versionsByDoc = new Map<string, typeof versions>();
      for (const v of versions) {
        const list = versionsByDoc.get(v.documentId) ?? [];
        list.push(v);
        versionsByDoc.set(v.documentId, list);
      }

      const payload = docs.map((d) => {
        const docVersions = versionsByDoc.get(d.id) ?? [];
        const activeVersion = docVersions.find((v) => v.isActive && v.status === 'ready') ?? null;
        const latestVersion = docVersions[0] ?? null;

        return {
          id: d.id,
          familyKey: d.familyKey,
          title: d.title,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          activeVersion,
          latestVersion,
          versions: docVersions,
        };
      });

      res.json({
        documents: payload,
        limits: {
          maxUploadMb: MAX_UPLOAD_MB,
          maxFilesPerBatch: MAX_FILES_PER_BATCH,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/upload', (req: AuthenticatedRequest, res, next) => {
    upload.array('files', MAX_FILES_PER_BATCH)(req, res, (uploadErr) => {
      void (async () => {
        if (uploadErr) {
          throw uploadErr instanceof HttpError
            ? uploadErr
            : new HttpError(
                uploadErr &&
                  typeof uploadErr === 'object' &&
                  'code' in uploadErr &&
                  (uploadErr as { code?: string }).code === 'LIMIT_FILE_SIZE'
                  ? 413
                  : 400,
                uploadErr instanceof Error ? uploadErr.message : 'File upload failed'
              );
        }

        const files = req.files as Express.Multer.File[] | undefined;
        if (!files || files.length === 0) {
          throw new HttpError(400, 'Please select at least one file to upload.');
        }

        const targetDocumentId =
          typeof req.body?.targetDocumentId === 'string' && req.body.targetDocumentId.trim()
            ? req.body.targetDocumentId.trim()
            : undefined;

        if (targetDocumentId && files.length > 1) {
          throw new HttpError(400, 'Please upload one file when replacing a specific document version.');
        }

        const userId = req.user!.id;
        const results: Array<{
          filename: string;
          status: 'queued' | 'duplicate' | 'error';
          duplicateReason?: 'identical_content' | 'already_processing';
          documentId?: string;
          versionId?: string;
          versionNumber?: number;
          title?: string;
          jobId?: string | null;
          supersededPreviousVersion?: boolean;
          error?: string;
        }> = [];

        let anyQueued = false;
        for (const file of files) {
          try {
            const enqueued = await enqueueDocumentForUser({
              userId,
              buffer: file.buffer,
              filename: file.originalname,
              mimeType: file.mimetype || 'application/octet-stream',
              targetDocumentId,
              maxUploadBytes: MAX_UPLOAD_BYTES,
            });
            if (enqueued.status === 'queued') {
              anyQueued = true;
            }
            results.push({
              filename: file.originalname,
              ...enqueued,
            });
          } catch (err) {
            results.push({
              filename: file.originalname,
              status: 'error',
              error: err instanceof Error ? err.message : 'Failed to validate file for upload',
            });
          }
        }

        if (anyQueued) {
          kickQueueWorker();
        }

        const anyAccepted = results.some((r) => r.status === 'queued' || r.status === 'duplicate');
        if (anyAccepted) {
          res.status(202).json({ results });
        } else {
          const errorMessage = results
            .map((r) => `${r.filename}: ${r.error ?? 'Failed to process file'}`)
            .join(' · ');
          res.status(400).json({ error: errorMessage, results });
        }
      })().catch(next);
    });
  });

  router.post('/:documentId/versions/:versionId/retry', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ok = await retryDocumentJob(
        req.user!.id,
        String(req.params.documentId),
        String(req.params.versionId)
      );
      if (!ok) {
        throw new HttpError(404, 'Retryable processing job not found for this document version.');
      }
      res.status(202).json({ ok: true, status: 'queued' });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:documentId/versions/:versionId/chunks', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const userId = req.user!.id;
      const documentId = String(req.params.documentId);
      const versionId = String(req.params.versionId);

      const versionRow = await db.getDocumentVersionForUser(versionId, documentId, userId);
      if (!versionRow) {
        throw new HttpError(404, 'Document version not found.');
      }

      const chunks = await db.getVersionChunksForUser(versionId, documentId, userId);
      res.json({
        version: versionRow,
        chunks,
      });
    } catch (err) {
      next(err);
    }
  });

  // Owner-only private file download (proxy stream or short-lived signed URL when ?mode=signed-url)
  router.get('/:documentId/versions/:versionId/file', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const storage = getStorage();
      const userId = req.user!.id;
      const documentId = String(req.params.documentId);
      const versionId = String(req.params.versionId);

      const record = await db.getVersionFileRecordForUser(versionId, documentId, userId);
      if (!record) {
        throw new HttpError(404, 'Document version not found.');
      }

      if (req.query.mode === 'signed-url') {
        const signedUrl = await storage.createSignedDownloadUrl({
          userId,
          key: record.filePath,
          filename: record.filename,
          expiresInSeconds: 120,
        });
        if (signedUrl) {
          res.json({
            signedUrl,
            expiresInSeconds: 120,
            filename: record.filename,
          });
          return;
        }
      }

      let downloaded;
      try {
        downloaded = await storage.getObject({ userId, key: record.filePath });
      } catch {
        throw new HttpError(404, 'Stored source file no longer exists.');
      }

      res.setHeader('Content-Type', record.mimeType || downloaded.contentType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${record.filename.replace(/["\r\n]/g, '_')}"`
      );
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(downloaded.buffer);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:documentId/versions/:versionId/activate', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ok = await activateDocumentVersion(
        req.user!.id,
        String(req.params.documentId),
        String(req.params.versionId)
      );
      if (!ok) {
        throw new HttpError(404, 'Ready document version not found.');
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:documentId', async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await hardDeleteDocument(req.user!.id, String(req.params.documentId));
      if (!result.deleted) {
        throw new HttpError(404, 'Document not found.');
      }
      res.json({
        ok: true,
        chunksPurged: result.chunksPurged,
        filesPurged: result.filesPurged,
        pendingStorageDeletions: result.pendingStorageDeletions,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:documentId/versions/:versionId', async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await hardDeleteVersion(
        req.user!.id,
        String(req.params.documentId),
        String(req.params.versionId)
      );
      if (!result.deleted) {
        throw new HttpError(404, 'Document version not found.');
      }
      res.json({
        ok: true,
        documentDeleted: result.documentDeleted,
        chunksPurged: result.chunksPurged,
        filesPurged: result.filesPurged,
        pendingStorageDeletions: result.pendingStorageDeletions,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
