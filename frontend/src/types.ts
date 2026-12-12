export interface User {
  id: string;
  email: string;
  name: string;
  createdAt?: string;
}

export interface DocumentVersion {
  id: string;
  versionNumber: number;
  isActive: boolean;
  filename: string;
  mimeType: string;
  fileSize: number;
  pageCount: number;
  chunkCount: number;
  tableCount: number;
  docType: string;
  summary: string;
  keyTopics: string[];
  suggestedQuestions: string[];
  status: 'queued' | 'processing' | 'ready' | 'waiting_quota' | 'failed' | string;
  processingStage: string;
  progressPct: number;
  stageLabel: string | null;
  errorMessage: string | null;
  errorCategory: string | null;
  jobId: string | null;
  attempts: number;
  maxAttempts: number;
  totalChunks: number;
  processedChunks: number;
  embeddingBatches: number;
  reusedChunks: number;
  nextRetryAt: string | null;
  durationMs: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentItem {
  id: string;
  familyKey: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  activeVersion: DocumentVersion | null;
  latestVersion: DocumentVersion | null;
  versions: DocumentVersion[];
}

export interface ChunkPreview {
  id: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: 'prose' | 'table' | string;
  content: string;
  tokenEstimate: number;
}

export interface Conversation {
  id: string;
  title: string;
  scopeDocumentIds: string[];
  messageCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Citation {
  citationNumber: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: string;
  excerpt: string;
  content: string;
  score: number;
  isCitedInAnswer: boolean;
  documentDeleted?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  groundingStatus: 'grounded' | 'partial' | 'conflicting' | 'insufficient' | null;
  unverifiedNotes?: string;
  createdAt: string;
}

export interface DashboardData {
  stats: {
    totalDocuments: number;
    indexedDocuments: number;
    totalVersions: number;
    totalChunks: number;
    totalTables: number;
    totalConversations: number;
    totalMessages: number;
  };
  recentActivity: Array<{
    id: string;
    type: 'document_uploaded' | 'version_updated' | 'question_asked';
    title: string;
    detail: string;
    timestamp: string;
    targetId: string;
  }>;
}

export interface MonitorJob {
  id: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  filename: string;
  versionNumber: number;
  status: string;
  stageLabel: string;
  progressPct: number;
  attempts: number;
  maxAttempts: number;
  totalChunks: number;
  processedChunks: number;
  embeddingBatches: number;
  reusedChunks: number;
  errorCategory: string | null;
  errorMessage: string | null;
  nextRetryAt: string | null;
  durationMs: number | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface MonitorData {
  summary: {
    totalDocuments: number;
    totalJobs: number;
    queuedJobs: number;
    processingJobs: number;
    completedJobs: number;
    failedJobs: number;
    waitingQuotaJobs: number;
    totalEmbeddingBatches: number;
    totalReusedChunks: number;
    avgDurationMs: number | null;
  };
  gemini: {
    geminiRequestsTotal: number;
    embeddingRequestsTotal: number;
    embeddingBatchesTotal: number;
    embeddingChunksEmbedded: number;
    embeddingChunksReused: number;
    retryCount: number;
    maxConcurrentRequests: number;
    activeRequests: number;
    lastApiErrorCategory: string | null;
    lastApiErrorMessage: string | null;
    lastApiErrorModel: string | null;
    lastApiErrorAt: string | null;
    recentRetries: Array<{ at: string; model: string; category: string; reason: string }>;
  };
  queue: {
    maxConcurrentJobs: number;
    activeWorkers: number;
    peakActiveWorkers: number;
  };
  jobs: MonitorJob[];
}
