'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  GitCompare,
  Info,
  MessageSquare,
  PanelRightClose,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { apiFetch } from '../lib/api';
import type { ChatMessage, Citation, Conversation, DocumentItem } from '../types';

interface ChatWorkspaceProps {
  documents: DocumentItem[];
  conversations: Conversation[];
  activeConversationId: string | null;
  pendingQuestion: string | null;
  onClearPendingQuestion: () => void;
  onSelectConversation: (id: string) => void;
  onCreateConversation: (scopeDocumentIds?: string[]) => Promise<Conversation | null>;
  onDeleteConversation: (id: string) => Promise<void>;
  onUpdateConversationScope: (id: string, scopeDocumentIds: string[]) => Promise<void>;
  onConversationUpdated: (conversation: Conversation) => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onGoToVault: () => void;
}

function linkifyInlineCitations(markdown: string): string {
  return markdown.replace(/\[(\d+)\](?!\()/g, '[$1](#cite-$1)');
}

function isSafeExternalHref(href: string | undefined): boolean {
  if (!href) return false;
  try {
    const parsed = new URL(href, window.location.origin);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function ChatWorkspace({
  documents,
  conversations,
  activeConversationId,
  pendingQuestion,
  onClearPendingQuestion,
  onSelectConversation,
  onCreateConversation,
  onDeleteConversation,
  onUpdateConversationScope,
  onConversationUpdated,
  onRenameConversation,
  onGoToVault,
}: ChatWorkspaceProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [input, setInput] = useState('');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);

  const [threadSearch, setThreadSearch] = useState('');
  const [showMobileThreads, setShowMobileThreads] = useState(false);
  const [collapsedEvidenceIds, setCollapsedEvidenceIds] = useState<Record<string, boolean>>({});
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const [inspector, setInspector] = useState<{
    open: boolean;
    citations: Citation[];
    selectedNumber: number;
  }>({
    open: false,
    citations: [],
    selectedNumber: 1,
  });

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activeConversation = conversations.find((c) => c.id === activeConversationId) ?? null;
  const scopedIds = useMemo(
    () => activeConversation?.scopeDocumentIds ?? [],
    [activeConversation]
  );

  const targetDocs =
    scopedIds.length > 0 ? documents.filter((d) => scopedIds.includes(d.id)) : documents;
  const scopedReadyDocs = targetDocs.filter((d) => d.activeVersion?.status === 'ready');
  const scopedProcessingDocs = targetDocs.filter(
    (d) => d.latestVersion && ['queued', 'processing'].includes(d.latestVersion.status)
  );
  const readyDocCount = scopedReadyDocs.length;
  const hasAnyDocs = documents.length > 0;
  const canAsk = readyDocCount > 0 && !asking;

  const [prevConvId, setPrevConvId] = useState<string | null>(activeConversationId);
  if (prevConvId !== activeConversationId) {
    setPrevConvId(activeConversationId);
    setMessages([]);
    setError(null);
    setLastFailedQuestion(null);
    setLoadingMessages(Boolean(activeConversationId));
  }

  useEffect(() => {
    if (!activeConversationId) {
      return;
    }

    let cancelled = false;
    apiFetch<{ messages: ChatMessage[] }>(`/api/conversations/${activeConversationId}/messages`)
      .then((res) => {
        if (!cancelled) {
          setMessages(res.messages);
          setInspector({ open: false, citations: [], selectedNumber: 1 });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load conversation.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeConversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, asking]);

  const submitQuestion = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !canAsk) return;

      let convId = activeConversationId;
      if (!convId) {
        const created = await onCreateConversation();
        if (!created) return;
        convId = created.id;
      }

      const optimisticUserMsg: ChatMessage = {
        id: `temp-${Date.now()}`,
        role: 'user',
        content: trimmed,
        citations: [],
        groundingStatus: null,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, optimisticUserMsg]);
      setInput('');
      setAsking(true);
      setError(null);
      setLastFailedQuestion(null);

      try {
        const res = await apiFetch<{
          conversation?: Conversation;
          userMessage: ChatMessage;
          assistantMessage: ChatMessage;
        }>(`/api/conversations/${convId}/ask`, {
          method: 'POST',
          body: JSON.stringify({
            question: trimmed,
            scopeDocumentIds: scopedIds,
          }),
        });

        setMessages((prev) => [
          ...prev.filter((m) => m.id !== optimisticUserMsg.id),
          res.userMessage,
          res.assistantMessage,
        ]);

        if (res.conversation) {
          onConversationUpdated(res.conversation);
        }

        if (res.assistantMessage.citations.length > 0) {
          const firstCited =
            res.assistantMessage.citations.find((c) => c.isCitedInAnswer) ??
            res.assistantMessage.citations[0];
          setInspector({
            open: true,
            citations: res.assistantMessage.citations,
            selectedNumber: firstCited.citationNumber,
          });
        }
      } catch (err) {
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUserMsg.id));
        setInput(trimmed);
        setLastFailedQuestion(trimmed);
        setError(err instanceof Error ? err.message : 'Failed to answer question.');
      } finally {
        setAsking(false);
      }
    },
    [activeConversationId, canAsk, onConversationUpdated, onCreateConversation, scopedIds]
  );

  useEffect(() => {
    if (pendingQuestion && activeConversationId && canAsk && !loadingMessages) {
      const q = pendingQuestion;
      const timer = setTimeout(() => {
        onClearPendingQuestion();
        void submitQuestion(q);
      }, 0);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [
    pendingQuestion,
    activeConversationId,
    canAsk,
    loadingMessages,
    onClearPendingQuestion,
    submitQuestion,
  ]);

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitQuestion(input);
    }
  }

  function handleToggleScopeDoc(docId: string) {
    if (!activeConversation) return;
    const exists = scopedIds.includes(docId);
    const next = exists ? scopedIds.filter((id) => id !== docId) : [...scopedIds, docId];
    void onUpdateConversationScope(activeConversation.id, next);
  }

  function openCitation(citations: Citation[], citationNumber: number) {
    setInspector({
      open: true,
      citations,
      selectedNumber: citationNumber,
    });
  }

  const filteredConversations = conversations.filter((c) => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return true;
    return c.title.toLowerCase().includes(q);
  });

  const starterPrompts = scopedReadyDocs
    .flatMap((d) =>
      (d.activeVersion?.suggestedQuestions ?? []).map((q) => ({
        docTitle: d.title,
        question: q,
      }))
    )
    .slice(0, 4);

  const selectedCitation =
    inspector.citations.find((c) => c.citationNumber === inspector.selectedNumber) ??
    inspector.citations[0] ??
    null;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white">
      <div className="p-3.5 border-b border-slate-200 space-y-2.5">
        <button
          type="button"
          onClick={() => {
            void onCreateConversation();
            setShowMobileThreads(false);
          }}
          className="w-full h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New conversation</span>
        </button>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={threadSearch}
            onChange={(e) => setThreadSearch(e.target.value)}
            placeholder="Search conversations..."
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-5">
        <div className="space-y-1">
          <div className="px-2 pb-1 text-xs font-semibold text-slate-500">Conversations</div>
          {filteredConversations.length === 0 ? (
            <p className="px-2 py-2 text-xs text-slate-400">No matching threads.</p>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = conv.id === activeConversationId;
              const isEditing = editingConvId === conv.id;

              if (isEditing) {
                return (
                  <form
                    key={conv.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const next = editingTitle.trim();
                      setEditingConvId(null);
                      if (next && next !== conv.title) {
                        void onRenameConversation(conv.id, next);
                      }
                    }}
                    className="flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1.5"
                  >
                    <input
                      type="text"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setEditingConvId(null);
                        }
                      }}
                      autoFocus
                      maxLength={120}
                      aria-label="Conversation name"
                      className="flex-1 min-w-0 h-7 px-2 rounded border border-blue-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="submit"
                      aria-label="Save conversation name"
                      className="p-1 rounded text-blue-700 hover:bg-blue-100 shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel rename"
                      onClick={() => setEditingConvId(null)}
                      className="p-1 rounded text-slate-500 hover:bg-slate-200 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                );
              }

              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                    isSelected
                      ? 'bg-blue-50 text-blue-900 font-medium'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <button
                    type="button"
                    title={conv.title}
                    onClick={() => {
                      onSelectConversation(conv.id);
                      setShowMobileThreads(false);
                    }}
                    className="flex-1 text-left truncate"
                  >
                    {conv.title}
                  </button>
                  <div
                    className={`flex items-center gap-1 shrink-0 transition-opacity ${
                      isSelected
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`Rename thread ${conv.title}`}
                      onClick={() => {
                        setEditingConvId(conv.id);
                        setEditingTitle(conv.title);
                      }}
                      className="p-0.5 text-slate-400 hover:text-blue-700"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    {conversations.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Delete thread ${conv.title}`}
                        onClick={() => void onDeleteConversation(conv.id)}
                        className="p-0.5 text-slate-400 hover:text-red-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Active Document Scope */}
        <div className="space-y-2 pt-3 border-t border-slate-200">
          <div className="px-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Document scope</span>
            {scopedIds.length > 0 && activeConversation && (
              <button
                type="button"
                onClick={() => void onUpdateConversationScope(activeConversation.id, [])}
                className="text-xs text-blue-700 hover:underline"
              >
                All docs
              </button>
            )}
          </div>

          {documents.length === 0 ? (
            <p className="px-2 text-xs text-slate-500">No documents uploaded yet.</p>
          ) : (
            <div className="space-y-1">
              <p className="px-2 text-[11px] text-slate-500">
                {scopedIds.length === 0
                  ? `Searching ${readyDocCount} ready ${readyDocCount === 1 ? 'doc' : 'docs'}`
                  : `Scoped to ${scopedReadyDocs.length} ready of ${scopedIds.length} selected`}
              </p>
              {documents.map((doc) => {
                const checked = scopedIds.length === 0 || scopedIds.includes(doc.id);
                const activeVer = doc.activeVersion;
                const latestVer = doc.latestVersion;
                const displayVer = activeVer ?? latestVer;
                const isDocReady = activeVer?.status === 'ready';
                return (
                  <label
                    key={doc.id}
                    className="flex items-start gap-2 px-2 py-1.5 rounded-md hover:bg-slate-50 cursor-pointer text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={scopedIds.includes(doc.id)}
                      onChange={() => handleToggleScopeDoc(doc.id)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span className={`flex-1 min-w-0 leading-snug ${checked ? 'text-slate-800' : 'text-slate-400'}`}>
                      <span className="block truncate font-medium">{doc.title}</span>
                      {displayVer && (
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {isDocReady
                            ? `v${displayVer.versionNumber} · ${displayVer.pageCount}p · Ready`
                            : `v${displayVer.versionNumber} · ${displayVer.status === 'waiting_quota' ? 'Quota paused' : displayVer.status === 'failed' ? 'Failed' : `${Math.min(99, displayVer.progressPct)}%`}`}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex-1 flex min-h-0 bg-slate-50 relative">
      {/* Desktop Conversation Sidebar */}
      <aside className="w-72 border-r border-slate-200 hidden lg:flex flex-col min-h-0 shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile Thread Drawer */}
      {showMobileThreads && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full border-r border-slate-200 shadow-lg">
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label="Close threads drawer"
            onClick={() => setShowMobileThreads(false)}
            className="flex-1 bg-slate-900/30"
          />
        </div>
      )}

      {/* Center Chat Canvas */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Context Strip */}
        <div className="h-11 px-3 sm:px-6 border-b border-slate-200 bg-white flex items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setShowMobileThreads(true)}
              className="lg:hidden h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Conversations</span>
            </button>
            <div className="text-xs text-slate-600 truncate">
              {!hasAnyDocs ? (
                <span>Upload documents to start grounded Q&amp;A</span>
              ) : scopedIds.length === 0 ? (
                <span>
                  Searching <span className="font-medium text-slate-900">{readyDocCount} ready {readyDocCount === 1 ? 'document' : 'documents'}</span> · Active versions only
                </span>
              ) : (
                <span>
                  Scoped to <span className="font-medium text-slate-900">{readyDocCount} ready</span> of {scopedIds.length} selected · Active versions only
                </span>
              )}
            </div>
          </div>

          {inspector.citations.length > 0 && !inspector.open && (
            <button
              type="button"
              onClick={() => setInspector((p) => ({ ...p, open: true }))}
              className="text-xs font-medium text-blue-700 hover:text-blue-900 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Inspect sources</span>
            </button>
          )}
        </div>

        {/* Messages Stream */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-3xl mx-auto space-y-6">
            {hasAnyDocs && (scopedProcessingDocs.length > 0 || readyDocCount === 0) && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    {readyDocCount === 0 && scopedProcessingDocs.length > 0
                      ? `${scopedProcessingDocs.length} document${scopedProcessingDocs.length === 1 ? ' is' : 's are'} still processing. Chat unlocks automatically once indexing reaches Ready.`
                      : readyDocCount === 0
                      ? 'No documents in this scope are Ready yet. Check My Documents to retry failed or quota-paused uploads.'
                      : `${scopedProcessingDocs.length} document${scopedProcessingDocs.length === 1 ? ' has' : 's have'} a background update running. Answers search currently Ready versions.`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onGoToVault}
                  className="font-semibold text-amber-900 hover:underline whitespace-nowrap"
                >
                  View status
                </button>
              </div>
            )}

            {documents.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3 mt-6">
                <Upload className="w-8 h-8 text-slate-300 mx-auto" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Your document vault is empty
                </h2>
                <p className="text-sm text-slate-600 max-w-md mx-auto">
                  Upload a PDF, Word contract, CSV table, or Markdown memo first. Answers are strictly grounded in your uploaded files.
                </p>
                <button
                  type="button"
                  onClick={onGoToVault}
                  className="mt-2 h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  <span>Go to My Documents</span>
                </button>
              </div>
            ) : loadingMessages ? (
              <div className="space-y-4">
                <div className="h-16 rounded-xl bg-white border border-slate-200 animate-pulse" />
                <div className="h-28 rounded-xl bg-white border border-slate-200 animate-pulse" />
              </div>
            ) : messages.length === 0 ? (
              <div className="py-6 space-y-6">
                <div className="space-y-1.5">
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    Ask a question across your documents
                  </h2>
                  <p className="text-sm text-slate-600">
                    Every answer distinguishes verified facts, partial evidence, conflicting sources, and missing information with clickable page citations.
                  </p>
                </div>

                {starterPrompts.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-500">
                      Suggested questions from your uploaded files
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {starterPrompts.map((item, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => void submitQuestion(item.question)}
                          className="text-left rounded-xl border border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/30 p-4 space-y-1 transition-colors"
                        >
                          <div className="text-xs font-medium text-blue-700 truncate">
                            {item.docTitle}
                          </div>
                          <div className="text-sm text-slate-800 leading-snug">
                            {item.question}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex flex-col items-end gap-1">
                      <div className="max-w-[85%] rounded-xl bg-slate-900 text-white px-4 py-3 text-sm leading-relaxed">
                        {msg.content}
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums px-1">
                        {formatMessageTime(msg.createdAt)}
                      </span>
                    </div>
                  );
                }

                const citedList = msg.citations.filter((c) => c.isCitedInAnswer);
                const displayCitations = citedList.length > 0 ? citedList : msg.citations;
                const evidenceCollapsed = collapsedEvidenceIds[msg.id] ?? false;

                return (
                  <div key={msg.id} className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
                    {/* Grounding Status Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-2 text-xs font-medium">
                        {msg.groundingStatus === 'grounded' && (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                            <span className="text-emerald-800">
                              Verified Answer ({displayCitations.length} {displayCitations.length === 1 ? 'source' : 'sources'})
                            </span>
                          </>
                        )}
                        {msg.groundingStatus === 'partial' && (
                          <>
                            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                            <span className="text-amber-800">
                              Partial Evidence — unsupported gap flagged
                            </span>
                          </>
                        )}
                        {msg.groundingStatus === 'conflicting' && (
                          <>
                            <GitCompare className="w-4 h-4 text-amber-700 shrink-0" />
                            <span className="text-amber-900">
                              Conflicting Sources — contradictory claims found
                            </span>
                          </>
                        )}
                        {msg.groundingStatus === 'insufficient' && (
                          <>
                            <Info className="w-4 h-4 text-red-700 shrink-0" />
                            <span className="text-red-800">
                              Insufficient Evidence — abstained from guessing
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {formatMessageTime(msg.createdAt)}
                        </span>
                        {msg.citations.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              openCitation(msg.citations, displayCitations[0]?.citationNumber ?? 1)
                            }
                            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                          >
                            Open inspector
                          </button>
                        )}
                      </div>
                    </div>

                    {/* AI Answer Body */}
                    <div className="doc-prose overflow-x-auto">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ href, children }) => {
                            if (href && href.startsWith('#cite-')) {
                              const num = Number(href.replace('#cite-', ''));
                              return (
                                <button
                                  type="button"
                                  onClick={() => openCitation(msg.citations, num)}
                                  className="inline-flex items-center justify-center font-mono text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded px-1.5 py-0.5 mx-0.5 align-baseline transition-colors"
                                  title="Inspect source excerpt"
                                >
                                  [{num}]
                                </button>
                              );
                            }
                            if (!isSafeExternalHref(href)) {
                              return <span>{children}</span>;
                            }
                            return (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-700 underline"
                              >
                                {children}
                              </a>
                            );
                          },
                        }}
                      >
                        {linkifyInlineCitations(msg.content)}
                      </ReactMarkdown>
                    </div>

                    {msg.unverifiedNotes && msg.groundingStatus !== 'grounded' && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                        <span className="font-semibold text-slate-900">Evidence note: </span>
                        {msg.unverifiedNotes}
                      </div>
                    )}

                    {/* Expandable / Collapsible Supporting Evidence Panel */}
                    {displayCitations.length > 0 && (
                      <div className="pt-3 border-t border-slate-100 space-y-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedEvidenceIds((prev) => ({ ...prev, [msg.id]: !evidenceCollapsed }))
                          }
                          className="w-full flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
                        >
                          <span>Supporting Evidence ({displayCitations.length})</span>
                          {evidenceCollapsed ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronUp className="w-4 h-4" />
                          )}
                        </button>

                        {!evidenceCollapsed && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {displayCitations.map((cit) => (
                              <button
                                key={cit.chunkId}
                                type="button"
                                onClick={() => openCitation(msg.citations, cit.citationNumber)}
                                className={`text-left text-xs rounded-lg border p-3 space-y-1 transition-colors ${
                                  inspector.open && selectedCitation?.chunkId === cit.chunkId
                                    ? 'border-blue-600 bg-blue-50/60 text-blue-950'
                                    : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-slate-900 truncate">
                                    <span className="font-mono font-semibold text-blue-700 mr-1.5">
                                      [{cit.citationNumber}]
                                    </span>
                                    {cit.documentTitle}
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                                    v{cit.versionNumber} · p.{cit.pageStart}
                                  </span>
                                </div>
                                {cit.documentDeleted ? (
                                  <div className="text-red-700 font-medium">
                                    Source document deleted by user
                                  </div>
                                ) : (
                                  <p className="text-slate-600 line-clamp-2 leading-snug">
                                    {cit.excerpt}
                                  </p>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {asking && (
              <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-medium text-blue-700">
                  <span className="w-2 h-2 rounded-full bg-blue-700 animate-ping" />
                  <span>Retrieving active excerpts and verifying citations...</span>
                </div>
                <div className="h-4 w-3/4 bg-slate-100 rounded animate-pulse" />
                <div className="h-4 w-1/2 bg-slate-100 rounded animate-pulse" />
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-4">
                <span>{error}</span>
                {lastFailedQuestion && (
                  <button
                    type="button"
                    onClick={() => void submitQuestion(lastFailedQuestion)}
                    className="h-8 px-3 rounded-lg bg-white border border-red-200 text-xs font-medium text-red-800 hover:bg-red-100 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Bottom Composer */}
        <div className="border-t border-slate-200 bg-white px-3 sm:px-6 py-3 shrink-0">
          <div className="max-w-3xl mx-auto">
            <div className="flex items-end gap-2 sm:gap-3 rounded-xl border border-slate-300 bg-white p-2 focus-within:ring-2 focus-within:ring-blue-600 focus-within:border-blue-600">
              <textarea
                rows={2}
                value={input}
                disabled={!canAsk}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  !hasAnyDocs
                    ? 'Upload a document in My Documents first...'
                    : readyDocCount === 0
                    ? 'Waiting for selected documents to finish indexing (Ready)...'
                    : 'Ask a specific question about clauses, numbers, or tables (Enter to send)...'
                }
                className="flex-1 min-w-0 resize-none border-0 bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                disabled={!canAsk || !input.trim()}
                onClick={() => void submitQuestion(input)}
                className="h-10 px-3 sm:px-4 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <span>Send</span>
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right Source Citation Inspector */}
      {inspector.open && (
        <aside className="fixed inset-y-0 right-0 z-40 w-full sm:w-96 xl:static xl:z-auto border-l border-slate-200 bg-white flex flex-col min-h-0 shrink-0 shadow-lg xl:shadow-none">
          <div className="h-12 px-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-semibold text-slate-900">Source Citation Panel</span>
            <button
              type="button"
              onClick={() => setInspector((p) => ({ ...p, open: false }))}
              aria-label="Close source citation panel"
              className="h-8 px-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center gap-1 text-xs font-medium"
            >
              <PanelRightClose className="w-4 h-4" />
              <span className="xl:hidden">Close</span>
            </button>
          </div>

          <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap gap-1.5 bg-slate-50 shrink-0">
            {inspector.citations.map((c) => (
              <button
                key={c.chunkId}
                type="button"
                onClick={() => setInspector((p) => ({ ...p, selectedNumber: c.citationNumber }))}
                className={`px-2 py-1 rounded text-xs font-mono font-medium transition-colors ${
                  selectedCitation?.citationNumber === c.citationNumber
                    ? 'bg-blue-700 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                [{c.citationNumber}]
              </button>
            ))}
          </div>

          {selectedCitation ? (
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="space-y-1.5 pb-3 border-b border-slate-200">
                <div className="text-sm font-semibold text-slate-900">
                  {selectedCitation.documentTitle}
                </div>
                <div className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Version v{selectedCitation.versionNumber}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {selectedCitation.pageStart === selectedCitation.pageEnd
                      ? `Page ${selectedCitation.pageStart}`
                      : `Pages ${selectedCitation.pageStart}-${selectedCitation.pageEnd}`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-sans">
                    {selectedCitation.chunkType === 'table' && (
                      <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                    )}
                    {selectedCitation.chunkType === 'table' ? 'Table excerpt' : 'Text excerpt'}
                  </span>
                </div>
                {selectedCitation.sectionTitle && (
                  <div className="text-xs text-slate-600">
                    Section: <span className="font-medium text-slate-800">{selectedCitation.sectionTitle}</span>
                  </div>
                )}
              </div>

              {selectedCitation.documentDeleted ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  This source document was permanently deleted from your workspace.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-500">Verbatim retrieved passage</div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 doc-prose overflow-x-auto">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {selectedCitation.content}
                    </ReactMarkdown>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-6 text-xs text-slate-500">Select a citation to inspect its verbatim source.</div>
          )}
        </aside>
      )}
    </div>
  );
}
