import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { ClassifiedGeminiError, formatGeminiErrorMessage } from '../gemini.ts';

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    res.status(400).json({
      error: firstIssue ? firstIssue.message : 'Invalid request payload.',
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }

  if (err instanceof ClassifiedGeminiError) {
    res.status(err.status).json({
      error: err.details.userMessage,
      category: err.details.category,
    });
    return;
  }

  if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'File exceeds the maximum allowed size of 50 MB.' });
    return;
  }

  const status =
    err && typeof err === 'object' && 'status' in err ? Number((err as { status?: number }).status) : 0;
  const rawMessage = err instanceof Error ? err.message : 'Internal server error.';
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    res.status(429).json({
      error: formatGeminiErrorMessage(err),
    });
    return;
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    console.error('[express] unhandled error:', rawMessage);
  }
  res.status(500).json({
    error: isProd ? 'Internal server error.' : rawMessage,
  });
}
