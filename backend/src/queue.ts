import { getDatabase } from './db/index.ts';
import type { ClaimedJob } from './db/types.ts';
import { ClassifiedGeminiError, classifyGeminiError } from './gemini.ts';
import { processPendingStorageDeletions, processQueuedJob } from './rag.ts';

export const DOC_WORKER_CONCURRENCY = Math.max(
  1,
  Math.min(4, Number(process.env.DOC_WORKER_CONCURRENCY || 2))
);

let activeWorkers = 0;
let peakActiveWorkers = 0;
const inFlightVersionIds = new Set<string>();
let retryWakeTimer: ReturnType<typeof setTimeout> | null = null;

export function getQueueRuntimeStats(): {
  maxConcurrentJobs: number;
  activeWorkers: number;
  peakActiveWorkers: number;
} {
  return {
    maxConcurrentJobs: DOC_WORKER_CONCURRENCY,
    activeWorkers,
    peakActiveWorkers,
  };
}

export function resetPeakWorkerCountForTest(): void {
  peakActiveWorkers = activeWorkers;
}

function scheduleRetryWakeup(delayMs: number): void {
  if (retryWakeTimer) {
    clearTimeout(retryWakeTimer);
  }
  const safeDelay = Math.max(250, Math.min(60_000, delayMs));
  retryWakeTimer = setTimeout(() => {
    retryWakeTimer = null;
    kickQueueWorker();
  }, safeDelay);
  if (typeof retryWakeTimer.unref === 'function') {
    retryWakeTimer.unref();
  }
}

async function runClaimedJob(job: ClaimedJob): Promise<void> {
  const db = getDatabase();
  try {
    await processQueuedJob(job.id);
  } catch (err) {
    await db.deleteChunksForVersion(job.versionId, job.userId).catch(() => {});

    const nowIso = new Date().toISOString();
    const isGeminiErr =
      err instanceof ClassifiedGeminiError ||
      (err instanceof Error &&
        (err.message.includes('RESOURCE_EXHAUSTED') ||
          err.message.includes('429') ||
          err.message.includes('503') ||
          err.message.includes('UNAVAILABLE')));

    const details =
      err instanceof ClassifiedGeminiError
        ? err.details
        : isGeminiErr
        ? classifyGeminiError(err, 'gemini-embedding-2')
        : null;

    if (details && details.category === 'daily_quota') {
      await db
        .markJobOutcome({
          jobId: job.id,
          versionId: job.versionId,
          userId: job.userId,
          jobStatus: 'waiting_quota',
          versionStatus: 'waiting_quota',
          stageLabel: 'Waiting for API quota',
          errorCategory: details.category,
          errorMessage: details.userMessage,
          nextRetryAt: null,
          now: nowIso,
        })
        .catch(() => {});
      return;
    }

    if (details && details.retryable && job.attempts < job.maxAttempts) {
      const expMs = 1500 * Math.pow(2, Math.max(0, job.attempts - 1));
      const jitterMs = Math.floor(Math.random() * 500);
      const retryDelayMs =
        details.retryDelaySec !== null
          ? Math.min(60_000, Math.max(expMs, (details.retryDelaySec + 1) * 1000) + jitterMs)
          : Math.min(45_000, expMs + jitterMs);
      const nextRetryAt = new Date(Date.now() + retryDelayMs).toISOString();
      const stageMsg = `Rate limited (${details.code}) — retry ${job.attempts}/${job.maxAttempts} scheduled`;

      await db
        .markJobOutcome({
          jobId: job.id,
          versionId: job.versionId,
          userId: job.userId,
          jobStatus: 'queued',
          versionStatus: 'queued',
          stageLabel: stageMsg,
          errorCategory: details.category,
          errorMessage: details.userMessage,
          nextRetryAt,
          now: nowIso,
        })
        .catch(() => {});

      scheduleRetryWakeup(retryDelayMs + 100);
      return;
    }

    const terminalStatus =
      details && (details.category === 'rpm_rate_limit' || details.category === 'daily_quota')
        ? 'waiting_quota'
        : 'failed';
    const errorCategory = details?.category ?? 'parse_or_validation';
    const errorMessage =
      details?.userMessage ?? (err instanceof Error ? err.message : 'Document processing failed.');

    await db
      .markJobOutcome({
        jobId: job.id,
        versionId: job.versionId,
        userId: job.userId,
        jobStatus: terminalStatus,
        versionStatus: terminalStatus,
        stageLabel: terminalStatus === 'waiting_quota' ? 'Waiting for API quota' : 'Failed',
        errorCategory,
        errorMessage,
        nextRetryAt: null,
        now: nowIso,
      })
      .catch(() => {});
  } finally {
    inFlightVersionIds.delete(job.versionId);
  }
}

async function workerLoop(): Promise<void> {
  const db = getDatabase();
  while (true) {
    const claimed = await db.claimNextQueuedJob(inFlightVersionIds, new Date().toISOString());
    if (!claimed.job) {
      if (claimed.nextScheduledRetryAt) {
        const msUntil = new Date(claimed.nextScheduledRetryAt).getTime() - Date.now();
        scheduleRetryWakeup(Math.max(250, msUntil + 100));
      }
      break;
    }
    inFlightVersionIds.add(claimed.job.versionId);
    await runClaimedJob(claimed.job);
  }
  await processPendingStorageDeletions().catch(() => {});
}

export function kickQueueWorker(): void {
  void kickQueueWorkerAsync();
}

async function kickQueueWorkerAsync(): Promise<void> {
  const db = getDatabase();
  while (activeWorkers < DOC_WORKER_CONCURRENCY) {
    const check = await db.hasReadyOrUpcomingQueuedJob(new Date().toISOString());
    if (!check.hasReady) {
      if (check.nextScheduledRetryAt) {
        const msUntil = new Date(check.nextScheduledRetryAt).getTime() - Date.now();
        scheduleRetryWakeup(Math.max(250, msUntil + 100));
      }
      break;
    }

    activeWorkers += 1;
    if (activeWorkers > peakActiveWorkers) {
      peakActiveWorkers = activeWorkers;
    }

    void workerLoop()
      .finally(() => {
        activeWorkers = Math.max(0, activeWorkers - 1);
      })
      .then(async () => {
        const remaining = await db.hasReadyOrUpcomingQueuedJob(new Date().toISOString());
        if (remaining.hasReady) {
          kickQueueWorker();
        } else if (remaining.nextScheduledRetryAt) {
          const msUntil = new Date(remaining.nextScheduledRetryAt).getTime() - Date.now();
          scheduleRetryWakeup(Math.max(250, msUntil + 100));
        }
      });
  }
}

export async function retryDocumentJob(
  userId: string,
  documentId: string,
  versionId: string
): Promise<boolean> {
  const db = getDatabase();
  const ok = await db.retryDocumentJob(userId, documentId, versionId, new Date().toISOString());
  if (ok) {
    kickQueueWorker();
  }
  return ok;
}

export async function recoverPendingJobs(): Promise<number> {
  const db = getDatabase();
  for (const id of Array.from(inFlightVersionIds)) {
    inFlightVersionIds.delete(id);
  }
  const { recoveredCount, totalQueued } = await db.recoverPendingJobs(new Date().toISOString());
  if (totalQueued > 0) {
    kickQueueWorker();
  }
  await processPendingStorageDeletions().catch(() => {});
  return recoveredCount;
}

export async function waitForVersionTerminalState(
  versionId: string,
  timeoutMs = 120_000
): Promise<{ status: string; processing_stage: string; error_message: string | null }> {
  const db = getDatabase();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await db.getVersionStatus(versionId);
    if (!row) {
      throw new Error(`Version ${versionId} disappeared while waiting.`);
    }
    if (['ready', 'failed', 'waiting_quota'].includes(row.status)) {
      return {
        status: row.status,
        processing_stage: row.processingStage,
        error_message: row.errorMessage,
      };
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for version ${versionId} to finish processing.`);
}
