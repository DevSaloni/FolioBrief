'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthView } from '../../components/AuthView';
import { Logo } from '../../components/Logo';
import { apiFetch } from '../../lib/api';
import type { User } from '../../types';

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const notice = searchParams.get('notice');
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    apiFetch<{ authenticated: boolean; user: User | null }>('/api/auth/session')
      .then((res) => {
        if (res.user) {
          router.replace('/dashboard');
        } else {
          setChecking(false);
        }
      })
      .catch(() => setChecking(false));
  }, [router]);

  if (checking) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
        <Logo variant="loading" theme="light" />
        <span>Loading FolioBrief...</span>
      </div>
    );
  }

  return (
    <AuthView
      initialMode="login"
      notice={notice}
      onModeChange={(nextMode) => {
        router.replace(nextMode === 'signup' ? '/signup' : '/login');
      }}
      onBackHome={() => router.push('/')}
      onAuthenticated={() => router.replace('/dashboard')}
    />
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-sm text-slate-600">
          <Logo variant="loading" theme="light" />
          <span>Loading FolioBrief...</span>
        </div>
      }
    >
      <LoginPageContent />
    </Suspense>
  );
}
