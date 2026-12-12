'use client';

import { useState, type FormEvent } from 'react';
import { CheckCircle2, Lock, ShieldCheck, User as UserIcon } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { DashboardData, User } from '../types';

interface SettingsViewProps {
  user: User;
  dashboard: DashboardData | null;
  onUserUpdated: (user: User) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  onNavigateToDocuments: () => void;
}

export function SettingsView({
  user,
  dashboard,
  onUserUpdated,
  onNotify,
  onNavigateToDocuments,
}: SettingsViewProps) {
  const [name, setName] = useState(user.name);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      onNotify('error', 'Name must be at least 2 characters.');
      return;
    }
    setSavingProfile(true);
    try {
      const res = await apiFetch<{ user: User }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim() }),
      });
      onUserUpdated(res.user);
      onNotify('success', 'Profile updated.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      onNotify('error', 'New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      onNotify('error', 'New password and confirmation do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      await apiFetch('/api/auth/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('success', 'Password updated successfully.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Account &amp; Workspace Settings
        </h1>
        <p className="text-sm text-slate-600">
          Manage your profile, password credentials, and private data storage guarantees.
        </p>
      </div>

      {/* Profile Settings */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <UserIcon className="w-4 h-4 text-blue-700" />
          <h2>Profile</h2>
        </div>

        <form onSubmit={handleSaveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="settings-name" className="block text-xs font-medium text-slate-700 mb-1.5">
              Full name
            </label>
            <input
              id="settings-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div>
            <label htmlFor="settings-email" className="block text-xs font-medium text-slate-700 mb-1.5">
              Account email
            </label>
            <input
              id="settings-email"
              type="email"
              disabled
              value={user.email}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-500"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap"
            >
              {savingProfile ? 'Saving...' : 'Save profile'}
            </button>
          </div>
        </form>
      </section>

      {/* Password Security */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Lock className="w-4 h-4 text-blue-700" />
          <h2>Change Password</h2>
        </div>

        <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="current-pw" className="block text-xs font-medium text-slate-700 mb-1.5">
              Current password
            </label>
            <input
              id="current-pw"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div>
            <label htmlFor="new-pw" className="block text-xs font-medium text-slate-700 mb-1.5">
              New password (min 8 chars)
            </label>
            <input
              id="new-pw"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div>
            <label htmlFor="confirm-pw" className="block text-xs font-medium text-slate-700 mb-1.5">
              Confirm new password
            </label>
            <input
              id="confirm-pw"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <div className="sm:col-span-3 flex justify-end">
            <button
              type="submit"
              disabled={savingPassword}
              className="h-9 px-4 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-medium whitespace-nowrap"
            >
              {savingPassword ? 'Updating...' : 'Update password'}
            </button>
          </div>
        </form>
      </section>

      {/* Privacy & Storage Verification */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            <h2>Data Isolation &amp; Storage</h2>
          </div>
          <button
            type="button"
            onClick={onNavigateToDocuments}
            className="text-xs font-medium text-blue-700 hover:underline"
          >
            Manage documents
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
            <div className="text-slate-500">Owned documents</div>
            <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">
              {dashboard?.stats.totalDocuments ?? 0} docs ({dashboard?.stats.totalVersions ?? 0} versions)
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
            <div className="text-slate-500">Active indexed chunks</div>
            <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">
              {dashboard?.stats.totalChunks ?? 0} chunks
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
            <div className="text-slate-500">Deletion policy</div>
            <div className="font-medium text-emerald-800 inline-flex items-center gap-1 pt-0.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Hard delete on storage &amp; DB</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
