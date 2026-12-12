'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FileCode2,
  FileSearch,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Layers,
  Lock,
  Menu,
  MessageSquare,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { User } from '../types';
import { Logo } from './Logo';

interface LandingPageProps {
  user: User | null;
  onNavigateLogin: () => void;
  onNavigateSignup: () => void;
  onNavigateDashboard: () => void;
  onRequestSignOut: () => void;
}

function HeroProductIllustration() {
  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Window Header */}
      <div className="h-10 px-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-2.5 h-2.5 rounded-full bg-slate-300 shrink-0" />
          <div className="w-2.5 h-2.5 rounded-full bg-slate-300 shrink-0" />
          <div className="w-2.5 h-2.5 rounded-full bg-slate-300 shrink-0" />
          <span className="ml-2 text-xs font-mono text-slate-500 truncate">
            FolioBrief Workspace · Active Versions Only
          </span>
        </div>
        <span className="text-[11px] font-mono text-emerald-700 whitespace-nowrap shrink-0">
          3 docs indexed
        </span>
      </div>

      {/* Split Workspace Preview */}
      <div className="grid grid-cols-1 sm:grid-cols-12 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        {/* Left: Uploaded Documents */}
        <div className="sm:col-span-5 p-4 space-y-2.5 bg-slate-50/60">
          <div className="text-[11px] font-semibold text-slate-500">Indexed Documents</div>

          <div className="rounded-lg border border-blue-200 bg-white p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 truncate">
                MSA_Vendor_2026.pdf
              </span>
              <span className="font-mono text-[11px] text-emerald-700 shrink-0">v2 · Ready</span>
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              24 pages · 4 tables
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-800 truncate">
                Enterprise_Pricing.docx
              </span>
              <span className="font-mono text-[11px] text-emerald-700 shrink-0">v1 · Ready</span>
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              9 pages · 2 tables
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-800 truncate">
                Security_Policy.txt
              </span>
              <span className="font-mono text-[11px] text-emerald-700 shrink-0">v1 · Ready</span>
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              12 pages · 18 chunks
            </div>
          </div>
        </div>

        {/* Right: AI Conversation + Verbatim Citation */}
        <div className="sm:col-span-7 p-4 space-y-3 bg-white">
          <div className="flex justify-end">
            <div className="rounded-lg bg-slate-900 text-white px-3 py-2 text-xs leading-snug max-w-[90%]">
              What is the notice period for annual contract termination and late fee rate?
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-800">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>Verified Answer (2 sources)</span>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              Either party may terminate renewal with{' '}
              <span className="font-semibold text-slate-900">60 days written notice</span> before
              the term ends{' '}
              <span className="font-mono text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1 py-0.5">
                [1]
              </span>
              . Overdue invoices incur a{' '}
              <span className="font-semibold text-slate-900">1.5% monthly fee</span> after 30
              days{' '}
              <span className="font-mono text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1 py-0.5">
                [2]
              </span>
              .
            </p>
            <div className="rounded-md border border-blue-200 bg-white p-2.5 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-blue-800 truncate">
                  [1] MSA_Vendor_2026.pdf
                </span>
                <span className="font-mono text-slate-500 tabular-nums shrink-0">
                  v2 · Page 14
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                &ldquo;Section 8.2 Renewal &amp; Termination: Written notice of non-renewal must be
                delivered at least sixty (60) calendar days prior to the expiration date...&rdquo;
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function InteractiveDashboardPreview({ onPrimaryAction }: { onPrimaryAction: () => void }) {
  const [activeTab, setActiveTab] = useState<'chat' | 'library' | 'citations'>('chat');

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      {/* Top Preview Bar */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {(
            [
              ['chat', 'AI Chat & Citations'],
              ['library', 'Document Library'],
              ['citations', 'Table Extraction'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === id
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onPrimaryAction}
          className="text-xs font-medium text-blue-700 hover:text-blue-900 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <span>Try live workspace</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Realistic App Shell Frame */}
      <div className="grid grid-cols-1 md:grid-cols-12 min-h-[340px]">
        {/* Mini Sidebar */}
        <div className="hidden md:flex md:col-span-3 bg-slate-900 text-slate-200 p-4 flex-col justify-between border-r border-slate-800">
          <div className="space-y-4">
            <Logo variant="compact" theme="dark" />
            <div className="space-y-1 text-xs">
              <div className="px-2.5 py-2 rounded-md text-slate-400">Home</div>
              <div className="px-2.5 py-2 rounded-md text-slate-300">Dashboard</div>
              <div
                className={`px-2.5 py-2 rounded-md ${
                  activeTab === 'library' || activeTab === 'citations'
                    ? 'bg-blue-700 text-white font-medium'
                    : 'text-slate-300'
                }`}
              >
                My Documents
              </div>
              <div
                className={`px-2.5 py-2 rounded-md ${
                  activeTab === 'chat' ? 'bg-blue-700 text-white font-medium' : 'text-slate-300'
                }`}
              >
                AI Conversations
              </div>
            </div>
          </div>
          <div className="pt-3 border-t border-slate-800 space-y-1 text-[11px] text-slate-400">
            <div className="px-2.5 py-1">Settings</div>
            <div className="px-2.5 py-1">User Profile</div>
            <div className="px-2.5 py-1 text-slate-300">Sign Out</div>
          </div>
        </div>

        {/* Active Preview Panel */}
        <div className="md:col-span-9 p-5 sm:p-6 bg-slate-50 flex flex-col justify-between gap-4">
          {activeTab === 'chat' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full">
              <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                <div className="text-xs font-semibold text-slate-900 pb-2 border-b border-slate-100">
                  Scoped to: Q4_Pricing_Schedule.pdf (v2)
                </div>
                <div className="rounded-lg bg-slate-900 text-white px-3 py-2 text-xs">
                  Compare the Enterprise seat pricing and SLA guarantees in the updated schedule.
                </div>
                <div className="space-y-2 text-xs text-slate-700 leading-relaxed">
                  <p>
                    Under the active <span className="font-semibold text-slate-900">v2</span>{' '}
                    schedule, the Enterprise tier is{' '}
                    <span className="font-semibold text-slate-900">$499/month</span> with unlimited
                    seats and a <span className="font-semibold text-slate-900">99.9% uptime</span>{' '}
                    target{' '}
                    <span className="font-mono text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1">
                      [1]
                    </span>
                    . Superseded v1 draft rates are automatically excluded.
                  </p>
                </div>
              </div>
              <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                  <span>Source Citation Panel</span>
                  <span className="font-mono text-[11px] text-blue-700">[1]</span>
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Q4_Pricing_Schedule.pdf · v2 · Page 4 · Table excerpt
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] font-mono text-slate-700 overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1 pr-2">Tier</th>
                        <th className="py-1 pr-2">Rate</th>
                        <th className="py-1">SLA</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      <tr>
                        <td className="py-1 pr-2">Pro</td>
                        <td className="py-1 pr-2">$99/mo</td>
                        <td className="py-1">99.5%</td>
                      </tr>
                      <tr className="bg-blue-50/60 font-semibold text-slate-900">
                        <td className="py-1 pr-2">Enterprise</td>
                        <td className="py-1 pr-2">$499/mo</td>
                        <td className="py-1">99.9%</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'library' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-slate-900">
                  Version-Controlled Document Library
                </div>
                <span className="text-xs font-mono text-slate-500">
                  Only active versions are searched
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                {[
                  {
                    title: 'Master Services Agreement',
                    meta: 'PDF · 24 pages · 4 tables · v2 Active',
                    status: 'Ready',
                  },
                  {
                    title: 'Employee Handbook 2026',
                    meta: 'DOCX · 38 pages · 6 tables · v3 Active',
                    status: 'Ready',
                  },
                  {
                    title: 'Compliance Audit Checklist',
                    meta: 'TXT · 7 pages · 14 chunks · v1 Active',
                    status: 'Ready',
                  },
                ].map((doc) => (
                  <div
                    key={doc.title}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{doc.title}</div>
                      <div className="text-slate-500 font-mono truncate">{doc.meta}</div>
                    </div>
                    <span className="font-mono text-emerald-700 font-medium shrink-0">
                      {doc.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'citations' && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-900">
                  Structured Table Preservation in Long PDFs
                </div>
                <span className="text-[11px] font-mono text-blue-700">Markdown GFM Chunks</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Multi-column PDF tables are detected by horizontal and vertical coordinate layout
                and preserved intact as structured Markdown tables with page boundaries so numeric
                queries never scramble rows.
              </p>
              <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs font-mono text-slate-700 overflow-x-auto">
                | Quarter | Revenue Target | Retention Floor | Page |
                <br />
                | Q1 2026 | $1.40M | 94.0% | p. 11 |
                <br />
                | Q2 2026 | $1.85M | 95.5% | p. 11 |
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function LandingPage({
  user,
  onNavigateLogin,
  onNavigateSignup,
  onNavigateDashboard,
  onRequestSignOut,
}: LandingPageProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const primaryAction = user ? onNavigateDashboard : onNavigateSignup;

  function scrollToSection(id: string) {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* SECTION 1 — NAVBAR */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Brand wordmark */}
          <Link
            href="/"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg"
          >
            <Logo variant="full" theme="light" />
          </Link>

          {/* Zone 2: Concise single-line navigation links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <a
              href="#features"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('features');
              }}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('how-it-works');
              }}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#security"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('security');
              }}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Security
            </a>
            {user ? (
              <button
                type="button"
                onClick={onRequestSignOut}
                className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={onNavigateLogin}
                className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </nav>

          {/* Zone 3: Primary CTA + Mobile Hamburger */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={primaryAction}
              className="hidden md:inline-flex h-10 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <span>{user ? 'Open Dashboard' : 'Get Started'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden h-10 w-10 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center shrink-0"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Navbar Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-2">
            <a
              href="#features"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('features');
              }}
              className="block min-h-[44px] px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('how-it-works');
              }}
              className="block min-h-[44px] px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              How It Works
            </a>
            <a
              href="#security"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('security');
              }}
              className="block min-h-[44px] px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Security
            </a>
            <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
              {user ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onNavigateDashboard();
                    }}
                    className="w-full h-11 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
                  >
                    <span>Open Dashboard</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onRequestSignOut();
                    }}
                    className="w-full h-11 px-4 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-sm font-medium"
                  >
                    Sign Out
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onNavigateLogin();
                    }}
                    className="w-full h-11 px-4 rounded-lg border border-slate-200 text-slate-800 hover:bg-slate-50 text-sm font-medium"
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onNavigateSignup();
                    }}
                    className="w-full h-11 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
                  >
                    <span>Get Started</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* SECTION 2 — HERO */}
        <section className="bg-white border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <div className="space-y-4">
                <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-slate-900 leading-[1.12] text-balance max-w-xl">
                  Your Documents Hold the Answers. Let&apos;s Find Them.
                </h1>
                <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                  Upload your PDFs, contracts, policies, and reports. Ask questions in plain
                  language and get AI-powered answers backed by actual document sources.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={primaryAction}
                  className="h-11 px-5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>{user ? 'Go to Dashboard' : 'Start for Free'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#features"
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection('features');
                  }}
                  className="h-11 px-5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>Explore Features</span>
                </a>
              </div>

              {user && (
                <p className="text-xs text-slate-500">
                  Signed in as <span className="font-medium text-slate-800">{user.name}</span>.
                  Your session remains active when browsing the homepage.
                </p>
              )}
            </div>

            <div className="lg:col-span-6">
              <HeroProductIllustration />
            </div>
          </div>
        </section>

        {/* SECTION 3 — TRUST HIGHLIGHTS */}
        <section className="border-b border-slate-200 bg-slate-50">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  icon: CheckCircle2,
                  title: 'Evidence-backed answers',
                  desc: 'Responses cite retrieved passages and explicitly state when evidence is missing.',
                },
                {
                  icon: Lock,
                  title: 'Private document workspace',
                  desc: 'Each account isolates files, embeddings, and conversation threads by user ID.',
                },
                {
                  icon: Search,
                  title: 'Intelligent document search',
                  desc: 'Hybrid vector similarity and exact keyword matching retrieve prose and tables.',
                },
                {
                  icon: BookOpen,
                  title: 'Page-level citations',
                  desc: 'Inline numbered references open the verbatim source passage and page number.',
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="space-y-1.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Icon className="w-4 h-4 text-blue-700 shrink-0" />
                      <span>{item.title}</span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{item.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 4 — HOW IT WORKS */}
        <section id="how-it-works" className="py-14 sm:py-16 bg-white border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                How FolioBrief Works
              </h2>
              <p className="text-sm sm:text-base text-slate-600">
                From raw PDFs and contracts to verified answers in three straightforward steps.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 relative">
              {[
                {
                  step: '01',
                  icon: Upload,
                  title: 'Upload Your Documents',
                  desc: 'Add PDFs, Word contracts, text files, or spreadsheets. FolioBrief extracts layout-aware pages and multi-column tables into searchable chunks.',
                },
                {
                  step: '02',
                  icon: MessageSquare,
                  title: 'Ask Questions',
                  desc: 'Query a single document or search across your entire library in plain language using scoped conversation threads.',
                },
                {
                  step: '03',
                  icon: FileSearch,
                  title: 'Get Answers With Sources',
                  desc: 'Review structured answers with clickable page citations, verbatim excerpts, and clear flags if sources conflict or omit a detail.',
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className="rounded-xl border border-slate-200 bg-slate-50/50 p-6 space-y-4 flex flex-col justify-between"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold text-blue-700">
                          {item.step}
                        </span>
                        <div className="w-9 h-9 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-800">
                          <Icon className="w-4 h-4" />
                        </div>
                      </div>
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {item.title}
                      </h3>
                      <p className="text-sm text-slate-600 leading-relaxed">{item.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 5 — FEATURES */}
        <section id="features" className="py-14 sm:py-16 bg-slate-50 border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Built for Real Documents and High-Stakes Decisions
              </h2>
              <p className="text-sm sm:text-base text-slate-600">
                Every capability below runs live in the FolioBrief workspace today.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  icon: Sparkles,
                  title: 'AI-Powered Document Chat',
                  desc: 'Conversational Q&A powered by Gemini models grounded strictly in retrieved document passages.',
                },
                {
                  icon: Search,
                  title: 'Semantic Document Search',
                  desc: 'Vector embeddings combined with keyword matching surface relevant clauses even when wording differs.',
                },
                {
                  icon: BookOpen,
                  title: 'Page-Level Citations',
                  desc: 'Inline [1] and [2] badges map every factual claim to its exact version, page number, and passage.',
                },
                {
                  icon: Layers,
                  title: 'Multi-Document Intelligence',
                  desc: 'Query across all active files at once or narrow a conversation thread to selected documents.',
                },
                {
                  icon: GitBranch,
                  title: 'Document Version Management',
                  desc: 'Upload newer revisions to replace outdated files automatically while keeping older versions inactive.',
                },
                {
                  icon: ShieldCheck,
                  title: 'Secure User Workspaces',
                  desc: 'Authenticated sessions isolate your library, chunks, and conversations from every other account.',
                },
                {
                  icon: FileSpreadsheet,
                  title: 'PDF and DOCX Processing',
                  desc: 'Coordinate-aware PDF parsing preserves multi-column financial and pricing tables alongside Word documents.',
                },
                {
                  icon: FileSearch,
                  title: 'Intelligent Evidence Retrieval',
                  desc: 'Automatic briefing summaries, conflict detection across sources, and abstention when answers are absent.',
                },
              ].map((feat) => {
                const Icon = feat.icon;
                return (
                  <div
                    key={feat.title}
                    className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5"
                  >
                    <Icon className="w-5 h-5 text-blue-700" />
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      {feat.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{feat.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 6 — PRODUCT PREVIEW */}
        <section className="py-14 sm:py-16 bg-white border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Inside the FolioBrief Workspace
              </h2>
              <p className="text-sm sm:text-base text-slate-600">
                Inspect how the sidebar, document library, AI conversation view, and source citation
                panel work together.
              </p>
            </div>

            <InteractiveDashboardPreview onPrimaryAction={primaryAction} />
          </div>
        </section>

        {/* SECTION 7 — SECURITY AND PRIVACY */}
        <section id="security" className="py-14 sm:py-16 bg-slate-900 text-slate-100">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Private by Architecture
              </h2>
              <p className="text-sm sm:text-base text-slate-300">
                Your uploaded files, extracted tables, and AI threads are scoped to your account
                at every layer.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {[
                {
                  title: 'Private user workspaces',
                  desc: 'Every document, version, chunk, and conversation record is partitioned by authenticated user ownership.',
                },
                {
                  title: 'Authenticated access',
                  desc: 'Salted scrypt password hashing and HTTP-only session cookies protect workspace routes and downloads.',
                },
                {
                  title: 'User-specific document retrieval',
                  desc: 'RAG similarity queries filter strictly to your user ID and active ready versions—never across accounts.',
                },
                {
                  title: 'Secure document storage',
                  desc: 'Deleting a document or version permanently removes the stored file, chunks, and embeddings from private storage and database.',
                },
              ].map((sec) => (
                <div
                  key={sec.title}
                  className="rounded-xl border border-slate-800 bg-slate-800/50 p-5 space-y-2"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
                    <span>{sec.title}</span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{sec.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 8 — SUPPORTED FORMATS */}
        <section className="py-12 sm:py-14 bg-white border-b border-slate-200">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="max-w-lg space-y-2">
              <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Supported Document Formats
              </h2>
              <p className="text-sm text-slate-600">
                Upload multi-page reports, structured tables, and plain-text policies without manual
                reformatting.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 flex-1 max-w-2xl">
              {[
                {
                  icon: FileText,
                  format: 'PDF',
                  detail: 'Multi-page reports & table-preserving layout extraction',
                },
                {
                  icon: FileSpreadsheet,
                  format: 'DOCX',
                  detail: 'Contracts, policies, and structured Word tables',
                },
                {
                  icon: FileCode2,
                  format: 'TXT',
                  detail: 'Plain text, Markdown, CSV, and structured notes',
                },
              ].map((fmt) => {
                const Icon = fmt.icon;
                return (
                  <div
                    key={fmt.format}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5"
                  >
                    <div className="flex items-center gap-2">
                      <Icon className="w-4 h-4 text-blue-700 shrink-0" />
                      <span className="font-display text-sm font-bold text-slate-900">
                        {fmt.format}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{fmt.detail}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 9 — FINAL CTA */}
        <section className="py-14 sm:py-16 bg-slate-50">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 text-center space-y-5">
            <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-slate-900 text-balance">
              Make Every Document Easier to Understand.
            </h2>
            <p className="text-sm sm:text-base text-slate-600 max-w-xl mx-auto">
              Create your private workspace, upload your documents, and verify every answer against
              its original page.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={primaryAction}
                className="h-11 px-6 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>{user ? 'Return to Dashboard' : 'Get Started with FolioBrief'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* SECTION 10 — FOOTER */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <Logo variant="compact" theme="light" />
            <p className="text-xs text-slate-500">
              &copy; {new Date().getFullYear()} FolioBrief. All rights reserved.
            </p>
          </div>

          <nav
            aria-label="Footer"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs sm:text-sm font-medium text-slate-600"
          >
            <a
              href="#features"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('features');
              }}
              className="hover:text-slate-900 whitespace-nowrap"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('how-it-works');
              }}
              className="hover:text-slate-900 whitespace-nowrap"
            >
              How It Works
            </a>
            <a
              href="#security"
              onClick={(e) => {
                e.preventDefault();
                scrollToSection('security');
              }}
              className="hover:text-slate-900 whitespace-nowrap"
            >
              Security
            </a>
            {user ? (
              <button
                type="button"
                onClick={onNavigateDashboard}
                className="text-blue-700 hover:text-blue-900 font-semibold whitespace-nowrap"
              >
                Dashboard
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onNavigateLogin}
                  className="hover:text-slate-900 whitespace-nowrap"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={onNavigateSignup}
                  className="text-blue-700 hover:text-blue-900 font-semibold whitespace-nowrap"
                >
                  Get Started
                </button>
              </>
            )}
          </nav>
        </div>
      </footer>
    </div>
  );
}
