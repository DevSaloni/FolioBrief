'use client';

import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FileCheck2,
  Lock,
  SearchCheck,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, setMemoryToken } from '../lib/api';
import type { User } from '../types';
import { Logo } from './Logo';

interface AuthViewProps {
  initialMode?: 'signup' | 'login';
  notice?: string | null;
  onModeChange?: (mode: 'signup' | 'login') => void;
  onBackHome: () => void;
  onAuthenticated: (user: User) => void;
}

function DocumentIntelligenceGraphic() {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <svg
        viewBox="0 0 460 148"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-auto"
        role="img"
        aria-label="Diagram showing a parsed document table linked by citation to a grounded answer"
      >
        <rect x="4" y="8" width="184" height="132" rx="8" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.25" />
        <rect x="18" y="22" width="84" height="8" rx="3" fill="#0F172A" />
        <rect x="18" y="36" width="54" height="5" rx="2" fill="#94A3B8" />
        <rect x="18" y="52" width="156" height="68" rx="4" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1" />
        <rect x="18" y="52" width="156" height="18" rx="4" fill="#F1F5F9" />
        <line x1="18" y1="70" x2="174" y2="70" stroke="#E2E8F0" />
        <line x1="18" y1="95" x2="174" y2="95" stroke="#E2E8F0" />
        <line x1="94" y1="52" x2="94" y2="120" stroke="#E2E8F0" />
        <rect x="26" y="58" width="44" height="5" rx="2" fill="#475569" />
        <rect x="104" y="58" width="48" height="5" rx="2" fill="#475569" />
        <rect x="26" y="79" width="52" height="6" rx="2" fill="#64748B" />
        <rect x="104" y="79" width="42" height="6" rx="2" fill="#1D4ED8" />
        <rect x="26" y="104" width="48" height="6" rx="2" fill="#64748B" />
        <rect x="104" y="104" width="36" height="6" rx="2" fill="#64748B" />

        <path
          d="M192 82H248"
          stroke="#2563EB"
          strokeWidth="1.75"
          strokeDasharray="4 3"
          strokeLinecap="round"
        />
        <circle cx="220" cy="82" r="11" fill="#EFF6FF" stroke="#BFDBFE" strokeWidth="1.25" />
        <text x="220" y="86" textAnchor="middle" fill="#1D4ED8" fontSize="10" fontWeight="600" fontFamily="monospace">
          [1]
        </text>

        <rect x="252" y="16" width="204" height="116" rx="8" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1.25" />
        <rect x="266" y="30" width="94" height="14" rx="4" fill="#ECFDF5" />
        <circle cx="274" cy="37" r="3" fill="#15803D" />
        <rect x="282" y="34" width="66" height="6" rx="2" fill="#166534" />
        <rect x="266" y="56" width="172" height="7" rx="2.5" fill="#1E293B" />
        <rect x="266" y="71" width="152" height="7" rx="2.5" fill="#475569" />
        <rect x="266" y="86" width="118" height="7" rx="2.5" fill="#475569" />
        <rect x="266" y="104" width="108" height="16" rx="4" fill="#EFF6FF" stroke="#BFDBFE" strokeWidth="1" />
        <rect x="274" y="110" width="90" height="4" rx="2" fill="#1D4ED8" />
      </svg>
    </div>
  );
}

export function AuthView({
  initialMode = 'signup',
  notice = null,
  onModeChange,
  onBackHome,
  onAuthenticated,
}: AuthViewProps) {
  const [mode, setMode] = useState<'signup' | 'login'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  function switchMode(next: 'signup' | 'login') {
    setMode(next);
    setError(null);
    setSuccessMsg(null);
    onModeChange?.(next);
  }

  const passwordLongEnough = password.length >= 8;
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (mode === 'signup' && name.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!emailValid) {
      setError('Please enter a valid email address.');
      return;
    }
    if (mode === 'signup' && !passwordLongEnough) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (mode === 'login' && password.length === 0) {
      setError('Please enter your password.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body =
        mode === 'signup'
          ? { name: name.trim(), email: email.trim(), password }
          : { email: email.trim(), password };
      const res = await apiFetch<{ user: User; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMemoryToken(res.token);
      setSuccessMsg(
        mode === 'signup'
          ? 'Account created. Opening your workspace...'
          : 'Signed in. Opening your workspace...'
      );
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackHome}
            aria-label="Return to FolioBrief homepage"
            className="text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 shrink-0"
          >
            <Logo variant="full" theme="light" />
          </button>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onBackHome}
              className="h-9 px-2.5 sm:px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 hover:text-slate-900 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Back to Home</span>
              <span className="sm:hidden">Home</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode(mode === 'signup' ? 'login' : 'signup')}
              className="h-9 px-3 sm:px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs sm:text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              {mode === 'signup' ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center py-8 lg:py-12">
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left Side: Brand Narrative & Document Intelligence Diagram */}
          <section className="lg:col-span-7 space-y-6 order-2 lg:order-1">
            <div className="space-y-3">
              <h1 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-slate-900 max-w-xl text-balance leading-[1.14]">
                Your documents hold the answers. Let&apos;s find them.
              </h1>
              <p className="text-sm sm:text-base text-slate-600 max-w-xl leading-relaxed">
                Upload contracts, reports, manuals, and PDFs full of tables. Ask questions in plain
                language and inspect the exact source page behind every claim.
              </p>
            </div>

            <div className="max-w-lg">
              <DocumentIntelligenceGraphic />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FileCheck2 className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Evidence-backed answers</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Clickable page citations and honest abstention when files lack an answer.
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Private document workspace</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Per-account isolation, active-version locking, and complete hard deletion.
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <SearchCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Intelligent document search</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Table-aware PDF extraction paired with hybrid vector and exact keyword search.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                Your uploaded files and extracted embeddings remain strictly private to your account.
              </span>
            </div>
          </section>

          {/* Right Side: Clean Authentication Card */}
          <section className="lg:col-span-5 order-1 lg:order-2">
            <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-8 shadow-xs max-w-md mx-auto lg:max-w-none">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-5">
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className={`flex-1 py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'signup'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign up
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`flex-1 py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Log in
                </button>
              </div>

              <div className="mb-5">
                <h2 className="font-display text-xl font-semibold text-slate-900">
                  {mode === 'signup' ? 'Create your workspace' : 'Sign in to FolioBrief'}
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  {mode === 'signup'
                    ? 'Set up a private account to upload and query your files.'
                    : 'Enter your email and password to access your documents.'}
                </p>
              </div>

              {notice && !error && !successMsg && (
                <div
                  role="status"
                  className="mb-4 p-3 rounded-lg border border-blue-200 bg-blue-50 text-xs sm:text-sm text-blue-900"
                >
                  {notice}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mb-4 p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800"
                >
                  {error}
                </div>
              )}

              {successMsg && (
                <div
                  role="status"
                  className="mb-4 p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-sm text-emerald-800"
                >
                  {successMsg}
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                {mode === 'signup' && (
                  <div>
                    <label htmlFor="auth-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Full name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      minLength={2}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Rivera"
                      autoComplete="name"
                      className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@company.com"
                    autoComplete="email"
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={mode === 'signup' ? 8 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      className="w-full h-11 pl-3 pr-10 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {mode === 'signup' && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          passwordLongEnough ? 'text-emerald-700' : 'text-slate-300'
                        }`}
                      />
                      <span className={passwordLongEnough ? 'text-emerald-800' : 'text-slate-500'}>
                        Minimum 8 characters
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>
                    {loading
                      ? mode === 'signup'
                        ? 'Creating account...'
                        : 'Signing in...'
                      : mode === 'signup'
                      ? 'Create private workspace'
                      : 'Sign in'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
