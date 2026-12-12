'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { LandingPage } from '../components/LandingPage';
import { Logo } from '../components/Logo';
import { ToastContainer, type ToastItem } from '../components/Toast';
import { apiFetch, setMemoryToken } from '../lib/api';
import type { User } from '../types';

export default function HomePage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [signOutModalOpen, setSignOutModalOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    apiFetch<{ authenticated: boolean; user: User | null }>('/api/auth/session')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setCheckingSession(false));
  }, []);

  async function performSignOut() {
    setSigningOut(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
      setMemoryToken(null);
      setUser(null);
      setSignOutModalOpen(false);
      notify('success', 'You have been signed out safely.');
    } finally {
      setSigningOut(false);
    }
  }

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
        <Logo variant="loading" theme="light" />
        <span>Loading FolioBrief...</span>
      </div>
    );
  }

  return (
    <>
      <LandingPage
        user={user}
        onNavigateLogin={() => router.push('/login')}
        onNavigateSignup={() => router.push('/signup')}
        onNavigateDashboard={() => router.push('/dashboard')}
        onRequestSignOut={() => setSignOutModalOpen(true)}
      />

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
    </>
  );
}
