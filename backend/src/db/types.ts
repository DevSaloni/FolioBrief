export interface UserRecord {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface UserWithHash extends UserRecord {
  passwordHash: string;
}

export interface DocumentRecord {
  id: string;
  familyKey: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersionWithJobRecord {
  id: string;
  documentId: string;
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
  status: string;
  processingStage: string;
  progressPct: number;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  jobId: string | null;
  stageLabel: string | null;
  attempts: number;
  maxAttempts: number;
  totalChunks: number;
  processedChunks: number;
  embeddingBatches: number;
  reusedChunks: number;
  errorCategory: string | null;
  nextRetryAt: string | null;
  durationMs: number | null;
}

export interface CreateQueuedVersionParams {
  userId: string;
  documentId: string;
  isNewDocument: boolean;
  familyKey: string;
  title: string;
  versionId: string;
  versionNumber: number;
  filename: string;
  mimeType: string;
  fileSize: number;
  filePath: string;
  sha256: string;
  jobId: string;
  now: string;
}

export interface VersionDetailHeader {
  id: string;
  versionNumber: number;
  isActive: boolean;
  filename: string;
  title: string;
}

export interface ChunkPreviewRecord {
  id: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: string;
  content: string;
  tokenEstimate: number;
}

export interface ClaimedJob {
  id: string;
  documentId: string;
  versionId: string;
  userId: string;
  attempts: number;
  maxAttempts: number;
}

export interface JobVersionPayload {
  id: string;
  documentId: string;
  versionId: string;
  userId: string;
  filename: string;
  mimeType: string;
  filePath: string;
  versionNumber: number;
}

export interface UpdateStageParams {
  jobId: string;
  versionId: string;
  userId: string;
  jobStatus: string;
  versionStatus: string;
  stage: string;
  stageLabel: string;
  progressPct: number;
  now: string;
  extraJobFields?: {
    totalChunks?: number;
    processedChunks?: number;
    embeddingBatches?: number;
    reusedChunks?: number;
  };
}

export interface CompleteIndexingChunkInput {
  id: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: string;
  content: string;
  contentSha256: string;
  embeddingModel: string;
  tokenEstimate: number;
  embedding: number[];
}

export interface CompleteIndexingParams {
  jobId: string;
  documentId: string;
  versionId: string;
  userId: string;
  pageCount: number;
  tableCount: number;
  docType: string;
  summary: string;
  keyTopics: string[];
  suggestedQuestions: string[];
  reusedCount: number;
  completedAt: string;
  durationMs: number;
  chunks: CompleteIndexingChunkInput[];
}

export interface MarkJobOutcomeParams {
  jobId: string;
  versionId: string;
  userId: string;
  jobStatus: string;
  versionStatus: string;
  stageLabel: string;
  errorCategory: string;
  errorMessage: string;
  nextRetryAt: string | null;
  now: string;
}

export interface ActiveChunkCandidate {
  id: string;
  versionId: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  chunkType: string;
  content: string;
  embeddingModel: string | null;
  embedding: number[] | null;
  semanticScore: number | null;
}

export interface ConversationRecord {
  id: string;
  title: string;
  scopeDocumentIds: string[];
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  firstUserMessage?: string | null;
}

export interface MessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Array<Record<string, unknown>>;
  groundingStatus: string | null;
  createdAt: string;
}

export interface RecordAskExchangeParams {
  convId: string;
  userId: string;
  userMsgId: string;
  question: string;
  userMsgTime: string;
  assistantMsgId: string;
  answerMarkdown: string;
  citations: Array<Record<string, unknown>>;
  groundingStatus: string;
  assistantMsgTime: string;
  nextTitle: string;
}

export interface DashboardPayload {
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

export interface MonitorDbPayload {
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
  jobs: Array<{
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
  }>;
}

export interface DatabaseAdapter {
  readonly provider: 'postgres' | 'sqlite';
  init(): Promise<void>;
  close(): Promise<void>;
  healthCheck(): Promise<{ ok: boolean; provider: string; detail?: string }>;

  findUserById(id: string): Promise<UserRecord | null>;
  findUserByEmail(email: string): Promise<UserWithHash | null>;
  createUserWithDefaultConversation(params: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    conversationId: string;
    now: string;
  }): Promise<void>;
  updateUserName(userId: string, name: string): Promise<void>;
  updateUserPasswordHash(userId: string, passwordHash: string): Promise<void>;
  deleteUser(userId: string): Promise<void>;

  listUserDocumentsWithVersions(userId: string): Promise<{
    documents: DocumentRecord[];
    versions: DocumentVersionWithJobRecord[];
  }>;
  findDocumentByIdForUser(documentId: string, userId: string): Promise<{ id: string; title: string } | null>;
  findDocumentByFamilyKeyForUser(familyKey: string, userId: string): Promise<{ id: string; title: string } | null>;
  findInFlightSameHashVersion(
    documentId: string,
    userId: string,
    sha256: string
  ): Promise<{ versionId: string; versionNumber: number; jobId: string } | null>;
  findReadyActiveSameHashVersion(
    documentId: string,
    userId: string,
    sha256: string
  ): Promise<{ versionId: string; versionNumber: number } | null>;
  getNextVersionNumber(documentId: string, userId: string): Promise<number>;
  createQueuedVersionAndJob(params: CreateQueuedVersionParams): Promise<void>;
  getDocumentVersionForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<VersionDetailHeader | null>;
  getVersionFileRecordForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<{ filename: string; mimeType: string; filePath: string } | null>;
  getVersionChunksForUser(
    versionId: string,
    documentId: string,
    userId: string
  ): Promise<ChunkPreviewRecord[]>;
  getVersionStatus(
    versionId: string
  ): Promise<{ status: string; processingStage: string; errorMessage: string | null } | null>;
  activateDocumentVersion(
    userId: string,
    documentId: string,
    versionId: string,
    now: string
  ): Promise<boolean>;
  hardDeleteDocument(
    userId: string,
    documentId: string
  ): Promise<{ deleted: boolean; fileKeys: string[]; chunksPurged: number }>;
  hardDeleteVersion(
    userId: string,
    documentId: string,
    versionId: string
  ): Promise<{ deleted: boolean; documentDeleted: boolean; fileKeys: string[]; chunksPurged: number }>;
  recordPendingStorageDeletion(
    userId: string,
    storageKey: string,
    errorMessage: string,
    now: string
  ): Promise<void>;
  listPendingStorageDeletions(
    limit?: number
  ): Promise<Array<{ id: string; userId: string; storageKey: string }>>;
  removePendingStorageDeletion(id: string): Promise<void>;

  claimNextQueuedJob(
    inFlightVersionIds: Set<string>,
    nowIso: string
  ): Promise<{ job: ClaimedJob | null; nextScheduledRetryAt: string | null }>;
  hasReadyOrUpcomingQueuedJob(
    nowIso: string
  ): Promise<{ hasReady: boolean; nextScheduledRetryAt: string | null }>;
  getJobWithVersion(jobId: string): Promise<JobVersionPayload | null>;
  updateProcessingStage(params: UpdateStageParams): Promise<void>;
  updateVersionDocumentStats(params: {
    versionId: string;
    userId: string;
    pageCount: number;
    tableCount: number;
    now: string;
  }): Promise<void>;
  lookupUserCachedEmbeddings(
    userId: string,
    embeddingModel: string,
    hashes: string[]
  ): Promise<Map<string, number[]>>;
  completeVersionIndexing(params: CompleteIndexingParams): Promise<void>;
  deleteChunksForVersion(versionId: string, userId: string): Promise<void>;
  markJobOutcome(params: MarkJobOutcomeParams): Promise<void>;
  retryDocumentJob(
    userId: string,
    documentId: string,
    versionId: string,
    nowIso: string
  ): Promise<boolean>;
  recoverPendingJobs(nowIso: string): Promise<{ recoveredCount: number; totalQueued: number }>;

  searchActiveChunksHybrid(params: {
    userId: string;
    embeddingModel: string;
    queryVector: number[];
    scopeDocumentIds?: string[];
  }): Promise<ActiveChunkCandidate[]>;

  listConversations(userId: string): Promise<ConversationRecord[]>;
  updateConversationTitle(convId: string, userId: string, title: string): Promise<void>;
  createConversation(params: {
    id: string;
    userId: string;
    title: string;
    scopeDocumentIds: string[];
    now: string;
  }): Promise<ConversationRecord>;
  findConversationForUser(convId: string, userId: string): Promise<ConversationRecord | null>;
  updateConversation(params: {
    convId: string;
    userId: string;
    title: string;
    scopeDocumentIds: string[];
    now: string;
  }): Promise<void>;
  deleteConversation(convId: string, userId: string): Promise<boolean>;
  filterOwnedDocumentIds(userId: string, docIds: string[]): Promise<string[]>;
  listExistingDocumentIds(userId: string): Promise<Set<string>>;
  listConversationMessages(convId: string, userId: string): Promise<MessageRecord[]>;
  listConversationHistoryText(
    convId: string,
    userId: string
  ): Promise<Array<{ role: 'user' | 'assistant'; content: string }>>;
  getUserDocumentReadiness(
    userId: string
  ): Promise<Array<{ id: string; hasReady: boolean; hasProcessing: boolean }>>;
  recordAskExchange(params: RecordAskExchangeParams): Promise<void>;
  getDashboardData(userId: string): Promise<DashboardPayload>;
  getMonitorData(userId: string): Promise<MonitorDbPayload>;
}
