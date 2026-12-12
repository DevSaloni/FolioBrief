'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  FileText,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import { Logo } from '../../components/Logo';
import { ToastContainer, type ToastItem } from '../../components/Toast';
import { apiFetch, setMemoryToken } from '../../lib/api';
import type { Conversation, DashboardData, DocumentItem, User } from '../../types';

interface WorkspaceContextValue {
  user: User;
  setUser: (user: User) => void;
  documents: DocumentItem[];
  dashboard: DashboardData | null;
  docsLoading: boolean;
  vaultInitialSearch: string;
  setVaultInitialSearch: (q: string) => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;
  pendingQuestion: string | null;
  clearPendingQuestion: () => void;
  loadWorkspaceData: () => Promise<void>;
  handleCreateConversation: (scopeDocumentIds?: string[]) => Promise<Conversation | null>;
  handleDeleteConversation: (id: string) => Promise<void>;
  handleUpdateConversationScope: (id: string, scopeDocumentIds: string[]) => Promise<void>;
  handleConversationUpdated: (conversation: Conversation) => void;
  handleRenameConversation: (id: string, title: string) => Promise<void>;
  handleAskQuestionAboutDoc: (documentId: string, question?: string) => Promise<void>;
  requestSignOut: () => void;
  notify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}

function resolveHeaderTitle(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/dashboard';
  if (clean === '/dashboard') return 'Dashboard';
  if (clean === '/documents') return 'My Documents';
  if (clean.startsWith('/documents/')) return 'Document Details';
  if (clean === '/chat') return 'AI Conversations';
  if (clean === '/settings') return 'Settings';
  if (clean === '/profile') return 'User Profile';
  if (clean === '/dev/monitor') return 'Developer Diagnostics';
  return 'Dashboard';
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || '/dashboard';

  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [signOutModalOpen, setSignOutModalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [vaultInitialSearch, setVaultInitialSearch] = useState('');

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [prevPathname, setPrevPathname] = useState(pathname);
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    setMobileNavOpen(false);
  }

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px) and (max-width: 1023px)');
    const apply = () => {
      if (mq.matches) {
        setSidebarCollapsed(true);
      }
    };
    const timer = setTimeout(apply, 0);
    mq.addEventListener('change', apply);
    return () => {
      clearTimeout(timer);
      mq.removeEventListener('change', apply);
    };
  }, []);

  const notify = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setDocsLoading(true);
    try {
      const [docsRes, convsRes, dashRes] = await Promise.all([
        apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
        apiFetch<{ conversations: Conversation[] }>('/api/conversations'),
        apiFetch<DashboardData>('/api/dashboard'),
      ]);
      setDocuments(docsRes.documents);
      setConversations(convsRes.conversations);
      setDashboard(dashRes);
      setActiveConversationId((prev) => {
        if (prev && convsRes.conversations.some((c) => c.id === prev)) return prev;
        return convsRes.conversations[0]?.id ?? null;
      });
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    apiFetch<{ authenticated: boolean; user: User | null }>('/api/auth/session')
      .then((res) => {
        setUser(res.user);
        if (!res.user) {
          router.replace(
            '/login?notice=' +
              encodeURIComponent('Please sign in to access your FolioBrief dashboard.')
          );
        }
      })
      .catch(() => {
        setUser(null);
        router.replace(
          '/login?notice=' +
            encodeURIComponent('Please sign in to access your FolioBrief dashboard.')
        );
      })
      .finally(() => {
        setCheckingSession(false);
      });
  }, [router]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    Promise.all([
      apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
      apiFetch<{ conversations: Conversation[] }>('/api/conversations'),
      apiFetch<DashboardData>('/api/dashboard'),
    ])
      .then(([docsRes, convsRes, dashRes]) => {
        if (cancelled) return;
        setDocuments(docsRes.documents);
        setConversations(convsRes.conversations);
        setDashboard(dashRes);
        setActiveConversationId((prev) => {
          if (prev && convsRes.conversations.some((c) => c.id === prev)) return prev;
          return convsRes.conversations[0]?.id ?? null;
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user]);

  const hasInFlightJobs = documents.some((d) =>
    d.versions.some((v) => v.status === 'queued' || v.status === 'processing')
  );

  useEffect(() => {
    if (!user || !hasInFlightJobs) return;
    const timer = setInterval(() => {
      void Promise.all([
        apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
        apiFetch<DashboardData>('/api/dashboard'),
      ])
        .then(([docsRes, dashRes]) => {
          setDocuments(docsRes.documents);
          setDashboard(dashRes);
        })
        .catch(() => undefined);
    }, 1500);
    return () => clearInterval(timer);
  }, [user, hasInFlightJobs]);

  const handleCreateConversation = useCallback(
    async (scopeDocumentIds?: string[]): Promise<Conversation | null> => {
      try {
        const res = await apiFetch<{ conversation: Conversation }>('/api/conversations', {
          method: 'POST',
          body: JSON.stringify({
            title: 'New conversation',
            scopeDocumentIds: scopeDocumentIds ?? [],
          }),
        });
        setConversations((prev) => [res.conversation, ...prev]);
        setActiveConversationId(res.conversation.id);
        return res.conversation;
      } catch {
        notify('error', 'Could not create conversation.');
        return null;
      }
    },
    [notify]
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      try {
        await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
        setConversations((prev) => {
          const next = prev.filter((c) => c.id !== id);
          if (activeConversationId === id) {
            setActiveConversationId(next[0]?.id ?? null);
          }
          return next;
        });
        notify('info', 'Conversation deleted.');
      } catch {
        notify('error', 'Failed to delete conversation.');
      }
    },
    [activeConversationId, notify]
  );

  const handleUpdateConversationScope = useCallback(
    async (id: string, scopeDocumentIds: string[]) => {
      await apiFetch(`/api/conversations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ scopeDocumentIds }),
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, scopeDocumentIds } : c))
      );
    },
    []
  );

  const handleConversationUpdated = useCallback((updated: Conversation) => {
    setConversations((prev) => {
      const exists = prev.some((c) => c.id === updated.id);
      const next = exists
        ? prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c))
        : [updated, ...prev];
      return [...next].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    });
    void apiFetch<DashboardData>('/api/dashboard')
      .then((dashRes) => setDashboard(dashRes))
      .catch(() => undefined);
  }, []);

  const handleRenameConversation = useCallback(
    async (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      try {
        const res = await apiFetch<{ ok: boolean; conversation?: Conversation }>(
          `/api/conversations/${id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ title: trimmed }),
          }
        );
        setConversations((prev) =>
          prev.map((c) =>
            c.id === id
              ? {
                  ...c,
                  title: res.conversation?.title ?? trimmed,
                  updatedAt: res.conversation?.updatedAt ?? c.updatedAt,
                }
              : c
          )
        );
      } catch {
        notify('error', 'Failed to rename conversation.');
      }
    },
    [notify]
  );

  const handleAskQuestionAboutDoc = useCallback(
    async (documentId: string, question?: string) => {
      let targetConvId = activeConversationId;
      if (question) {
        const created = await handleCreateConversation([documentId]);
        if (created) targetConvId = created.id;
      } else if (targetConvId) {
        await handleUpdateConversationScope(targetConvId, [documentId]);
      } else {
        const created = await handleCreateConversation([documentId]);
        if (created) targetConvId = created.id;
      }

      if (targetConvId) {
        setActiveConversationId(targetConvId);
      }
      if (question) {
        setPendingQuestion(question);
      }
      router.push('/chat');
    },
    [activeConversationId, handleCreateConversation, handleUpdateConversationScope, router]
  );

  const clearPendingQuestion = useCallback(() => {
    setPendingQuestion(null);
  }, []);

  async function performSignOut() {
    setSigningOut(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
      setMemoryToken(null);
      setUser(null);
      setDocuments([]);
      setDashboard(null);
      setConversations([]);
      setActiveConversationId(null);
      setPendingQuestion(null);
      setVaultInitialSearch('');
      setSignOutModalOpen(false);
      router.replace('/');
    } finally {
      setSigningOut(false);
    }
  }

  if (checkingSession || !user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
        <Logo variant="loading" theme="light" />
        <span>Loading FolioBrief...</span>
      </div>
    );
  }

  const mainNavItems = [
    { id: 'home', label: 'Home', icon: Home, href: '/' },
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
    { id: 'documents', label: 'My Documents', icon: FileText, href: '/documents' },
    { id: 'chat', label: 'AI Conversations', icon: MessageSquare, href: '/chat' },
  ] as const;

  const bottomNavItems = [
    { id: 'settings', label: 'Settings', icon: Settings, href: '/settings' },
    { id: 'profile', label: 'User Profile', icon: UserIcon, href: '/profile' },
  ] as const;

  const isDocsActive = pathname === '/documents' || pathname.startsWith('/documents/');
  const isChatRoute = pathname === '/chat';
  const headerTitle = resolveHeaderTitle(pathname);

  function renderSidebarContent(isMobileDrawer: boolean, currentUser: User) {
    const collapsed = !isMobileDrawer && sidebarCollapsed;

    return (
      <div
        className={`flex flex-col h-full bg-slate-900 text-slate-100 shrink-0 transition-[width] duration-200 ease-out ${
          collapsed ? 'w-[72px]' : 'w-60'
        }`}
      >
        <div
          className={`h-14 flex items-center border-b border-slate-800 shrink-0 ${
            collapsed ? 'px-3 justify-center' : 'px-4 justify-between gap-2'
          }`}
        >
          <Link
            href="/"
            aria-label="FolioBrief Home"
            title="Go to FolioBrief homepage"
            onClick={() => setMobileNavOpen(false)}
            className="text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
          >
            <Logo variant={collapsed ? 'mark' : 'compact'} theme="dark" />
          </Link>

          {isMobileDrawer ? (
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileNavOpen(false)}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            !collapsed && (
              <button
                type="button"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                onClick={() => setSidebarCollapsed(true)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )
          )}
        </div>

        {collapsed && !isMobileDrawer && (
          <div className="px-3 pt-3 flex justify-center">
            <button
              type="button"
              aria-label="Expand sidebar"
              title="Expand sidebar"
              onClick={() => setSidebarCollapsed(false)}
              className="w-10 h-9 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center justify-center transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* MAIN NAVIGATION */}
        <nav
          aria-label="Main navigation"
          className="flex-1 px-3 py-4 space-y-1 overflow-y-auto overflow-x-visible"
        >
          {!collapsed && (
            <div className="px-3 pb-1.5 text-[11px] font-medium text-slate-400">Workspace</div>
          )}
          {mainNavItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.id === 'documents' ? isDocsActive : pathname === item.href;
            return (
              <div key={item.id} className="relative group/nav">
                <Link
                  href={item.href}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  onClick={() => setMobileNavOpen(false)}
                  className={`w-full min-h-[44px] ${
                    collapsed ? 'px-0 justify-center' : 'px-3 justify-between'
                  } rounded-lg text-sm font-medium flex items-center transition-colors ${
                    active
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className={`flex items-center ${collapsed ? '' : 'gap-2.5 truncate'}`}>
                    <Icon className="w-4 h-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!collapsed && item.id === 'documents' && (
                    <span className="font-mono text-xs tabular-nums text-slate-300">
                      {documents.length}
                    </span>
                  )}
                </Link>
                {collapsed && (
                  <span
                    role="tooltip"
                    className="pointer-events-none opacity-0 group-hover/nav:opacity-100 transition-opacity fixed md:absolute left-full top-1/2 -translate-y-1/2 ml-2 z-50 px-2.5 py-1 rounded-md bg-slate-950 text-white text-xs font-medium whitespace-nowrap shadow-md border border-slate-700"
                  >
                    {item.label}
                  </span>
                )}
              </div>
            );
          })}
        </nav>

        {/* BOTTOM NAVIGATION */}
        <div className="p-3 border-t border-slate-800 space-y-1 shrink-0">
          {bottomNavItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <div key={item.id} className="relative group/nav">
                <Link
                  href={item.href}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  onClick={() => setMobileNavOpen(false)}
                  className={`w-full min-h-[42px] ${
                    collapsed ? 'px-0 justify-center' : 'px-3 justify-start gap-2.5'
                  } rounded-lg text-sm font-medium flex items-center transition-colors ${
                    active
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </Link>
                {collapsed && (
                  <span
                    role="tooltip"
                    className="pointer-events-none opacity-0 group-hover/nav:opacity-100 transition-opacity absolute left-full top-1/2 -translate-y-1/2 ml-2 z-50 px-2.5 py-1 rounded-md bg-slate-950 text-white text-xs font-medium whitespace-nowrap shadow-md border border-slate-700"
                  >
                    {item.label}
                  </span>
                )}
              </div>
            );
          })}

          {!collapsed && (
            <Link
              href="/profile"
              onClick={() => setMobileNavOpen(false)}
              className="block w-full text-left mt-2 px-3 py-2 rounded-lg bg-slate-800/70 hover:bg-slate-800 transition-colors"
            >
              <div className="text-xs font-semibold text-white truncate">{currentUser.name}</div>
              <div className="text-[11px] text-slate-400 truncate">{currentUser.email}</div>
            </Link>
          )}

          <div className="relative group/nav pt-1">
            <button
              type="button"
              aria-label="Sign Out"
              title={collapsed ? 'Sign Out' : undefined}
              onClick={() => {
                setMobileNavOpen(false);
                setSignOutModalOpen(true);
              }}
              className={`w-full min-h-[42px] ${
                collapsed ? 'px-0 justify-center' : 'px-3 justify-start gap-2.5'
              } rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 text-sm font-medium flex items-center transition-colors`}
            >
              <LogOut className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Sign Out</span>}
            </button>
            {collapsed && (
              <span
                role="tooltip"
                className="pointer-events-none opacity-0 group-hover/nav:opacity-100 transition-opacity absolute left-full top-1/2 -translate-y-1/2 ml-2 z-50 px-2.5 py-1 rounded-md bg-slate-950 text-white text-xs font-medium whitespace-nowrap shadow-md border border-slate-700"
              >
                Sign Out
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <WorkspaceContext.Provider
      value={{
        user,
        setUser,
        documents,
        dashboard,
        docsLoading,
        vaultInitialSearch,
        setVaultInitialSearch,
        conversations,
        activeConversationId,
        setActiveConversationId,
        pendingQuestion,
        clearPendingQuestion,
        loadWorkspaceData,
        handleCreateConversation,
        handleDeleteConversation,
        handleUpdateConversationScope,
        handleConversationUpdated,
        handleRenameConversation,
        handleAskQuestionAboutDoc,
        requestSignOut: () => setSignOutModalOpen(true),
        notify,
      }}
    >
      <div className="h-dvh flex bg-slate-50 text-slate-900 overflow-hidden">
        <aside className="hidden md:flex shrink-0">{renderSidebarContent(false, user)}</aside>

        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <div className="w-60 max-w-[82vw] h-full shadow-xl">
              {renderSidebarContent(true, user)}
            </div>
            <button
              type="button"
              aria-label="Close navigation backdrop"
              onClick={() => setMobileNavOpen(false)}
              className="flex-1 bg-slate-950/45"
            />
          </div>
        )}

        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <header className="h-14 border-b border-slate-200 bg-white px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileNavOpen(true)}
                className="md:hidden h-10 w-10 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
              <span className="text-sm font-semibold text-slate-900 truncate">
                {headerTitle}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/"
                className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <Home className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Home</span>
              </Link>
              {pathname !== '/dashboard' && (
                <Link
                  href="/dashboard"
                  className="hidden sm:inline-flex h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Dashboard</span>
                </Link>
              )}
              {pathname !== '/documents' && (
                <Link
                  href="/documents"
                  className="h-9 px-2.5 sm:px-3.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Upload Document</span>
                  <span className="sm:hidden">Upload</span>
                </Link>
              )}
            </div>
          </header>

          {isChatRoute ? children : <main className="flex-1 overflow-y-auto">{children}</main>}
        </div>

        {signOutModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm sign out"
            className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          >
            <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4 shadow-lg">
              <div className="space-y-1.5">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Sign out of FolioBrief?
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Your session will end on this device. All uploaded documents and conversation
                  history remain safely saved in your account.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={() => setSignOutModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={() => void performSignOut()}
                  className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{signingOut ? 'Signing out...' : 'Sign Out'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </div>
    </WorkspaceContext.Provider>
  );
}
