'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
} from 'lucide-react';
import { Button, Card } from '@/components/brand';
import { PageHeader } from '@/components/layout/PageHeader';
import { ApiError, apiRequest, getApiBaseUrl } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatBytes, formatDateTime } from '@/lib/format';

type AdminTab = 'storage' | 'users' | 'audit';

interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  role: 'ADMIN' | 'USER';
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  activeFileCount: number;
}

interface StorageDetails {
  usedBytes: number;
  inFlightBytes: number;
  committedBytes: number;
  quotaBytes: number;
  freeBytes: number;
  usedPercent: number;
  activeFileCount: number;
  status: 'OK' | 'WARNING_80' | 'CRITICAL_95' | 'FULL';
  storageDriver: string;
  maxFileSizeBytes: number;
  expiredAwaitingPurgeCount: number;
  expiredAwaitingPurgeBytes: number;
}

interface AuditLogRow {
  id: string;
  eventType: string;
  fileId: string | null;
  fileName: string | null;
  fileSizeBytes: number | null;
  senderEmail: string | null;
  recipientEmails: string[];
  actorEmail: string | null;
  deletedByEmail: string | null;
  ipAddress: string | null;
  fileUploadedAt: string | null;
  fileExpiresAt: string | null;
  fileDeletedAt: string | null;
  accessedAt: string | null;
  downloadedAt: string | null;
  createdAt: string;
}

interface AuditResponse {
  items: AuditLogRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const AUDIT_EVENT_OPTIONS = [
  'ALL',
  'FILE_UPLOADED',
  'LINK_ACCESSED',
  'EMAIL_VERIFIED',
  'OTP_SENT',
  'OTP_VERIFIED',
  'OTP_FAILED',
  'OTP_LOCKED',
  'FILE_DOWNLOADED',
  'FILE_DELETED',
  'FILE_EXPIRED_PURGED',
  'FILE_INFECTED_REJECTED',
  'QUOTA_WARNING',
  'USER_CREATED',
  'USER_UPDATED',
  'USER_DISABLED',
  'USER_LOGIN',
  'USER_LOGOUT',
];

export default function AdminPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<AdminTab>('storage');

  // Storage state
  const [storage, setStorage] = useState<StorageDetails | null>(null);
  const [purging, setPurging] = useState(false);
  const [purgeMessage, setPurgeMessage] = useState<string | null>(null);

  // Users state
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'USER' | 'ADMIN'>('USER');
  const [userError, setUserError] = useState<string | null>(null);
  const [userNotice, setUserNotice] = useState<string | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);
  const [resetTarget, setResetTarget] = useState<AdminUserRow | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');

  // Audit logs state
  const [auditSearch, setAuditSearch] = useState('');
  const [auditEvent, setAuditEvent] = useState('ALL');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditData, setAuditData] = useState<AuditResponse | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const loadStorage = useCallback(async () => {
    const res = await apiRequest<StorageDetails>('/api/admin/storage');
    setStorage(res);
  }, []);

  const loadUsers = useCallback(async () => {
    const res = await apiRequest<{ users: AdminUserRow[] }>('/api/admin/users');
    setUsers(res.users);
  }, []);

  const loadAuditLogs = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const qs = new URLSearchParams({
        page: String(auditPage),
        pageSize: '25',
      });
      if (auditSearch.trim()) qs.set('search', auditSearch.trim());
      if (auditEvent !== 'ALL') qs.set('eventType', auditEvent);
      if (auditFrom) qs.set('from', auditFrom);
      if (auditTo) qs.set('to', auditTo);
      const res = await apiRequest<AuditResponse>(`/api/admin/audit-logs?${qs.toString()}`);
      setAuditData(res);
    } finally {
      setLoadingAudit(false);
    }
  }, [auditPage, auditSearch, auditEvent, auditFrom, auditTo]);

  useEffect(() => {
    if (user?.role !== 'ADMIN') return;
    if (tab === 'storage') void loadStorage();
    if (tab === 'users') void loadUsers();
    if (tab === 'audit') void loadAuditLogs();
  }, [user?.role, tab, loadStorage, loadUsers, loadAuditLogs]);

  if (user?.role !== 'ADMIN') {
    return (
      <Card className="p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-heosl-navy" />
        <h2 className="mt-3 font-serif text-xl font-bold text-heosl-charcoal">
          Administrator Access Required
        </h2>
        <p className="mt-1 text-sm text-heosl-slate">
          Only HEOSL Administrators can manage users, monitor storage capacity, or inspect the
          permanent audit ledger.
        </p>
      </Card>
    );
  }

  const handleRunPurge = async () => {
    setPurging(true);
    setPurgeMessage(null);
    try {
      const res = await apiRequest<{
        purgedCount: number;
        freedBytes: number;
        staleSessionsCleaned: number;
      }>('/api/admin/storage/purge-expired', { method: 'POST' });
      setPurgeMessage(
        `Purged ${res.purgedCount} expired file(s), freed ${formatBytes(
          res.freedBytes,
        )}, cleaned ${res.staleSessionsCleaned} stale upload session(s).`,
      );
      await loadStorage();
    } finally {
      setPurging(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserError(null);
    setUserNotice(null);
    setCreatingUser(true);
    try {
      const res = await apiRequest<{
        user: { email: string };
        welcomeEmailSent?: boolean;
        welcomeEmailError?: string;
      }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          email: newEmail,
          fullName: newName,
          password: newPassword,
          role: newRole,
        }),
      });
      setUserNotice(
        res.welcomeEmailSent
          ? `Account created for ${res.user.email}. A welcome email with a password-setup link has been sent.`
          : `Account created for ${res.user.email}${
              res.welcomeEmailError ? ` (welcome email warning: ${res.welcomeEmailError})` : '.'
            }`,
      );
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setNewRole('USER');
      setShowCreateUser(false);
      await loadUsers();
    } catch (err) {
      setUserError(err instanceof ApiError ? err.message : 'Failed to create user.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleToggleActive = async (target: AdminUserRow) => {
    setUserError(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(target.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !target.isActive }),
      });
      await loadUsers();
    } catch (err) {
      setUserError(err instanceof ApiError ? err.message : 'Failed to update user status.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setUserError(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(resetTarget.id)}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPasswordVal }),
      });
      setResetTarget(null);
      setResetPasswordVal('');
    } catch (err) {
      setUserError(err instanceof ApiError ? err.message : 'Failed to reset password.');
    }
  };

  const auditExportUrl = (() => {
    const qs = new URLSearchParams();
    if (auditSearch.trim()) qs.set('search', auditSearch.trim());
    if (auditEvent !== 'ALL') qs.set('eventType', auditEvent);
    if (auditFrom) qs.set('from', auditFrom);
    if (auditTo) qs.set('to', auditTo);
    return `${getApiBaseUrl()}/api/admin/audit-logs/export?${qs.toString()}`;
  })();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Administration"
        subtitle="Storage capacity monitoring, organization user management, and read-only permanent audit logs."
      />

      {/* Tab Bar */}
      <div className="inline-flex flex-wrap gap-1 rounded-[6px] border border-heosl-border bg-white p-1 shadow-sm">
        {(
          [
            ['storage', 'Storage Quota', HardDrive],
            ['users', 'User Management', Users],
            ['audit', 'Audit Logs (Immutable)', Lock],
          ] as Array<[AdminTab, string, React.ComponentType<{ className?: string }>]>
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-2 rounded-[4px] px-4 py-2 text-xs font-bold transition-colors ${
              tab === key
                ? 'bg-heosl-navy text-white'
                : 'text-heosl-charcoal hover:bg-heosl-bg hover:text-heosl-navy'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: STORAGE QUOTA */}
      {tab === 'storage' && (
        <Card className="p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-serif text-xl font-bold text-heosl-charcoal">
                Organization Storage Usage Meter
              </h2>
              <p className="text-xs text-heosl-slate">
                Driver: <strong className="uppercase">{storage?.storageDriver || 'LOCAL'}</strong> •
                Max Single File: {storage ? formatBytes(storage.maxFileSizeBytes) : '1.50 GB'}
              </p>
            </div>
            <Button variant="secondary" size="sm" loading={purging} onClick={handleRunPurge}>
              <RefreshCw className="h-3.5 w-3.5" />
              Purge Expired Files Now
            </Button>
          </div>

          {purgeMessage && (
            <div className="mt-4 rounded-[5px] border border-heosl-navy/25 bg-heosl-tint px-4 py-2.5 text-xs font-medium text-heosl-navy">
              {purgeMessage}
            </div>
          )}

          {storage && (
            <div className="mt-6 space-y-5">
              {storage.status !== 'OK' && (
                <div className="flex items-center gap-2.5 rounded-[5px] border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    {storage.status === 'FULL'
                      ? 'Storage budget is 100% full — new uploads are currently blocked.'
                      : storage.status === 'CRITICAL_95'
                        ? 'Critical threshold (95%+) reached — free space immediately.'
                        : 'Warning threshold (80%+) reached — plan storage cleanup or expansion.'}
                  </span>
                </div>
              )}

              <div>
                <div className="flex items-baseline justify-between tabular-nums">
                  <span className="text-3xl font-extrabold text-heosl-navy">
                    {storage.usedPercent.toFixed(2)}%
                  </span>
                  <span className="text-xs font-medium text-heosl-slate">
                    {formatBytes(storage.committedBytes)} of {formatBytes(storage.quotaBytes)}
                  </span>
                </div>

                {/* Seismic-styled meter with 80% & 95% threshold markers */}
                <div className="relative mt-2.5 h-5 w-full overflow-hidden rounded-[4px] bg-heosl-border">
                  <div
                    className={`h-full transition-all ${
                      storage.status === 'FULL'
                        ? 'bg-red-700'
                        : storage.status === 'CRITICAL_95'
                          ? 'bg-amber-600'
                          : 'bg-heosl-navy'
                    }`}
                    style={{ width: `${Math.min(100, storage.usedPercent)}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-[80%] w-[2px] bg-white"
                    title="80% Warning Threshold"
                  />
                  <div
                    className="absolute inset-y-0 left-[95%] w-[2px] bg-white"
                    title="95% Critical Threshold"
                  />
                </div>
                <div className="mt-1 flex justify-between text-[10px] font-semibold text-heosl-slate">
                  <span>0%</span>
                  <span>80% Warn • 95% Critical</span>
                  <span>100% Block</span>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[5px] border border-heosl-border bg-heosl-bg p-4">
                  <p className="text-[11px] font-bold uppercase text-heosl-slate">Used on Disk</p>
                  <p className="mt-1 text-xl font-extrabold tabular-nums text-heosl-navy">
                    {formatBytes(storage.usedBytes)}
                  </p>
                </div>
                <div className="rounded-[5px] border border-heosl-border bg-heosl-bg p-4">
                  <p className="text-[11px] font-bold uppercase text-heosl-slate">Total Budget</p>
                  <p className="mt-1 text-xl font-extrabold tabular-nums text-heosl-charcoal">
                    {formatBytes(storage.quotaBytes)}
                  </p>
                </div>
                <div className="rounded-[5px] border border-heosl-border bg-heosl-bg p-4">
                  <p className="text-[11px] font-bold uppercase text-heosl-slate">Free Remaining</p>
                  <p className="mt-1 text-xl font-extrabold tabular-nums text-heosl-navy">
                    {formatBytes(storage.freeBytes)}
                  </p>
                </div>
                <div className="rounded-[5px] border border-heosl-border bg-heosl-bg p-4">
                  <p className="text-[11px] font-bold uppercase text-heosl-slate">
                    Expired Awaiting Purge
                  </p>
                  <p className="mt-1 text-xl font-extrabold tabular-nums text-heosl-charcoal">
                    {storage.expiredAwaitingPurgeCount} ({formatBytes(storage.expiredAwaitingPurgeBytes)})
                  </p>
                </div>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* TAB 2: USER MANAGEMENT */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-xl font-bold text-heosl-charcoal">
              Organization Accounts ({users.length})
            </h2>
            <Button size="sm" onClick={() => setShowCreateUser((v) => !v)}>
              <UserPlus className="h-4 w-4" />
              {showCreateUser ? 'Close Form' : 'Create User'}
            </Button>
          </div>

          {userError && (
            <div className="rounded-[5px] border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
              {userError}
            </div>
          )}

          {userNotice && (
            <div className="rounded-[5px] border border-heosl-navy/25 bg-heosl-tint px-4 py-2.5 text-xs font-medium text-heosl-navy">
              {userNotice}
            </div>
          )}

          {showCreateUser && (
            <Card className="p-5">
              <h3 className="font-serif text-base font-bold text-heosl-charcoal">
                Add New Organization User
              </h3>
              <form
                onSubmit={handleCreateUser}
                className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold text-heosl-charcoal">
                    Full Name
                  </label>
                  <input
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Adaeze Okafor"
                    className="w-full rounded-[5px] border border-heosl-border px-3 py-2 text-sm focus:border-heosl-navy focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-heosl-charcoal">
                    Work Email
                  </label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="adaeze@heosl.com"
                    className="w-full rounded-[5px] border border-heosl-border px-3 py-2 text-sm focus:border-heosl-navy focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-heosl-charcoal">
                    Temporary Password (8+ chars)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Temporary password"
                    className="w-full rounded-[5px] border border-heosl-border px-3 py-2 text-sm focus:border-heosl-navy focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-heosl-charcoal">
                    Role
                  </label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'USER' | 'ADMIN')}
                    className="w-full rounded-[5px] border border-heosl-border bg-white px-3 py-2 text-sm focus:border-heosl-navy focus:outline-none"
                  >
                    <option value="USER">User (Upload &amp; Share)</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <Button type="submit" size="sm" loading={creatingUser}>
                    Provision Account
                  </Button>
                </div>
              </form>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-heosl-border bg-heosl-bg text-[11px] font-bold uppercase tracking-wider text-heosl-charcoal">
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Last Login</th>
                    <th className="px-4 py-3 text-right">Active Files</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-heosl-border/70">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-heosl-bg/60">
                      <td className="px-4 py-3 font-semibold text-slate-900">{u.fullName}</td>
                      <td className="px-4 py-3 text-heosl-charcoal">{u.email}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-[4px] px-2 py-0.5 text-[10px] font-bold uppercase ${
                            u.role === 'ADMIN'
                              ? 'bg-heosl-navy text-white'
                              : 'bg-heosl-tint text-heosl-navy'
                          }`}
                        >
                          {u.role}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-[4px] px-2 py-0.5 text-[10px] font-bold uppercase ${
                            u.isActive
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-neutral-200 text-neutral-700'
                          }`}
                        >
                          {u.isActive ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-heosl-slate">
                        {formatDateTime(u.lastLoginAt)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold text-heosl-navy">
                        {u.activeFileCount}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setResetTarget(u)}
                            className="inline-flex items-center gap-1 rounded-[4px] border border-heosl-border px-2 py-1 text-[11px] font-semibold text-heosl-navy hover:bg-heosl-tint"
                          >
                            <KeyRound className="h-3 w-3" />
                            Reset PW
                          </button>
                          {u.id !== user.id && (
                            <button
                              type="button"
                              onClick={() => handleToggleActive(u)}
                              className="rounded-[4px] border border-heosl-border px-2 py-1 text-[11px] font-semibold text-heosl-charcoal hover:bg-slate-100"
                            >
                              {u.isActive ? 'Disable' : 'Enable'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Reset Password Modal */}
          {resetTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-heosl-deep/50 p-4">
              <Card className="w-full max-w-md overflow-hidden shadow-elevated">
                <div className="bg-heosl-navy px-5 py-4 text-white">
                  <h4 className="font-serif text-lg font-bold">Reset User Password</h4>
                </div>
                <form onSubmit={handleResetPassword} className="p-5">
                  <p className="text-xs text-heosl-slate">
                    Set a new temporary password for <strong>{resetTarget.email}</strong>. All
                    existing sessions will be revoked.
                  </p>
                  <input
                    type="password"
                    required
                    minLength={12}
                    value={resetPasswordVal}
                    onChange={(e) => setResetPasswordVal(e.target.value)}
                    placeholder="New password (min 12 chars, upper/lower/number)"
                    className="mt-3 w-full rounded-[5px] border border-heosl-border px-3 py-2 text-sm focus:border-heosl-navy focus:outline-none"
                  />
                  <div className="mt-4 flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setResetTarget(null);
                        setResetPasswordVal('');
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm">
                      Update Password
                    </Button>
                  </div>
                </form>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PERMANENT IMMUTABLE AUDIT LOGS (READ-ONLY) */}
      {tab === 'audit' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-[5px] border border-heosl-navy/25 bg-heosl-tint/60 px-4 py-3 text-xs text-heosl-navy sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 font-semibold">
              <Lock className="h-4 w-4 shrink-0" />
              <span>
                Append-Only Permanent Ledger: Audit entries are protected by PostgreSQL triggers and
                cannot be edited or deleted by any user or administrator.
              </span>
            </div>
            <a
              href={auditExportUrl}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] bg-heosl-navy px-3 py-1.5 font-bold text-white hover:bg-heosl-deep"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
          </div>

          {/* Search & Filters */}
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-heosl-slate" />
                <input
                  type="search"
                  value={auditSearch}
                  onChange={(e) => {
                    setAuditSearch(e.target.value);
                    setAuditPage(1);
                  }}
                  placeholder="Search filename, sender, recipient, actor, or IP..."
                  className="w-full rounded-[5px] border border-heosl-border py-1.5 pl-8 pr-3 text-xs focus:border-heosl-navy focus:outline-none"
                />
              </div>
              <select
                value={auditEvent}
                onChange={(e) => {
                  setAuditEvent(e.target.value);
                  setAuditPage(1);
                }}
                className="rounded-[5px] border border-heosl-border bg-white px-2.5 py-1.5 text-xs font-medium focus:border-heosl-navy focus:outline-none"
              >
                {AUDIT_EVENT_OPTIONS.map((ev) => (
                  <option key={ev} value={ev}>
                    {ev === 'ALL' ? 'All Events' : ev}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={auditFrom}
                onChange={(e) => {
                  setAuditFrom(e.target.value);
                  setAuditPage(1);
                }}
                className="rounded-[5px] border border-heosl-border px-2.5 py-1.5 text-xs"
              />
              <input
                type="date"
                value={auditTo}
                onChange={(e) => {
                  setAuditTo(e.target.value);
                  setAuditPage(1);
                }}
                className="rounded-[5px] border border-heosl-border px-2.5 py-1.5 text-xs"
              />
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1320px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-heosl-border bg-heosl-bg text-[11px] font-bold uppercase tracking-wider text-heosl-charcoal">
                    <th className="w-[64px] whitespace-nowrap px-3.5 py-3">ID</th>
                    <th className="w-[145px] whitespace-nowrap px-3.5 py-3">Timestamp</th>
                    <th className="w-[145px] whitespace-nowrap px-3.5 py-3">Event</th>
                    <th className="min-w-[200px] px-3.5 py-3">File Name &amp; Lifecycle</th>
                    <th className="w-[90px] whitespace-nowrap px-3.5 py-3">Size</th>
                    <th className="min-w-[200px] px-3.5 py-3">Owner / Actor</th>
                    <th className="min-w-[200px] px-3.5 py-3">Recipients</th>
                    <th className="w-[145px] whitespace-nowrap px-3.5 py-3">Accessed At</th>
                    <th className="w-[145px] whitespace-nowrap px-3.5 py-3">Downloaded At</th>
                    <th className="w-[165px] min-w-[165px] whitespace-nowrap px-4 py-3">
                      IP Address
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-heosl-border/70">
                  {loadingAudit ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-heosl-slate">
                        Loading immutable audit logs...
                      </td>
                    </tr>
                  ) : !auditData || auditData.items.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-heosl-slate">
                        No audit events match your filter.
                      </td>
                    </tr>
                  ) : (
                    auditData.items.map((row) => (
                      <tr key={row.id} className="align-top hover:bg-heosl-bg/60">
                        <td className="whitespace-nowrap px-3.5 py-3 font-mono text-[11px] text-heosl-slate">
                          #{row.id}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 tabular-nums text-heosl-slate">
                          {formatDateTime(row.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <span className="inline-block rounded-[4px] bg-heosl-navy/10 px-2 py-0.5 text-[10px] font-bold text-heosl-navy">
                            {row.eventType}
                          </span>
                        </td>
                        <td className="min-w-[200px] max-w-[260px] break-words whitespace-normal px-3.5 py-3 leading-relaxed">
                          <div className="font-medium text-slate-900">{row.fileName || '—'}</div>
                          {row.fileExpiresAt && (
                            <div className="mt-0.5 text-[11px] text-heosl-slate">
                              Expires: {formatDateTime(row.fileExpiresAt)}
                            </div>
                          )}
                          {row.fileDeletedAt && (
                            <div className="mt-0.5 text-[11px] text-red-700">
                              Deleted: {formatDateTime(row.fileDeletedAt)}
                              {row.deletedByEmail ? ` (${row.deletedByEmail})` : ''}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 tabular-nums text-heosl-slate">
                          {row.fileSizeBytes !== null ? formatBytes(row.fileSizeBytes) : '—'}
                        </td>
                        <td className="min-w-[200px] max-w-[250px] [overflow-wrap:anywhere] whitespace-normal px-3.5 py-3 leading-relaxed text-heosl-charcoal">
                          {row.senderEmail && row.actorEmail && row.senderEmail !== row.actorEmail ? (
                            <div className="space-y-0.5">
                              <div>
                                <span className="font-semibold text-heosl-slate">Actor: </span>
                                {row.actorEmail}
                              </div>
                              <div>
                                <span className="font-semibold text-heosl-slate">Owner: </span>
                                {row.senderEmail}
                              </div>
                            </div>
                          ) : (
                            row.actorEmail || row.senderEmail || '—'
                          )}
                        </td>
                        <td className="min-w-[200px] max-w-[250px] [overflow-wrap:anywhere] whitespace-normal px-3.5 py-3 leading-relaxed text-heosl-slate">
                          {row.recipientEmails.length > 0 ? (
                            <div className="flex flex-col gap-0.5">
                              {row.recipientEmails.map((email) => (
                                <span key={email}>{email}</span>
                              ))}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 tabular-nums text-heosl-slate">
                          {formatDateTime(row.accessedAt)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 tabular-nums text-heosl-slate">
                          {formatDateTime(row.downloadedAt)}
                        </td>
                        <td className="w-[165px] min-w-[165px] whitespace-nowrap px-4 py-3 font-mono text-xs tabular-nums text-heosl-charcoal">
                          {row.ipAddress || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {auditData && auditData.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-heosl-border px-4 py-3 text-xs text-heosl-slate">
                <span className="tabular-nums">
                  Page <strong>{auditData.page}</strong> of <strong>{auditData.totalPages}</strong>{' '}
                  ({auditData.total.toLocaleString()} total entries)
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => p - 1)}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={auditPage >= auditData.totalPages}
                    onClick={() => setAuditPage((p) => p + 1)}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
