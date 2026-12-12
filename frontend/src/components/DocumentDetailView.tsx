'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { apiDownloadFile, apiFetch } from '../lib/api';
import type { ChunkPreview, DocumentItem, DocumentVersion } from '../types';

interface DocumentDetailViewProps {
  document: DocumentItem | null;
  loading: boolean;
  onBackToDocuments: () => void;
  onDocumentsChanged: () => Promise<void>;
  onAskQuestionAboutDoc: (documentId: string, question?: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export function DocumentDetailView({
  document: doc,
  loading,
  onBackToDocuments,
  onDocumentsChanged,
  onAskQuestionAboutDoc,
  onNotify,
}: DocumentDetailViewProps) {
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const [chunksState, setChunksState] = useState<{ key: string; items: ChunkPreview[] }>({
    key: '',
    items: [],
  });
  const [loadedChunkKey, setLoadedChunkKey] = useState('');
  const [chunkFilter, setChunkFilter] = useState<'all' | 'table'>('all');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const primary = doc ? doc.activeVersion ?? doc.latestVersion : null;
  const docId = doc?.id ?? null;
  const primaryId = primary?.id ?? null;
  const primaryStatus = primary?.status ?? null;
  const chunkKey = docId && primaryId && primaryStatus === 'ready' ? `${docId}:${primaryId}` : '';

  const chunks = chunkKey && chunksState.key === chunkKey ? chunksState.items : [];
  const loadingChunks = Boolean(chunkKey) && loadedChunkKey !== chunkKey;

  useEffect(() => {
    if (!chunkKey || !docId || !primaryId) {
      return;
    }

    let cancelled = false;
    apiFetch<{ chunks: ChunkPreview[] }>(`/api/documents/${docId}/versions/${primaryId}/chunks`)
      .then((res) => {
        if (!cancelled) {
          setChunksState({ key: chunkKey, items: res.chunks });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setChunksState({ key: chunkKey, items: [] });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadedChunkKey(chunkKey);
      });

    return () => {
      cancelled = true;
    };
  }, [chunkKey, docId, primaryId]);

  if (loading && !doc) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-4">
        <div className="h-24 rounded-xl border border-slate-200 bg-white animate-pulse" />
        <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  if (!doc || !primary) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-4">
        <button
          type="button"
          onClick={onBackToDocuments}
          className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to My Documents</span>
        </button>
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-2">
          <FileText className="w-8 h-8 text-slate-300 mx-auto" />
          <h1 className="font-display text-lg font-semibold text-slate-900">
            Document not found
          </h1>
          <p className="text-sm text-slate-600">
            This document may have been deleted or is unavailable in your account.
          </p>
        </div>
      </div>
    );
  }

  const isPrimaryReady = primary.status === 'ready';

  async function handleReplaceVersion(files: FileList) {
    const fileList = Array.from(files);
    if (fileList.length === 0 || !doc) return;
    setBusy(true);
    try {
      const formData = new FormData();
      formData.append('files', fileList[0]);
      formData.append('targetDocumentId', doc.id);
      await apiFetch('/api/documents/upload', { method: 'POST', body: formData });
      await onDocumentsChanged();
      onNotify('info', `Queued new version for "${doc.title}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to upload new version.');
    } finally {
      setBusy(false);
      if (versionInputRef.current) versionInputRef.current.value = '';
    }
  }

  async function handleDownload(ver: DocumentVersion) {
    if (!doc) return;
    try {
      await apiDownloadFile(
        `/api/documents/${doc.id}/versions/${ver.id}/file`,
        ver.filename
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Download failed.');
    }
  }

  async function handleActivate(ver: DocumentVersion) {
    if (!doc) return;
    setBusy(true);
    try {
      await apiFetch(`/api/documents/${doc.id}/versions/${ver.id}/activate`, { method: 'POST' });
      await onDocumentsChanged();
      onNotify('success', `Active retrieval switched to v${ver.versionNumber}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not activate version.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry(ver: DocumentVersion) {
    if (!doc) return;
    setBusy(true);
    try {
      await apiFetch(`/api/documents/${doc.id}/versions/${ver.id}/retry`, { method: 'POST' });
      await onDocumentsChanged();
      onNotify('info', `Re-queued v${ver.versionNumber} for background indexing.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not retry job.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteDoc() {
    if (!doc) return;
    setBusy(true);
    try {
      await apiFetch(`/api/documents/${doc.id}`, { method: 'DELETE' });
      await onDocumentsChanged();
      onNotify('success', `Permanently deleted "${doc.title}".`);
      onBackToDocuments();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete document.');
      setBusy(false);
    }
  }

  async function handleDeleteVersion(ver: DocumentVersion) {
    if (!doc) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ documentDeleted: boolean }>(
        `/api/documents/${doc.id}/versions/${ver.id}`,
        { method: 'DELETE' }
      );
      await onDocumentsChanged();
      onNotify('success', `Deleted v${ver.versionNumber}.`);
      if (res.documentDeleted) {
        onBackToDocuments();
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete version.');
    } finally {
      setBusy(false);
    }
  }

  const displayedChunks = chunks.filter(
    (c) => chunkFilter === 'all' || c.chunkType === 'table'
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <input
        ref={versionInputRef}
        type="file"
        accept=".pdf,.docx,.csv,.tsv,.md,.markdown,.txt,.json,.html,.htm,.xml,.log"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleReplaceVersion(e.target.files);
        }}
      />

      {/* Top Breadcrumb + Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <button
            type="button"
            onClick={onBackToDocuments}
            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to My Documents</span>
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 truncate">
              {doc.title}
            </h1>
            <span
              className={`font-mono text-xs font-medium ${
                isPrimaryReady
                  ? 'text-emerald-700'
                  : primary.status === 'failed'
                  ? 'text-red-700'
                  : 'text-blue-700'
              }`}
            >
              v{primary.versionNumber} · {isPrimaryReady ? 'Ready' : primary.stageLabel || primary.status}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 tabular-nums">
            <span className="font-medium text-slate-700">{primary.docType}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate max-w-[240px]">{primary.filename}</span>
            <span aria-hidden="true">·</span>
            <span>{primary.pageCount} pages</span>
            <span aria-hidden="true">·</span>
            <span>{primary.tableCount} tables</span>
            <span aria-hidden="true">·</span>
            <span>{primary.chunkCount} chunks</span>
            <span aria-hidden="true">·</span>
            <span>{formatBytes(primary.fileSize)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!isPrimaryReady}
            onClick={() => onAskQuestionAboutDoc(doc.id)}
            className="h-9 px-3.5 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chat with document</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => versionInputRef.current?.click()}
            className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Replace version</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDownload(primary)}
            className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmDelete((v) => !v)}
            className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:border-red-200 hover:bg-red-50 text-slate-600 hover:text-red-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {confirmDelete && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-red-900">
            Permanently delete <span className="font-semibold">{doc.title}</span> and all{' '}
            {doc.versions.length} versions? Source files, chunks, and embeddings will be wiped.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteDoc()}
              className="h-9 px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-medium"
            >
              Confirm delete
            </button>
          </div>
        </div>
      )}

      {/* Status Banner if Not Ready */}
      {!isPrimaryReady && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-900">
          <div className="flex items-center gap-2">
            {primary.status === 'failed' ? (
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
            ) : primary.status === 'waiting_quota' ? (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            ) : (
              <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" />
            )}
            <span>{primary.errorMessage || primary.stageLabel || 'Processing document...'}</span>
          </div>
          {(primary.status === 'failed' || primary.status === 'waiting_quota') && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRetry(primary)}
              className="h-8 px-3 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {/* Summary & Suggested Questions */}
      {isPrimaryReady && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <h2 className="font-display text-sm font-semibold text-slate-900">Document Briefing</h2>
          <p className="text-sm text-slate-700 leading-relaxed">{primary.summary}</p>
          {primary.keyTopics.length > 0 && (
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-slate-700">Topics:</span>
              {primary.keyTopics.map((topic, idx) => (
                <span key={topic} className="inline-flex items-center gap-2">
                  <span>{topic}</span>
                  {idx < primary.keyTopics.length - 1 && <span aria-hidden="true">·</span>}
                </span>
              ))}
            </div>
          )}
          {primary.suggestedQuestions.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="text-xs font-semibold text-slate-500">Suggested Questions</div>
              <div className="flex flex-wrap gap-2">
                {primary.suggestedQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onAskQuestionAboutDoc(doc.id, q)}
                    className="text-left text-xs text-blue-700 hover:text-blue-900 bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded-lg px-3 py-2 transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Version History */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2 text-sm font-semibold text-slate-900">
          <History className="w-4 h-4 text-blue-700" />
          <h2>Version History ({doc.versions.length})</h2>
        </div>

        {/* Mobile Version Cards */}
        <div className="md:hidden divide-y divide-slate-100">
          {doc.versions.map((ver) => (
            <div key={ver.id} className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900">
                  v{ver.versionNumber} · {ver.isActive ? 'Active' : ver.status}
                </span>
                <span className="font-mono text-slate-500">{formatShortDate(ver.createdAt)}</span>
              </div>
              <div className="text-slate-600 truncate">{ver.filename}</div>
              <div className="font-mono text-slate-500 tabular-nums">
                {ver.pageCount}p · {ver.tableCount} tables · {ver.chunkCount} chunks
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {!ver.isActive && ver.status === 'ready' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleActivate(ver)}
                    className="text-blue-700 font-medium hover:underline"
                  >
                    Activate
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownload(ver)}
                  className="text-slate-700 font-medium hover:underline"
                >
                  Download
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDeleteVersion(ver)}
                  className="text-red-700 font-medium hover:underline"
                >
                  Purge
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Version Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-5 font-medium">Version</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Filename</th>
                <th className="py-2.5 px-3 font-medium text-right">Pages</th>
                <th className="py-2.5 px-3 font-medium text-right">Tables</th>
                <th className="py-2.5 px-3 font-medium text-right">Chunks</th>
                <th className="py-2.5 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {doc.versions.map((ver) => (
                <tr key={ver.id}>
                  <td className="py-3 px-5 font-mono font-semibold text-slate-900">
                    v{ver.versionNumber}
                  </td>
                  <td className="py-3 px-3">
                    {ver.isActive && ver.status === 'ready' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Active</span>
                      </span>
                    ) : (
                      <span className="text-slate-600">{ver.status}</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-slate-700 truncate max-w-[240px]">{ver.filename}</td>
                  <td className="py-3 px-3 text-right font-mono">{ver.pageCount}</td>
                  <td className="py-3 px-3 text-right font-mono">{ver.tableCount}</td>
                  <td className="py-3 px-3 text-right font-mono">{ver.chunkCount}</td>
                  <td className="py-3 px-5 text-right space-x-3 whitespace-nowrap">
                    {!ver.isActive && ver.status === 'ready' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleActivate(ver)}
                        className="text-blue-700 hover:underline font-medium"
                      >
                        Activate
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDownload(ver)}
                      className="text-slate-700 hover:underline font-medium"
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteVersion(ver)}
                      className="text-red-700 hover:underline font-medium"
                    >
                      Purge
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Parsed Chunks & Tables Inspector */}
      {isPrimaryReady && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Indexed Chunks &amp; Extracted Tables ({chunks.length})
            </h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setChunkFilter('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  chunkFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                }`}
              >
                All Chunks
              </button>
              <button
                type="button"
                onClick={() => setChunkFilter('table')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  chunkFilter === 'table' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                }`}
              >
                Tables Only
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-3 bg-slate-50">
            {loadingChunks ? (
              <p className="text-sm text-slate-500">Loading indexed chunks...</p>
            ) : displayedChunks.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">
                {chunkFilter === 'table'
                  ? 'No multi-column tables were detected in this document version.'
                  : 'No chunks indexed for this version.'}
              </p>
            ) : (
              displayedChunks.map((chunk) => (
                <div
                  key={chunk.id}
                  className="rounded-lg border border-slate-200 bg-white p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800">Chunk #{chunk.chunkIndex + 1}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {chunk.pageStart === chunk.pageEnd
                          ? `Page ${chunk.pageStart}`
                          : `Pages ${chunk.pageStart}-${chunk.pageEnd}`}
                      </span>
                      {chunk.sectionTitle && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans text-slate-600">{chunk.sectionTitle}</span>
                        </>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-slate-600 font-sans">
                      {chunk.chunkType === 'table' ? (
                        <>
                          <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                          <span>Table</span>
                        </>
                      ) : (
                        <span>Prose</span>
                      )}
                    </span>
                  </div>
                  <div className="doc-prose overflow-x-auto">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{chunk.content}</ReactMarkdown>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
}
