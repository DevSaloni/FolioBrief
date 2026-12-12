'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  History,
  LayoutGrid,
  List,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { apiDownloadFile, apiFetch } from '../lib/api';
import type { ChunkPreview, DocumentItem, DocumentVersion } from '../types';

interface DocumentVaultProps {
  documents: DocumentItem[];
  loading: boolean;
  initialSearch?: string;
  onDocumentsChanged: () => Promise<void>;
  onViewDocumentDetail?: (documentId: string) => void;
  onAskQuestionAboutDoc: (documentId: string, question?: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

interface UploadSummary {
  filename: string;
  status: 'queued' | 'duplicate' | 'error';
  duplicateReason?: 'identical_content' | 'already_processing';
  documentId?: string;
  versionId?: string;
  versionNumber?: number;
  title?: string;
  supersededPreviousVersion?: boolean;
  error?: string;
}

type FileTypeFilter = 'all' | 'pdf' | 'docx' | 'table' | 'text';
type SortOrder = 'newest' | 'oldest' | 'title' | 'pages';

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

function formatShortTime(iso: string): string {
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

function getFileExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

function getStageDisplay(version: DocumentVersion): {
  label: string;
  tone: 'ready' | 'processing' | 'waiting_quota' | 'failed';
} {
  if (version.status === 'ready') {
    return { label: 'Ready', tone: 'ready' };
  }
  if (version.status === 'waiting_quota') {
    return { label: 'Waiting for API quota', tone: 'waiting_quota' };
  }
  if (version.status === 'failed') {
    return { label: 'Failed', tone: 'failed' };
  }
  switch (version.processingStage) {
    case 'extracting':
      return { label: 'Extracting text', tone: 'processing' };
    case 'chunking':
      return { label: 'Chunking', tone: 'processing' };
    case 'embedding':
      return { label: 'Generating embeddings', tone: 'processing' };
    case 'indexing':
      return { label: 'Indexing', tone: 'processing' };
    default:
      return { label: 'Queued', tone: 'processing' };
  }
}

function FileTypeIcon({ filename }: { filename: string }) {
  const ext = getFileExt(filename);
  if (ext === '.csv' || ext === '.tsv') {
    return <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />;
  }
  if (ext === '.json' || ext === '.html' || ext === '.htm' || ext === '.xml') {
    return <FileCode2 className="w-4 h-4 text-blue-700 shrink-0" />;
  }
  return <FileText className="w-4 h-4 text-slate-700 shrink-0" />;
}

export function DocumentVault({
  documents,
  loading,
  initialSearch = '',
  onDocumentsChanged,
  onViewDocumentDetail,
  onAskQuestionAboutDoc,
  onNotify,
}: DocumentVaultProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [submittingUpload, setSubmittingUpload] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadTargetDocId, setUploadTargetDocId] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<UploadSummary[] | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [fileTypeFilter, setFileTypeFilter] = useState<FileTypeFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [retryingVersionId, setRetryingVersionId] = useState<string | null>(null);

  const [inspectorState, setInspectorState] = useState<{
    open: boolean;
    loading: boolean;
    title: string;
    versionNumber: number;
    filename: string;
    chunks: ChunkPreview[];
    filter: 'all' | 'table';
  }>({
    open: false,
    loading: false,
    title: '',
    versionNumber: 1,
    filename: '',
    chunks: [],
    filter: 'all',
  });

  const [prevInitialSearch, setPrevInitialSearch] = useState(initialSearch);
  if (prevInitialSearch !== initialSearch) {
    setPrevInitialSearch(initialSearch);
    if (initialSearch) {
      setSearchQuery(initialSearch);
    }
  }

  async function uploadFiles(files: FileList | File[], targetDocumentId?: string) {
    const fileList = Array.from(files);
    if (fileList.length === 0) return;

    setSubmittingUpload(true);
    setUploadingCount(fileList.length);
    setErrorBanner(null);

    try {
      const formData = new FormData();
      for (const f of fileList) {
        formData.append('files', f);
      }
      if (targetDocumentId) {
        formData.append('targetDocumentId', targetDocumentId);
      }

      const res = await apiFetch<{ results: UploadSummary[] }>('/api/documents/upload', {
        method: 'POST',
        body: formData,
      });

      setUploadNotice(res.results);
      await onDocumentsChanged();

      const queuedCount = res.results.filter((r) => r.status === 'queued').length;
      const dupCount = res.results.filter((r) => r.status === 'duplicate').length;
      if (queuedCount > 0) {
        onNotify(
          'info',
          queuedCount === 1
            ? `Queued "${res.results.find((r) => r.status === 'queued')?.filename}" for background indexing.`
            : `Queued ${queuedCount} documents for background indexing.`
        );
      } else if (dupCount > 0) {
        onNotify('info', 'Identical file content is already indexed or processing.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      setErrorBanner(msg);
      onNotify('error', msg);
    } finally {
      setSubmittingUpload(false);
      setUploadingCount(0);
      setUploadTargetDocId(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (versionInputRef.current) versionInputRef.current.value = '';
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void uploadFiles(e.dataTransfer.files);
    }
  }

  async function handleRetryVersion(docId: string, version: DocumentVersion) {
    setRetryingVersionId(version.id);
    setErrorBanner(null);
    try {
      await apiFetch(`/api/documents/${docId}/versions/${version.id}/retry`, {
        method: 'POST',
      });
      await onDocumentsChanged();
      onNotify('info', `Re-queued v${version.versionNumber} (${version.filename}) for processing.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not retry job.';
      setErrorBanner(msg);
      onNotify('error', msg);
    } finally {
      setRetryingVersionId(null);
    }
  }

  async function handleInspectChunks(doc: DocumentItem, version: DocumentVersion) {
    setInspectorState({
      open: true,
      loading: true,
      title: doc.title,
      versionNumber: version.versionNumber,
      filename: version.filename,
      chunks: [],
      filter: 'all',
    });

    try {
      const res = await apiFetch<{ chunks: ChunkPreview[] }>(
        `/api/documents/${doc.id}/versions/${version.id}/chunks`
      );
      setInspectorState((prev) => ({
        ...prev,
        loading: false,
        chunks: res.chunks,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load parsed chunks.';
      setErrorBanner(msg);
      onNotify('error', msg);
      setInspectorState((prev) => ({ ...prev, open: false, loading: false }));
    }
  }

  async function handleDownloadFile(doc: DocumentItem, version: DocumentVersion) {
    try {
      await apiDownloadFile(
        `/api/documents/${doc.id}/versions/${version.id}/file`,
        version.filename
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Download failed.');
    }
  }

  async function handleActivateVersion(docId: string, versionId: string, versionNum: number) {
    setBusyDocId(docId);
    setErrorBanner(null);
    try {
      await apiFetch(`/api/documents/${docId}/versions/${versionId}/activate`, {
        method: 'POST',
      });
      await onDocumentsChanged();
      onNotify('success', `Active retrieval switched to v${versionNum}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to switch version.';
      setErrorBanner(msg);
      onNotify('error', msg);
    } finally {
      setBusyDocId(null);
    }
  }

  async function handleHardDeleteDocument(doc: DocumentItem) {
    setBusyDocId(doc.id);
    setErrorBanner(null);
    try {
      const res = await apiFetch<{ chunksPurged: number; filesPurged: number }>(
        `/api/documents/${doc.id}`,
        { method: 'DELETE' }
      );
      setConfirmDeleteDocId(null);
      await onDocumentsChanged();
      onNotify(
        'success',
        `Permanently deleted "${doc.title}" (${res.chunksPurged} chunks and ${res.filesPurged} file${res.filesPurged === 1 ? '' : 's'} purged).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete document.';
      setErrorBanner(msg);
      onNotify('error', msg);
    } finally {
      setBusyDocId(null);
    }
  }

  async function handleHardDeleteVersion(doc: DocumentItem, version: DocumentVersion) {
    setBusyDocId(doc.id);
    setErrorBanner(null);
    try {
      const res = await apiFetch<{ documentDeleted: boolean; chunksPurged: number }>(
        `/api/documents/${doc.id}/versions/${version.id}`,
        { method: 'DELETE' }
      );
      await onDocumentsChanged();
      onNotify(
        'success',
        res.documentDeleted
          ? `Permanently deleted "${doc.title}" (${res.chunksPurged} chunks purged).`
          : `Permanently deleted v${version.versionNumber} of "${doc.title}" (${res.chunksPurged} chunks purged).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete version.';
      setErrorBanner(msg);
      onNotify('error', msg);
    } finally {
      setBusyDocId(null);
    }
  }

  const filteredDocs = documents
    .filter((doc) => {
      const ver = doc.activeVersion ?? doc.latestVersion;
      if (!ver) return false;
      const ext = getFileExt(ver.filename);
      if (fileTypeFilter === 'pdf' && ext !== '.pdf') return false;
      if (fileTypeFilter === 'docx' && ext !== '.docx') return false;
      if (fileTypeFilter === 'table' && ext !== '.csv' && ext !== '.tsv' && ver.tableCount === 0) return false;
      if (fileTypeFilter === 'text' && !['.txt', '.md', '.markdown', '.json', '.html', '.htm', '.log', '.xml'].includes(ext)) return false;

      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        ver.filename.toLowerCase().includes(q) ||
        ver.summary.toLowerCase().includes(q) ||
        ver.docType.toLowerCase().includes(q) ||
        ver.keyTopics.some((t) => t.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      const verA = a.activeVersion ?? a.latestVersion;
      const verB = b.activeVersion ?? b.latestVersion;
      if (sortOrder === 'oldest') {
        return new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
      }
      if (sortOrder === 'title') {
        return a.title.localeCompare(b.title);
      }
      if (sortOrder === 'pages') {
        return (verB?.pageCount ?? 0) - (verA?.pageCount ?? 0);
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

  const totalChunks = documents.reduce((sum, d) => sum + (d.activeVersion?.chunkCount ?? 0), 0);
  const totalTables = documents.reduce((sum, d) => sum + (d.activeVersion?.tableCount ?? 0), 0);
  const activeQueueCount = documents.filter(
    (d) => d.latestVersion && ['queued', 'processing'].includes(d.latestVersion.status)
  ).length;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <input
        ref={versionInputRef}
        type="file"
        accept=".pdf,.docx,.csv,.tsv,.md,.markdown,.txt,.json,.html,.htm,.xml,.log"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && uploadTargetDocId) {
            void uploadFiles(e.target.files, uploadTargetDocId);
          }
        }}
      />

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border transition-colors p-6 bg-white ${
          isDragging ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-lg font-semibold text-slate-900">
              My Documents
            </h1>
            <p className="text-sm text-slate-600">
              Drop PDF, DOCX, CSV, Markdown, TXT, JSON, or HTML files (up to 50 MB each, 20 per batch). Uploads queue cleanly in the background so you can keep adding files anytime.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.csv,.tsv,.md,.markdown,.txt,.json,.html,.htm,.xml,.log"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void uploadFiles(e.target.files);
              }}
            />
            <button
              type="button"
              disabled={submittingUpload}
              onClick={() => fileInputRef.current?.click()}
              className="h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              <span>{submittingUpload ? `Queuing ${uploadingCount}...` : 'Upload files'}</span>
            </button>
          </div>
        </div>

        {activeQueueCount > 0 && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900">
            <div className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700 shrink-0" />
              <span>
                Background queue active: <span className="font-semibold">{activeQueueCount}</span>{' '}
                {activeQueueCount === 1 ? 'document is' : 'documents are'} currently extracting, chunking, or embedding. You can continue uploading additional files.
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Feedback Notices */}
      {errorBanner && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 flex items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner(null)} className="text-red-700 hover:text-red-900 shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {uploadNotice && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Upload queue status</span>
            <button type="button" onClick={() => setUploadNotice(null)} className="text-slate-400 hover:text-slate-700">
              <X className="w-4 h-4" />
            </button>
          </div>
          {uploadNotice.map((item, idx) => (
            <div key={idx} className="text-sm flex items-center gap-2">
              {item.status === 'queued' ? (
                <>
                  <Clock className="w-4 h-4 text-blue-700 shrink-0" />
                  <span className="text-slate-900 font-medium">{item.filename}</span>
                  <span className="text-slate-500">
                    queued as <span className="font-mono text-xs text-slate-800">v{item.versionNumber}</span>
                    {item.supersededPreviousVersion ? ' (existing version stays active until ready)' : ''}
                  </span>
                </>
              ) : item.status === 'duplicate' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="text-slate-900 font-medium">{item.filename}</span>
                  <span className="text-slate-500">
                    {item.duplicateReason === 'already_processing'
                      ? `already in progress as v${item.versionNumber}`
                      : `skipped duplicate (identical content already Ready at v${item.versionNumber})`}
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
                  <span className="text-red-800">
                    <span className="font-medium">{item.filename}:</span> {item.error}
                  </span>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Search, Filter, Sort & View Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 max-w-sm min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, summary, or topic..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                ['all', 'All'],
                ['pdf', 'PDF'],
                ['docx', 'DOCX'],
                ['table', 'With Tables'],
                ['text', 'Text / MD'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFileTypeFilter(val)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  fileTypeFilter === val ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 sm:gap-3 shrink-0">
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {documents.length} docs · {totalChunks} chunks · {totalTables} tables
          </span>

          <select
            aria-label="Sort documents"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as SortOrder)}
            className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="title">Title A–Z</option>
            <option value="pages">Most pages</option>
          </select>

          <div className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              aria-label="List view"
              onClick={() => setViewMode('list')}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'list' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Grid view"
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'grid' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Document List / Grid */}
      {loading ? (
        <div className="space-y-4">
          {[0, 1].map((n) => (
            <div key={n} className="h-36 rounded-xl border border-slate-200 bg-white animate-pulse p-6" />
          ))}
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center space-y-3">
          <FileText className="w-8 h-8 text-slate-300 mx-auto" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            {documents.length === 0 ? 'No documents uploaded yet' : 'No matching documents'}
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            {documents.length === 0
              ? 'Upload contracts, PDFs with tables, manuals, or CSV spreadsheets to generate automatic document briefings and start asking grounded questions.'
              : 'Try adjusting your search query or file-type filter.'}
          </p>
          {documents.length === 0 ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-2 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>Upload your first document</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setFileTypeFilter('all');
              }}
              className="mt-2 h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className={viewMode === 'grid' ? 'grid grid-cols-1 lg:grid-cols-2 gap-4' : 'space-y-4'}>
          {filteredDocs.map((doc) => {
            const active = doc.activeVersion;
            const latest = doc.latestVersion;
            const primary = active ?? latest;
            if (!primary) return null;

            const primaryStage = getStageDisplay(primary);
            const hasPendingNewer = Boolean(latest && latest.id !== primary.id);
            const pendingStage = latest ? getStageDisplay(latest) : null;
            const isExpanded = expandedHistoryId === doc.id;
            const isConfirmingDelete = confirmDeleteDocId === doc.id;
            const isBusy = busyDocId === doc.id;
            const isPrimaryReady = primary.status === 'ready';

            const badgeColor =
              primaryStage.tone === 'ready'
                ? 'text-emerald-700'
                : primaryStage.tone === 'waiting_quota'
                ? 'text-amber-700'
                : primaryStage.tone === 'failed'
                ? 'text-red-700'
                : 'text-blue-700';

            return (
              <article
                key={doc.id}
                className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
              >
                <div className="p-5 sm:p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <FileTypeIcon filename={primary.filename} />
                        {onViewDocumentDetail ? (
                          <button
                            type="button"
                            onClick={() => onViewDocumentDetail(doc.id)}
                            className="font-display text-base font-semibold text-slate-900 hover:text-blue-700 text-left truncate max-w-full"
                          >
                            {doc.title}
                          </button>
                        ) : (
                          <h2 className="font-display text-base font-semibold text-slate-900 truncate">
                            {doc.title}
                          </h2>
                        )}
                        <span className={`font-mono text-xs font-medium tabular-nums inline-flex items-center gap-1 ${badgeColor}`}>
                          {primaryStage.tone === 'processing' && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>
                            v{primary.versionNumber} · {primaryStage.label}
                          </span>
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 tabular-nums">
                        <span className="font-medium text-slate-700">{primary.docType}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[200px]">{primary.filename}</span>
                        <span aria-hidden="true">·</span>
                        <span>{primary.pageCount} {primary.pageCount === 1 ? 'page' : 'pages'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{primary.tableCount} {primary.tableCount === 1 ? 'table' : 'tables'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{primary.chunkCount} chunks</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(primary.fileSize)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatShortDate(primary.createdAt)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!isPrimaryReady && (primary.status === 'failed' || primary.status === 'waiting_quota') && (
                        <button
                          type="button"
                          disabled={retryingVersionId === primary.id}
                          onClick={() => void handleRetryVersion(doc.id, primary)}
                          className="h-9 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{retryingVersionId === primary.id ? 'Retrying...' : 'Retry'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={!isPrimaryReady}
                        onClick={() => onAskQuestionAboutDoc(doc.id)}
                        title={isPrimaryReady ? 'Chat with this document' : 'Wait until status is Ready'}
                        className="h-9 px-3 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Chat</span>
                      </button>
                    </div>
                  </div>

                  {/* Primary non-ready progress / error status */}
                  {!isPrimaryReady && (
                    <div
                      className={`rounded-lg border p-3.5 space-y-2 text-xs ${
                        primaryStage.tone === 'failed'
                          ? 'border-red-200 bg-red-50 text-red-900'
                          : primaryStage.tone === 'waiting_quota'
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-blue-200 bg-blue-50/60 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-medium flex items-center gap-1.5">
                          {primaryStage.tone === 'failed' ? (
                            <AlertCircle className="w-3.5 h-3.5 text-red-700 shrink-0" />
                          ) : primaryStage.tone === 'waiting_quota' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          ) : (
                            <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" />
                          )}
                          <span>{primary.stageLabel || primaryStage.label}</span>
                        </span>
                        <span className="font-mono tabular-nums text-[11px]">
                          {primaryStage.tone === 'processing'
                            ? `${Math.min(99, primary.progressPct)}%`
                            : `Attempt ${primary.attempts}/${primary.maxAttempts}`}
                          {primary.totalChunks > 0 ? ` · ${primary.processedChunks}/${primary.totalChunks} chunks` : ''}
                          {' · '}Updated {formatShortTime(primary.updatedAt)}
                        </span>
                      </div>

                      {primaryStage.tone === 'processing' && (
                        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full bg-blue-700 rounded-full transition-all duration-300"
                            style={{ width: `${Math.max(8, Math.min(99, primary.progressPct))}%` }}
                          />
                        </div>
                      )}

                      {primary.errorMessage && (
                        <p className="text-xs leading-relaxed">
                          {primary.errorMessage}
                          {primary.nextRetryAt && (
                            <span className="font-mono ml-1.5">
                              (Next retry at {formatShortTime(primary.nextRetryAt)})
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Newer background version status while active v1 stays searchable */}
                  {hasPendingNewer && latest && pendingStage && (
                    <div
                      className={`rounded-lg border p-3.5 space-y-2 text-xs ${
                        pendingStage.tone === 'failed'
                          ? 'border-red-200 bg-red-50 text-red-900'
                          : pendingStage.tone === 'waiting_quota'
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-blue-200 bg-blue-50/60 text-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          New version v{latest.versionNumber}: {pendingStage.label}
                          {latest.stageLabel ? ` — ${latest.stageLabel}` : ''}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums text-[11px]">
                            {pendingStage.tone === 'processing'
                              ? `${Math.min(99, latest.progressPct)}%`
                              : latest.status}
                            {' · '}v{primary.versionNumber} remains active until ready
                          </span>
                          {(latest.status === 'failed' || latest.status === 'waiting_quota') && (
                            <button
                              type="button"
                              disabled={retryingVersionId === latest.id}
                              onClick={() => void handleRetryVersion(doc.id, latest)}
                              className="px-2 py-1 rounded border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-medium inline-flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Retry v{latest.versionNumber}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {pendingStage.tone === 'processing' && (
                        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full bg-blue-700 rounded-full transition-all duration-300"
                            style={{ width: `${Math.max(8, Math.min(99, latest.progressPct))}%` }}
                          />
                        </div>
                      )}
                      {latest.errorMessage && <p className="text-xs">{latest.errorMessage}</p>}
                    </div>
                  )}

                  {/* Briefing Summary */}
                  {isPrimaryReady && (
                    <div className="pt-3 border-t border-slate-100 space-y-2.5">
                      <p className="text-sm text-slate-700 leading-relaxed line-clamp-3">
                        {primary.summary}
                      </p>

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
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {primary.suggestedQuestions.slice(0, viewMode === 'grid' ? 2 : 3).map((q) => (
                            <button
                              key={q}
                              type="button"
                              onClick={() => onAskQuestionAboutDoc(doc.id, q)}
                              className="text-left text-xs text-blue-700 hover:text-blue-900 bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded-lg px-2.5 py-1.5 transition-colors"
                            >
                              {q}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Action Toolbar */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={submittingUpload || isBusy}
                      onClick={() => {
                        setUploadTargetDocId(doc.id);
                        versionInputRef.current?.click();
                      }}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Replace version</span>
                    </button>

                    <button
                      type="button"
                      disabled={!isPrimaryReady || primary.chunkCount === 0}
                      onClick={() => void handleInspectChunks(doc, primary)}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect parsed</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDownloadFile(doc, primary)}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExpandedHistoryId(isExpanded ? null : doc.id)}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span className="tabular-nums">Versions ({doc.versions.length})</span>
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDeleteDocId(isConfirmingDelete ? null : doc.id)}
                      aria-label={`Delete ${doc.title}`}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 hover:border-red-200 hover:bg-red-50 text-slate-500 hover:text-red-700 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors ml-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>

                  {/* Delete Confirmation Dialog */}
                  {isConfirmingDelete && (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="text-xs sm:text-sm text-red-900">
                        Permanently delete <span className="font-semibold">{doc.title}</span> and all {doc.versions.length}{' '}
                        {doc.versions.length === 1 ? 'version' : 'versions'}? Source files, chunks, and embeddings will be permanently wiped.
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDocId(null)}
                          className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleHardDeleteDocument(doc)}
                          className="h-8 px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-medium whitespace-nowrap"
                        >
                          {isBusy ? 'Purging...' : 'Confirm delete'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Expandable Version History */}
                {isExpanded && (
                  <div className="border-t border-slate-200 bg-slate-50 px-5 sm:px-6 py-4 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-700">
                      Version History (only Active &amp; Ready version is searched by AI Chat)
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2 pr-3 font-medium">Ver</th>
                            <th className="py-2 pr-3 font-medium">Status</th>
                            <th className="py-2 pr-3 font-medium">Filename</th>
                            <th className="py-2 pr-3 font-medium text-right">Pages</th>
                            <th className="py-2 pr-3 font-medium text-right">Tables</th>
                            <th className="py-2 pr-3 font-medium text-right">Chunks</th>
                            <th className="py-2 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 tabular-nums">
                          {doc.versions.map((ver) => {
                            const vStage = getStageDisplay(ver);
                            return (
                              <tr key={ver.id} className="text-slate-700">
                                <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                                  v{ver.versionNumber}
                                </td>
                                <td className="py-2.5 pr-3">
                                  {ver.isActive && ver.status === 'ready' ? (
                                    <span className="font-medium text-emerald-700">Active</span>
                                  ) : ver.status === 'ready' ? (
                                    <span className="text-slate-500">Superseded</span>
                                  ) : ver.status === 'failed' ? (
                                    <span className="font-medium text-red-700">Failed</span>
                                  ) : ver.status === 'waiting_quota' ? (
                                    <span className="font-medium text-amber-700">Waiting quota</span>
                                  ) : (
                                    <span className="font-medium text-blue-700">
                                      {vStage.label} ({Math.min(99, ver.progressPct)}%)
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 pr-3 max-w-[160px] truncate">{ver.filename}</td>
                                <td className="py-2.5 pr-3 text-right font-mono">{ver.pageCount}</td>
                                <td className="py-2.5 pr-3 text-right font-mono">{ver.tableCount}</td>
                                <td className="py-2.5 pr-3 text-right font-mono">{ver.chunkCount}</td>
                                <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                                  {(ver.status === 'failed' || ver.status === 'waiting_quota') && (
                                    <button
                                      type="button"
                                      disabled={retryingVersionId === ver.id}
                                      onClick={() => void handleRetryVersion(doc.id, ver)}
                                      className="text-amber-700 hover:underline font-medium"
                                    >
                                      Retry
                                    </button>
                                  )}
                                  {ver.status === 'ready' && ver.chunkCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => void handleInspectChunks(doc, ver)}
                                      className="text-blue-700 hover:underline font-medium"
                                    >
                                      Inspect
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void handleDownloadFile(doc, ver)}
                                    className="text-slate-700 hover:underline font-medium"
                                  >
                                    Download
                                  </button>
                                  {!ver.isActive && ver.status === 'ready' && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleActivateVersion(doc.id, ver.id, ver.versionNumber)}
                                      className="text-slate-700 hover:text-slate-900 hover:underline font-medium"
                                    >
                                      Activate
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleHardDeleteVersion(doc, ver)}
                                    className="text-red-700 hover:underline font-medium"
                                  >
                                    Purge
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Parsed Chunks & Tables Inspector Modal */}
      {inspectorState.open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Parsed document chunks inspector"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[86vh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-base font-semibold text-slate-900 truncate">
                  {inspectorState.title} — <span className="font-mono text-sm">v{inspectorState.versionNumber}</span>
                </h2>
                <p className="text-xs text-slate-500 truncate">
                  {inspectorState.filename} · {inspectorState.chunks.length} indexed chunks
                </p>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setInspectorState((p) => ({ ...p, filter: 'all' }))}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      inspectorState.filter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    All Chunks
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorState((p) => ({ ...p, filter: 'table' }))}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      inspectorState.filter === 'table' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    Tables Only
                  </button>
                </div>
                <button
                  type="button"
                  aria-label="Close inspector"
                  onClick={() => setInspectorState((p) => ({ ...p, open: false }))}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50">
              {inspectorState.loading ? (
                <p className="text-sm text-slate-500">Loading parsed chunks...</p>
              ) : (
                inspectorState.chunks
                  .filter((c) => inspectorState.filter === 'all' || c.chunkType === 'table')
                  .map((chunk) => (
                    <div key={chunk.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
                        <div className="flex items-center gap-2">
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
              {!inspectorState.loading &&
                inspectorState.filter === 'table' &&
                inspectorState.chunks.every((c) => c.chunkType !== 'table') && (
                  <p className="text-sm text-slate-500 text-center py-8">
                    No multi-column tables were detected in this document version.
                  </p>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
