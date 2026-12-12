'use client';

import {
  CheckCircle2,
  FileText,
  LogOut,
  Mail,
  MessageSquare,
  Settings,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import type { DashboardData, User } from '../types';

interface ProfileViewProps {
  user: User;
  dashboard: DashboardData | null;
  onNavigateSettings: () => void;
  onNavigateDocuments: () => void;
  onRequestSignOut: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'FB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ProfileView({
  user,
  dashboard,
  onNavigateSettings,
  onNavigateDocuments,
  onRequestSignOut,
}: ProfileViewProps) {
  const stats = dashboard?.stats;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          User Profile
        </h1>
        <p className="text-sm text-slate-600">
          Authenticated workspace identity, storage footprint, and session controls.
        </p>
      </div>

      {/* Identity Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-xl bg-slate-900 text-white font-display text-lg font-bold flex items-center justify-center shrink-0">
            {getInitials(user.name)}
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-900 truncate">
              {user.name}
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-600">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{user.email}</span>
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-slate-300">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Authenticated session</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onNavigateSettings}
            className="h-10 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Edit in Settings</span>
          </button>
          <button
            type="button"
            onClick={onRequestSignOut}
            className="h-10 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </section>

      {/* Account Details & Workspace Footprint */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <UserIcon className="w-4 h-4 text-blue-700" />
            <h3>Account Information</h3>
          </div>
          <dl className="space-y-3 text-xs sm:text-sm">
            <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100">
              <dt className="text-slate-500">Display name</dt>
              <dd className="font-medium text-slate-900 truncate">{user.name}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100">
              <dt className="text-slate-500">Email address</dt>
              <dd className="font-medium text-slate-900 truncate">{user.email}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="text-slate-500">Workspace isolation</dt>
              <dd className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Private per-user scope</span>
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FileText className="w-4 h-4 text-blue-700" />
              <h3>Workspace Summary</h3>
            </div>
            <button
              type="button"
              onClick={onNavigateDocuments}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              Open library
            </button>
          </div>
          <dl className="space-y-3 text-xs sm:text-sm tabular-nums">
            <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100">
              <dt className="text-slate-500">Total documents</dt>
              <dd className="font-mono font-semibold text-slate-900">
                {stats?.totalDocuments ?? 0} docs ({stats?.totalVersions ?? 0} versions)
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100">
              <dt className="text-slate-500">Ready indexed chunks</dt>
              <dd className="font-mono font-semibold text-slate-900">
                {stats?.totalChunks ?? 0} chunks · {stats?.totalTables ?? 0} tables
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="text-slate-500 inline-flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                <span>Conversations</span>
              </dt>
              <dd className="font-mono font-semibold text-slate-900">
                {stats?.totalConversations ?? 0} threads ({stats?.totalMessages ?? 0} messages)
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
