'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { MonitorData } from '../types';

interface ProcessingMonitorProps {
  onRetryTriggered: () => Promise<void>;
  onNavigateHome: () => void;
  onNavigateDocuments: () => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatStatusLabel(status: string): { label: string; tone: string } {
  switch (status) {
    case 'completed':
      return { label: 'Ready', tone: 'text-emerald-700' };
    case 'queued':
      return { label: 'Queued', tone: 'text-slate-600' };
    case 'extracting':
      return { label: 'Extracting text', tone: 'text-blue-700' };
    case 'chunking':
      return { label: 'Chunking', tone: 'text-blue-700' };
    case 'embedding':
      return { label: 'Generating embeddings', tone: 'text-blue-700' };
    case 'indexing':
      return { label: 'Indexing', tone: 'text-blue-700' };
    case 'waiting_quota':
      return { label: 'Waiting for API quota', tone: 'text-amber-700' };
    case 'failed':
      return { label: 'Failed', tone: 'text-red-700' };
    default:
      return { label: status, tone: 'text-slate-600' };
  }
}

export function ProcessingMonitor({
  onRetryTriggered,
  onNavigateHome,
  onNavigateDocuments,
  onNotify,
}: ProcessingMonitorProps) {
  const [data, setData] = useState<MonitorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadMonitor = useCallback(async () => {
    try {
      const res = await apiFetch<MonitorData>('/api/monitor');
      setData(res);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not load processing monitor.');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<MonitorData>('/api/monitor')
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          onNotify('error', err instanceof Error ? err.message : 'Could not load processing monitor.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onNotify]);

  useEffect(() => {
    const hasActive = (data?.summary.queuedJobs ?? 0) + (data?.summary.processingJobs ?? 0) > 0;
    const interval = setInterval(() => {
      void loadMonitor();
    }, hasActive ? 1500 : 5000);
    return () => clearInterval(interval);
  }, [data?.summary.queuedJobs, data?.summary.processingJobs, loadMonitor]);

  async function handleRetry(documentId: string, versionId: string, filename: string) {
    setRetryingId(versionId);
    try {
      await apiFetch(`/api/documents/${documentId}/versions/${versionId}/retry`, {
        method: 'POST',
      });
      onNotify('info', `Re-queued "${filename}" for background indexing.`);
      await Promise.all([loadMonitor(), onRetryTriggered()]);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to retry job.');
    } finally {
      setRetryingId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-4">
        <div className="h-24 rounded-xl border border-slate-200 bg-white animate-pulse" />
        <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  const summary = data?.summary;
  const gemini = data?.gemini;
  const queue = data?.queue;
  const jobs = data?.jobs ?? [];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={onNavigateHome}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Overview</span>
            </button>
            <button
              type="button"
              onClick={onNavigateDocuments}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>My Documents</span>
            </button>
          </div>
          <h1 className="font-display text-xl font-semibold text-slate-900 pt-1">
            Processing Monitor &amp; Gemini Diagnostics
          </h1>
          <p className="text-sm text-slate-600">
            Live queue telemetry for your workspace jobs, batch embedding efficiency, and rate-limit recovery.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadMonitor()}
          className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 self-start lg:self-auto shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="text-xs text-slate-500">Total Uploaded Docs</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {summary?.totalDocuments ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="text-xs text-slate-500">Queued Jobs</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {summary?.queuedJobs ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="text-xs text-slate-500">Processing Jobs</div>
          <div className="font-display text-2xl font-bold text-blue-700 tabular-nums">
            {summary?.processingJobs ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="text-xs text-slate-500">Completed Jobs</div>
          <div className="font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {summary?.completedJobs ?? 0}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-xl border border-slate-200 bg-white p-4 space-y-1">
          <div className="text-xs text-slate-500">Failed / Quota Paused</div>
          <div className="font-display text-2xl font-bold text-red-700 tabular-nums">
            {(summary?.failedJobs ?? 0) + (summary?.waitingQuotaJobs ?? 0)}
          </div>
        </div>
      </div>

      {/* Gemini API & Batch Optimization Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Gemini API &amp; Batch Embedding Metrics
            </h2>
            <Activity className="w-4 h-4 text-blue-700 shrink-0" />
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <dt className="text-slate-500">Gemini Requests</dt>
              <dd className="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums">
                {gemini?.geminiRequestsTotal ?? 0}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <dt className="text-slate-500">Embedding Batches</dt>
              <dd className="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums">
                {gemini?.embeddingBatchesTotal ?? 0}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <dt className="text-slate-500">Chunks Embedded vs Cached</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {gemini?.embeddingChunksEmbedded ?? 0} new · {summary?.totalReusedChunks ?? 0} reused
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <dt className="text-slate-500">API Retries / Concurrency</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {gemini?.retryCount ?? 0} retries · {queue?.activeWorkers ?? 0}/{queue?.maxConcurrentJobs ?? 2} workers
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Last API Error &amp; Backoff Log
            </h2>
            {gemini?.lastApiErrorCategory ? (
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            )}
          </div>

          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5 text-xs space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
              <span>
                Last Error Category:{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {gemini?.lastApiErrorCategory ?? 'none'}
                </span>
              </span>
              {gemini?.lastApiErrorModel && (
                <span className="font-mono text-slate-500">{gemini.lastApiErrorModel}</span>
              )}
            </div>
            <p className="text-slate-600 leading-relaxed">
              {gemini?.lastApiErrorMessage ?? 'No API rate limits or errors recorded in the current server session.'}
            </p>
            {summary?.avgDurationMs !== null && summary?.avgDurationMs !== undefined && (
              <p className="text-slate-500 pt-1 tabular-nums">
                Average job duration: <span className="font-mono text-slate-800">{summary.avgDurationMs} ms</span>
              </p>
            )}
          </div>

          {gemini && gemini.recentRetries.length > 0 && (
            <div className="space-y-1.5 max-h-28 overflow-y-auto">
              {gemini.recentRetries.slice(0, 4).map((r, i) => (
                <div key={i} className="text-[11px] font-mono text-slate-600 flex items-center justify-between gap-2">
                  <span className="truncate">{r.model} · {r.reason}</span>
                  <span className="text-slate-400 shrink-0">{formatTime(r.at)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Jobs List (Responsive Cards on Mobile, Table on Desktop) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Recent Document Processing Jobs
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">{jobs.length} shown</span>
        </div>

        {jobs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 space-y-3">
            <p>No processing jobs recorded yet. Upload a document in My Documents to see live stage metrics.</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onNavigateDocuments}
                className="h-9 px-3.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Go to My Documents</span>
              </button>
              <button
                type="button"
                onClick={onNavigateHome}
                className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Overview</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Stacked Job Cards */}
            <div className="divide-y divide-slate-100 md:hidden">
              {jobs.map((job) => {
                const statusMeta = formatStatusLabel(job.status);
                const canRetry = job.status === 'failed' || job.status === 'waiting_quota';
                return (
                  <div key={job.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-sm text-slate-900 truncate">{job.documentTitle}</div>
                        <div className="text-[11px] text-slate-500 font-mono truncate">
                          v{job.versionNumber} · {job.filename}
                        </div>
                      </div>
                      <span className={`text-xs font-medium shrink-0 ${statusMeta.tone}`}>
                        {statusMeta.label}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span className="truncate">{job.stageLabel}</span>
                        <span className="font-mono tabular-nums shrink-0">{job.progressPct}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            job.status === 'failed'
                              ? 'bg-red-600'
                              : job.status === 'waiting_quota'
                              ? 'bg-amber-600'
                              : job.status === 'completed'
                              ? 'bg-emerald-600'
                              : 'bg-blue-700'
                          }`}
                          style={{ width: `${Math.max(4, job.progressPct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                      <span>
                        {job.processedChunks}/{job.totalChunks || '—'} chunks · {job.embeddingBatches} batches · {job.attempts}/{job.maxAttempts} tries
                      </span>
                      <span>{job.durationMs ? `${job.durationMs} ms` : formatTime(job.updatedAt)}</span>
                    </div>

                    {job.errorMessage && (
                      <div className="text-xs text-red-700 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                        {job.errorMessage}
                      </div>
                    )}

                    {canRetry && (
                      <button
                        type="button"
                        disabled={retryingId === job.versionId}
                        onClick={() => void handleRetry(job.documentId, job.versionId, job.filename)}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-blue-700 inline-flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{retryingId === job.versionId ? 'Queuing...' : 'Retry job'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2.5 px-4 font-medium">Document</th>
                    <th className="py-2.5 px-3 font-medium">Stage</th>
                    <th className="py-2.5 px-3 font-medium">Progress</th>
                    <th className="py-2.5 px-3 font-medium text-right">Chunks</th>
                    <th className="py-2.5 px-3 font-medium text-right">Batches</th>
                    <th className="py-2.5 px-3 font-medium text-right">Attempts</th>
                    <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                    <th className="py-2.5 px-4 font-medium text-right">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {jobs.map((job) => {
                    const statusMeta = formatStatusLabel(job.status);
                    const canRetry = job.status === 'failed' || job.status === 'waiting_quota';
                    return (
                      <tr key={job.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 max-w-[220px]">
                          <div className="font-medium text-slate-900 truncate">{job.documentTitle}</div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            v{job.versionNumber} · {job.filename}
                          </div>
                          {job.errorMessage && (
                            <div className="mt-1 text-[11px] text-red-700 line-clamp-2">{job.errorMessage}</div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className={`font-medium ${statusMeta.tone}`}>{statusMeta.label}</div>
                          <div className="text-[11px] text-slate-500">{job.stageLabel}</div>
                        </td>
                        <td className="py-3 px-3 min-w-[110px]">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  job.status === 'failed'
                                    ? 'bg-red-600'
                                    : job.status === 'waiting_quota'
                                    ? 'bg-amber-600'
                                    : job.status === 'completed'
                                    ? 'bg-emerald-600'
                                    : 'bg-blue-700'
                                }`}
                                style={{ width: `${Math.max(4, job.progressPct)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-slate-600 w-8 text-right">
                              {job.progressPct}%
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700">
                          {job.processedChunks}/{job.totalChunks || '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700">
                          {job.embeddingBatches}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700">
                          {job.attempts}/{job.maxAttempts}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-600">
                          {job.durationMs ? `${job.durationMs} ms` : '—'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {canRetry ? (
                            <button
                              type="button"
                              disabled={retryingId === job.versionId}
                              onClick={() => void handleRetry(job.documentId, job.versionId, job.filename)}
                              className="h-7 px-2.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-blue-700 inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{retryingId === job.versionId ? 'Queuing...' : 'Retry'}</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
                              <Clock className="w-3 h-3" />
                              <span>{formatTime(job.updatedAt)}</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
