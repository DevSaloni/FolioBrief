'use client';

import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Clock,
  FileText,
  FolderOpen,
  MessageSquare,
  Search,
  Sparkles,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import type { Conversation, DashboardData, DocumentItem, User } from '../types';

interface OverviewDashboardProps {
  user: User;
  dashboard: DashboardData | null;
  documents: DocumentItem[];
  conversations: Conversation[];
  loading: boolean;
  onNavigateToDocuments: (initialSearch?: string) => void;
  onNavigateToDocumentDetail: (documentId: string) => void;
  onNavigateToChat: (conversationId?: string) => void;
  onNavigateToProfile: () => void;
  onAskQuestionAboutDoc: (documentId: string, question?: string) => void;
}

function formatRelativeTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return iso;
  }
}

export function OverviewDashboard({
  user,
  dashboard,
  documents,
  conversations,
  loading,
  onNavigateToDocuments,
  onNavigateToDocumentDetail,
  onNavigateToChat,
  onNavigateToProfile,
  onAskQuestionAboutDoc,
}: OverviewDashboardProps) {
  const [quickSearch, setQuickSearch] = useState('');

  const stats = dashboard?.stats ?? {
    totalDocuments: documents.length,
    indexedDocuments: documents.filter((d) => d.activeVersion?.status === 'ready').length,
    totalVersions: documents.reduce((sum, d) => sum + d.versions.length, 0),
    totalChunks: documents.reduce((sum, d) => sum + (d.activeVersion?.chunkCount ?? 0), 0),
    totalTables: documents.reduce((sum, d) => sum + (d.activeVersion?.tableCount ?? 0), 0),
    totalConversations: conversations.length,
    totalMessages: 0,
  };

  const recentDocs = documents.slice(0, 4);
  const recentConversations = conversations.slice(0, 4);
  const suggestedPrompts = documents
    .flatMap((d) =>
      (d.activeVersion?.suggestedQuestions ?? []).slice(0, 2).map((q) => ({
        docId: d.id,
        docTitle: d.title,
        question: q,
      }))
    )
    .slice(0, 4);

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    onNavigateToDocuments(quickSearch.trim());
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-8">
      {/* Welcome Header & Quick Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Welcome back, {user.name.split(' ')[0]}
          </h1>
          <p className="text-sm text-slate-600">
            Your private knowledge base indexes active document versions for verified, cited answers.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
          <form onSubmit={handleSearchSubmit} className="relative sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder="Search documents..."
              aria-label="Search documents"
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </form>
          <button
            type="button"
            onClick={() => onNavigateToDocuments()}
            className="h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Document</span>
          </button>
        </div>
      </div>

      {/* Real Database Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500">Total Documents</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '—' : stats.totalDocuments}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {stats.totalVersions} stored {stats.totalVersions === 1 ? 'version' : 'versions'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500">Successfully Indexed</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '—' : stats.indexedDocuments}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {stats.totalChunks} chunks · {stats.totalTables} tables
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500">AI Conversations</div>
          <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '—' : stats.totalConversations}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {stats.totalMessages} recorded {stats.totalMessages === 1 ? 'message' : 'messages'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500">Retrieval Policy</div>
          <div className="font-display text-lg font-semibold text-slate-900 pt-0.5">
            Active Versions Only
          </div>
          <div className="text-xs text-slate-500">Superseded drafts excluded</div>
        </div>
      </div>

      {/* Quick Actions */}
      <section aria-label="Quick actions" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigateToDocuments()}
          className="rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/30 p-4 text-left space-y-1 transition-colors"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Upload className="w-4 h-4 text-blue-700 shrink-0" />
            <span>Upload Document</span>
          </div>
          <p className="text-xs text-slate-500 leading-snug">Add PDF, DOCX, or TXT files</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateToChat()}
          className="rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/30 p-4 text-left space-y-1 transition-colors"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <MessageSquare className="w-4 h-4 text-blue-700 shrink-0" />
            <span>Open AI Chat</span>
          </div>
          <p className="text-xs text-slate-500 leading-snug">Ask cited questions</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateToDocuments()}
          className="rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/30 p-4 text-left space-y-1 transition-colors"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <FolderOpen className="w-4 h-4 text-blue-700 shrink-0" />
            <span>Document Library</span>
          </div>
          <p className="text-xs text-slate-500 leading-snug">Manage versions &amp; tables</p>
        </button>

        <button
          type="button"
          onClick={onNavigateToProfile}
          className="rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/30 p-4 text-left space-y-1 transition-colors"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <UserIcon className="w-4 h-4 text-blue-700 shrink-0" />
            <span>User Profile</span>
          </div>
          <p className="text-xs text-slate-500 leading-snug">View account &amp; storage</p>
        </button>
      </section>

      {/* Empty State or Populated Workspace Sections */}
      {!loading && documents.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 sm:p-10 text-center space-y-4">
          <FileText className="w-9 h-9 text-slate-300 mx-auto" />
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Start by uploading your first document
            </h2>
            <p className="text-sm text-slate-600 max-w-lg mx-auto">
              Drop a PDF with financial tables, a Word contract, a CSV table, or a policy manual.
              FolioBrief generates a plain-English briefing and makes every page searchable with
              citations.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigateToDocuments()}
              className="h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>Go to My Documents</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 7 Columns: Recent Documents & Suggested Questions */}
          <div className="lg:col-span-7 space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Recent Documents
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateToDocuments()}
                  className="text-xs font-medium text-blue-700 hover:underline inline-flex items-center gap-1"
                >
                  <span>View all</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {recentDocs.map((doc) => {
                  const displayVer = doc.activeVersion ?? doc.latestVersion;
                  if (!displayVer) return null;
                  const isReady = doc.activeVersion?.status === 'ready';
                  return (
                    <div
                      key={doc.id}
                      className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onNavigateToDocumentDetail(doc.id)}
                        className="min-w-0 flex-1 text-left space-y-0.5 focus:outline-none"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-slate-900 hover:text-blue-700 truncate">
                            {doc.title}
                          </span>
                          <span
                            className={`font-mono text-xs tabular-nums shrink-0 ${
                              isReady
                                ? 'text-emerald-700'
                                : displayVer.status === 'failed'
                                ? 'text-red-700'
                                : 'text-blue-700'
                            }`}
                          >
                            v{displayVer.versionNumber} ·{' '}
                            {isReady ? 'Ready' : displayVer.processingStage}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums truncate">
                          {displayVer.docType} · {displayVer.pageCount}p · {displayVer.tableCount}{' '}
                          tables · {formatRelativeTime(displayVer.createdAt)}
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={!isReady}
                        onClick={() => onAskQuestionAboutDoc(doc.id)}
                        className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{isReady ? 'Chat' : 'Indexing'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>

            {suggestedPrompts.length > 0 && (
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-blue-700" />
                    <span>Suggested Questions from Your Files</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => onNavigateToChat()}
                    className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                  >
                    Open chat
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {suggestedPrompts.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => onAskQuestionAboutDoc(item.docId, item.question)}
                      className="text-left rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 p-3.5 space-y-1 transition-colors"
                    >
                      <div className="text-xs font-medium text-blue-700 truncate">
                        {item.docTitle}
                      </div>
                      <div className="text-xs text-slate-800 leading-snug">{item.question}</div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right 5 Columns: Recent Conversations & Activity */}
          <div className="lg:col-span-5 space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Recent Conversations
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateToChat()}
                  className="text-xs font-medium text-blue-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>Open AI Chat</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {recentConversations.length === 0 ? (
                  <div className="p-5 text-xs sm:text-sm text-slate-500">
                    Start a conversation to ask grounded questions across your indexed documents.
                  </div>
                ) : (
                  recentConversations.map((conv) => (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => onNavigateToChat(conv.id)}
                      className="w-full text-left px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          {conv.title}
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {conv.scopeDocumentIds.length === 0
                            ? 'All active documents'
                            : `Scoped to ${conv.scopeDocumentIds.length} doc${
                                conv.scopeDocumentIds.length === 1 ? '' : 's'
                              }`}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                        {formatRelativeTime(conv.updatedAt)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Recent Activity
                </h2>
                <Clock className="w-4 h-4 text-slate-400" />
              </div>
              <div className="divide-y divide-slate-100">
                {!dashboard || dashboard.recentActivity.length === 0 ? (
                  <div className="p-5 text-xs sm:text-sm text-slate-500">
                    Activity will appear here as you upload files and ask questions.
                  </div>
                ) : (
                  dashboard.recentActivity.map((item) => (
                    <div key={item.id} className="px-5 py-3.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-blue-700">
                          {item.type === 'document_uploaded'
                            ? 'Document indexed'
                            : item.type === 'version_updated'
                            ? 'New version activated'
                            : 'Question asked'}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {formatRelativeTime(item.timestamp)}
                        </span>
                      </div>
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {item.title}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{item.detail}</div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
