import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../auth.ts';
import { getDatabase } from '../db/index.ts';
import { generateGroundedAnswer } from '../gemini.ts';
import { HttpError } from '../middleware/errorHandler.ts';
import { retrieveActiveChunks } from '../rag.ts';

const createConvSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scopeDocumentIds: z.array(z.string().min(1)).optional(),
});

const patchConvSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  scopeDocumentIds: z.array(z.string().min(1)).optional(),
});

const askSchema = z.object({
  question: z.string().trim().min(1, 'Please enter a question.').max(4000),
  scopeDocumentIds: z.array(z.string().min(1)).optional(),
});

const DEFAULT_CONVERSATION_TITLES = new Set([
  '',
  'new research thread',
  'new conversation',
  'untitled conversation',
]);

export function isDefaultConversationTitle(title: string | null | undefined): boolean {
  return DEFAULT_CONVERSATION_TITLES.has((title ?? '').trim().toLowerCase());
}

export function deriveConversationTitle(question: string): string {
  const normalized = question
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();

  if (!normalized) return 'Document conversation';

  const formatted = normalized.charAt(0).toUpperCase() + normalized.slice(1);
  const maxLen = 56;
  if (formatted.length <= maxLen) return formatted;

  const sliced = formatted.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const cleanCut = lastSpace >= 20 ? sliced.slice(0, lastSpace) : sliced;
  return `${cleanCut.replace(/[,:;.\-\s]+$/g, '')}…`;
}

export function createConversationsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const userId = req.user!.id;
      const rows = await db.listConversations(userId);

      const conversations = await Promise.all(
        rows.map(async (c) => {
          let resolvedTitle = c.title;
          if (isDefaultConversationTitle(c.title) && c.firstUserMessage?.trim()) {
            resolvedTitle = deriveConversationTitle(c.firstUserMessage);
            await db.updateConversationTitle(c.id, userId, resolvedTitle);
          }

          return {
            id: c.id,
            title: resolvedTitle,
            scopeDocumentIds: c.scopeDocumentIds,
            messageCount: c.messageCount,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
          };
        })
      );

      res.json({ conversations });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const { title, scopeDocumentIds } = createConvSchema.parse(req.body ?? {});
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const safeTitle = title ?? 'New conversation';
      const safeScope = await db.filterOwnedDocumentIds(req.user!.id, scopeDocumentIds ?? []);

      const created = await db.createConversation({
        id,
        userId: req.user!.id,
        title: safeTitle,
        scopeDocumentIds: safeScope,
        now,
      });

      res.status(201).json({
        conversation: {
          id: created.id,
          title: created.title,
          scopeDocumentIds: created.scopeDocumentIds,
          messageCount: created.messageCount,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const convId = String(req.params.id);
      const userId = req.user!.id;
      const existing = await db.findConversationForUser(convId, userId);

      if (!existing) {
        throw new HttpError(404, 'Conversation not found.');
      }

      const { title, scopeDocumentIds } = patchConvSchema.parse(req.body ?? {});
      const nextTitle = title ?? existing.title;
      const nextScope =
        scopeDocumentIds !== undefined
          ? await db.filterOwnedDocumentIds(userId, scopeDocumentIds)
          : existing.scopeDocumentIds;
      const now = new Date().toISOString();

      await db.updateConversation({
        convId,
        userId,
        title: nextTitle,
        scopeDocumentIds: nextScope,
        now,
      });

      res.json({
        ok: true,
        conversation: {
          id: convId,
          title: nextTitle,
          scopeDocumentIds: nextScope,
          createdAt: existing.createdAt,
          updatedAt: now,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const deleted = await getDatabase().deleteConversation(String(req.params.id), req.user!.id);
      if (!deleted) {
        throw new HttpError(404, 'Conversation not found.');
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/messages', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const convId = String(req.params.id);
      const userId = req.user!.id;
      const conv = await db.findConversationForUser(convId, userId);
      if (!conv) {
        throw new HttpError(404, 'Conversation not found.');
      }

      const [rows, existingDocs] = await Promise.all([
        db.listConversationMessages(convId, userId),
        db.listExistingDocumentIds(userId),
      ]);

      res.json({
        messages: rows.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          citations: m.citations.map((c) => ({
            ...c,
            documentDeleted: typeof c.documentId === 'string' ? !existingDocs.has(c.documentId) : false,
          })),
          groundingStatus: m.groundingStatus,
          createdAt: m.createdAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/ask', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getDatabase();
      const convId = String(req.params.id);
      const userId = req.user!.id;
      const { question, scopeDocumentIds } = askSchema.parse(req.body);

      const conv = await db.findConversationForUser(convId, userId);
      if (!conv) {
        throw new HttpError(404, 'Conversation not found.');
      }

      const rawScope = scopeDocumentIds !== undefined ? scopeDocumentIds : conv.scopeDocumentIds;
      const effectiveScope = await db.filterOwnedDocumentIds(userId, rawScope);

      const readyDocsRows = await db.getUserDocumentReadiness(userId);
      const targetRows =
        effectiveScope.length > 0
          ? readyDocsRows.filter((r) => effectiveScope.includes(r.id))
          : readyDocsRows;

      if (targetRows.length === 0) {
        throw new HttpError(400, 'Upload at least one document before asking questions.');
      }

      const readyCount = targetRows.filter((r) => r.hasReady).length;
      if (readyCount === 0) {
        const processingCount = targetRows.filter((r) => r.hasProcessing).length;
        if (processingCount > 0) {
          throw new HttpError(
            409,
            'Your selected document(s) are still processing. Please wait until indexing reaches Ready before asking questions.'
          );
        }
        throw new HttpError(
          409,
          'No selected documents are ready to search. Check My Documents to retry any failed or quota-paused uploads.'
        );
      }

      const historyRows = await db.listConversationHistoryText(convId, userId);

      const retrieved = await retrieveActiveChunks({
        userId,
        query: question,
        scopeDocumentIds: effectiveScope.length > 0 ? effectiveScope : undefined,
        topK: 8,
      });

      const answerResult = await generateGroundedAnswer({
        question,
        history: historyRows,
        passages: retrieved.map((r) => ({
          citationNumber: r.citationNumber,
          documentTitle: r.documentTitle,
          versionNumber: r.versionNumber,
          pageStart: r.pageStart,
          pageEnd: r.pageEnd,
          sectionTitle: r.sectionTitle,
          chunkType: r.chunkType,
          content: r.content,
        })),
      });

      const citedSet = new Set(answerResult.citedNumbers);
      const citations = retrieved.map((r) => ({
        citationNumber: r.citationNumber,
        chunkId: r.id,
        documentId: r.documentId,
        versionId: r.versionId,
        documentTitle: r.documentTitle,
        versionNumber: r.versionNumber,
        pageStart: r.pageStart,
        pageEnd: r.pageEnd,
        sectionTitle: r.sectionTitle,
        chunkType: r.chunkType,
        excerpt: r.content.slice(0, 220) + (r.content.length > 220 ? '...' : ''),
        content: r.content,
        score: Number(r.score.toFixed(3)),
        isCitedInAnswer: citedSet.has(r.citationNumber),
        documentDeleted: false,
      }));

      const userMsgTime = new Date().toISOString();
      const userMsgId = crypto.randomUUID();
      const assistantMsgTime = new Date(Date.now() + 1).toISOString();
      const assistantMsgId = crypto.randomUUID();

      const firstUserQuestion =
        historyRows.find((m) => m.role === 'user')?.content ?? question;
      const nextTitle = isDefaultConversationTitle(conv.title)
        ? deriveConversationTitle(firstUserQuestion)
        : conv.title;

      await db.recordAskExchange({
        convId,
        userId,
        userMsgId,
        question,
        userMsgTime,
        assistantMsgId,
        answerMarkdown: answerResult.answerMarkdown,
        citations,
        groundingStatus: answerResult.groundingStatus,
        assistantMsgTime,
        nextTitle,
      });

      res.json({
        conversation: {
          id: convId,
          title: nextTitle,
          scopeDocumentIds: conv.scopeDocumentIds,
          messageCount: historyRows.length + 2,
          createdAt: conv.createdAt,
          updatedAt: assistantMsgTime,
        },
        userMessage: {
          id: userMsgId,
          role: 'user',
          content: question,
          citations: [],
          groundingStatus: null,
          createdAt: userMsgTime,
        },
        assistantMessage: {
          id: assistantMsgId,
          role: 'assistant',
          content: answerResult.answerMarkdown,
          citations,
          groundingStatus: answerResult.groundingStatus,
          unverifiedNotes: answerResult.unverifiedNotes,
          createdAt: assistantMsgTime,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
