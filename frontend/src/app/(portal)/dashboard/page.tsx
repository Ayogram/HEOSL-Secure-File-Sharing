'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  HardDrive,
  UploadCloud,
} from 'lucide-react';
import { Button, Card } from '@/components/brand';
import { PageHeader } from '@/components/layout/PageHeader';
import { DashboardCharts } from '@/components/dashboard/DashboardCharts';
import {
  FileTable,
  type FileRowItem,
  type TableQueryState,
} from '@/components/dashboard/FileTable';
import { apiRequest, getApiBaseUrl } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatBytes } from '@/lib/format';

interface DashboardResponse {
  month: string;
  summary: {
    totalFilesSent: number;
    totalFilesReceived: number;
    totalDataSentBytes: number;
    totalDataReceivedBytes: number;
    activeFiles: number;
    expiredFiles: number;
    deletedFiles: number;
    totalDownloads: number;
  };
  charts: {
    dailyActivity: Array<{ day: string; date: string; sent: number; received: number }>;
    statusBreakdown: Array<{ status: string; label: string; count: number }>;
  };
  sentFiles: {
    items: FileRowItem[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
  receivedFiles: {
    items: FileRowItem[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
  admin?: {
    orgSummary: {
      totalFiles: number;
      totalDataBytes: number;
      activeFiles: number;
      expiredFiles: number;
      deletedFiles: number;
      totalDownloads: number;
    };
    topSenders: Array<{
      senderEmail: string;
      fileCount: number;
      totalBytes: number;
      totalDownloads: number;
    }>;
    storage: {
      usedBytes: number;
      quotaBytes: number;
      freeBytes: number;
      usedPercent: number;
      activeFileCount: number;
      status: 'OK' | 'WARNING_80' | 'CRITICAL_95' | 'FULL';
    };
  };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function getCurrentYearMonth(): { year: number; month: number } {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function toMonthParam(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const initial = getCurrentYearMonth();
  const [selectedYear, setSelectedYear] = useState(initial.year);
  const [selectedMonth, setSelectedMonth] = useState(initial.month);

  const [sentQuery, setSentQuery] = useState<TableQueryState>({
    search: '',
    status: 'ALL',
    sortBy: 'date',
    sortDir: 'desc',
    page: 1,
  });

  const [receivedQuery, setReceivedQuery] = useState<TableQueryState>({
    search: '',
    status: 'ALL',
    sortBy: 'date',
    sortDir: 'desc',
    page: 1,
  });

  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const monthParam = toMonthParam(selectedYear, selectedMonth);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        month: monthParam,
        sentSearch: sentQuery.search,
        sentStatus: sentQuery.status,
        sentSortBy: sentQuery.sortBy,
        sentSortDir: sentQuery.sortDir,
        sentPage: String(sentQuery.page),
        sentPageSize: '10',
        receivedSearch: receivedQuery.search,
        receivedStatus: receivedQuery.status,
        receivedSortBy: receivedQuery.sortBy,
        receivedSortDir: receivedQuery.sortDir,
        receivedPage: String(receivedQuery.page),
        receivedPageSize: '10',
      });
      const res = await apiRequest<DashboardResponse>(`/api/dashboard?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [monthParam, sentQuery, receivedQuery]);

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  const shiftMonth = (delta: number) => {
    const d = new Date(selectedYear, selectedMonth - 1 + delta, 1);
    setSelectedYear(d.getFullYear());
    setSelectedMonth(d.getMonth() + 1);
    setSentQuery((prev) => ({ ...prev, page: 1 }));
    setReceivedQuery((prev) => ({ ...prev, page: 1 }));
  };

  const handleDeleteFile = async (fileId: string) => {
    await apiRequest(`/api/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
    await fetchDashboard();
  };

  const years = Array.from({ length: 6 }, (_, i) => initial.year - 3 + i);

  const summaryCards = data
    ? [
        { label: 'Total Files Sent', value: String(data.summary.totalFilesSent) },
        { label: 'Total Files Received', value: String(data.summary.totalFilesReceived) },
        { label: 'Total Data Sent', value: formatBytes(data.summary.totalDataSentBytes) },
        { label: 'Total Data Received', value: formatBytes(data.summary.totalDataReceivedBytes) },
        { label: 'Active Files', value: String(data.summary.activeFiles) },
        { label: 'Expired Files', value: String(data.summary.expiredFiles) },
        { label: 'Deleted Files', value: String(data.summary.deletedFiles) },
        { label: 'Total Downloads', value: String(data.summary.totalDownloads) },
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monthly Dashboard"
        subtitle={`Activity overview for ${user?.fullName}. Change the month below to inspect historical performance.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {user?.role === 'ADMIN' && (
              <a
                href={`${getApiBaseUrl()}/api/dashboard/export?month=${monthParam}`}
                className="inline-flex items-center gap-2 rounded-[5px] border border-heosl-navy bg-white px-3.5 py-2 text-xs font-semibold text-heosl-navy transition-colors hover:bg-heosl-tint"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Export CSV
              </a>
            )}
            <Link href="/upload">
              <Button>
                <UploadCloud className="h-4 w-4" />
                Send Files
              </Button>
            </Link>
          </div>
        }
      />

      {/* Solid Navy Block Header for Month Selector */}
      <div className="flex flex-col gap-3 rounded-[6px] bg-heosl-navy px-5 py-4 text-white shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <Calendar className="h-5 w-5 text-white/85" />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/70">
              Reporting Period
            </p>
            <p className="font-serif text-lg font-bold">
              {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-white/25 bg-white/10 text-white hover:bg-white/20"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <select
            aria-label="Select month"
            value={selectedMonth}
            onChange={(e) => {
              setSelectedMonth(Number(e.target.value));
              setSentQuery((p) => ({ ...p, page: 1 }));
              setReceivedQuery((p) => ({ ...p, page: 1 }));
            }}
            className="h-9 rounded-[4px] border border-white/25 bg-heosl-deep px-3 text-xs font-semibold text-white focus:outline-none"
          >
            {MONTH_NAMES.map((name, i) => (
              <option key={name} value={i + 1}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label="Select year"
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(Number(e.target.value));
              setSentQuery((p) => ({ ...p, page: 1 }));
              setReceivedQuery((p) => ({ ...p, page: 1 }));
            }}
            className="h-9 rounded-[4px] border border-white/25 bg-heosl-deep px-3 text-xs font-semibold text-white focus:outline-none"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => shiftMonth(1)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-white/25 bg-white/10 text-white hover:bg-white/20"
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-[5px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* 8 Summary Metric Cards */}
      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {(loading && !data
          ? Array.from({ length: 8 }).map((_, idx) => ({ label: 'Loading...', value: '—', idx }))
          : summaryCards.map((c, idx) => ({ ...c, idx }))
        ).map((card) => (
          <Card key={card.idx} className="border-t-2 border-t-heosl-navy p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-heosl-slate">
              {card.label}
            </p>
            <p className="mt-2 font-sans text-2xl font-extrabold tabular-nums text-heosl-navy">
              {card.value}
            </p>
          </Card>
        ))}
      </section>

      {/* Admin Organization-Wide Summary, Storage Meter & Top Senders */}
      {data?.admin && (
        <section className="grid gap-6 lg:grid-cols-12">
          {/* Storage Usage Meter */}
          <Card className="p-5 lg:col-span-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-heosl-navy" />
                <h3 className="font-serif text-lg font-bold text-heosl-charcoal">
                  Server Storage Usage
                </h3>
              </div>
              {data.admin.storage.status !== 'OK' && (
                <span className="inline-flex items-center gap-1 rounded-[4px] bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                  <AlertTriangle className="h-3 w-3" />
                  {data.admin.storage.status === 'FULL'
                    ? 'QUOTA FULL'
                    : data.admin.storage.status === 'CRITICAL_95'
                      ? '95%+ CRITICAL'
                      : '80%+ WARNING'}
                </span>
              )}
            </div>

            <div className="mt-4">
              <div className="flex items-baseline justify-between tabular-nums">
                <span className="text-2xl font-extrabold text-heosl-navy">
                  {data.admin.storage.usedPercent.toFixed(1)}%
                </span>
                <span className="text-xs text-heosl-slate">
                  {data.admin.storage.activeFileCount} active files on disk
                </span>
              </div>
              <div className="relative mt-2 h-3.5 w-full overflow-hidden rounded-[3px] bg-heosl-border">
                <div
                  className={`h-full ${
                    data.admin.storage.status === 'FULL'
                      ? 'bg-red-700'
                      : data.admin.storage.status === 'CRITICAL_95'
                        ? 'bg-amber-600'
                        : 'bg-heosl-navy'
                  }`}
                  style={{ width: `${Math.min(100, data.admin.storage.usedPercent)}%` }}
                />
                <div className="absolute inset-y-0 left-[80%] w-[1.5px] bg-white/80" />
                <div className="absolute inset-y-0 left-[95%] w-[1.5px] bg-white/80" />
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 rounded-[5px] bg-heosl-bg p-3 text-center text-xs tabular-nums">
                <div>
                  <p className="text-[10px] font-bold uppercase text-heosl-slate">Used</p>
                  <p className="mt-0.5 font-bold text-heosl-navy">
                    {formatBytes(data.admin.storage.usedBytes)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-heosl-slate">Total Budget</p>
                  <p className="mt-0.5 font-bold text-heosl-charcoal">
                    {formatBytes(data.admin.storage.quotaBytes)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-heosl-slate">Free</p>
                  <p className="mt-0.5 font-bold text-heosl-navy">
                    {formatBytes(data.admin.storage.freeBytes)}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 border-t border-heosl-border pt-3 text-xs text-heosl-slate">
              <strong className="text-heosl-charcoal">Organization Monthly Totals:</strong>{' '}
              {data.admin.orgSummary.totalFiles} files •{' '}
              {formatBytes(data.admin.orgSummary.totalDataBytes)} •{' '}
              {data.admin.orgSummary.totalDownloads} downloads
            </div>
          </Card>

          {/* Top Senders */}
          <Card className="p-5 lg:col-span-7">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="font-serif text-lg font-bold text-heosl-charcoal">
                  Top Senders ({MONTH_NAMES[selectedMonth - 1]} {selectedYear})
                </h3>
                <p className="text-xs text-heosl-slate">
                  Organization-wide transfer leaders ranked by total data volume.
                </p>
              </div>
              <a
                href={`${getApiBaseUrl()}/api/dashboard/export?month=${monthParam}`}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-heosl-navy hover:underline"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </a>
            </div>

            {data.admin.topSenders.length === 0 ? (
              <p className="py-8 text-center text-xs text-heosl-slate">
                No organization transfers recorded in this month.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-heosl-border text-[11px] font-bold uppercase tracking-wider text-heosl-slate">
                      <th className="py-2 pr-3">Sender</th>
                      <th className="py-2 px-3 text-right">Files</th>
                      <th className="py-2 px-3 text-right">Data Sent</th>
                      <th className="py-2 pl-3 text-right">Downloads</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-heosl-border/70 tabular-nums">
                    {data.admin.topSenders.map((s) => (
                      <tr key={s.senderEmail}>
                        <td className="py-2.5 pr-3 font-semibold text-slate-900">
                          {s.senderEmail}
                        </td>
                        <td className="py-2.5 px-3 text-right text-heosl-charcoal">
                          {s.fileCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-heosl-navy">
                          {formatBytes(s.totalBytes)}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-heosl-slate">
                          {s.totalDownloads}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </section>
      )}

      {/* Charts */}
      {data && (
        <DashboardCharts
          dailyActivity={data.charts.dailyActivity}
          statusBreakdown={data.charts.statusBreakdown}
        />
      )}

      {/* Files I Sent & Files I Received Tables */}
      <FileTable
        title="Files I Sent"
        mode="sent"
        items={data?.sentFiles.items ?? []}
        total={data?.sentFiles.total ?? 0}
        page={data?.sentFiles.page ?? 1}
        totalPages={data?.sentFiles.totalPages ?? 1}
        loading={loading}
        query={sentQuery}
        onQueryChange={(patch) => setSentQuery((prev) => ({ ...prev, ...patch }))}
        onDeleteFile={handleDeleteFile}
      />

      <FileTable
        title="Files I Received"
        mode="received"
        items={data?.receivedFiles.items ?? []}
        total={data?.receivedFiles.total ?? 0}
        page={data?.receivedFiles.page ?? 1}
        totalPages={data?.receivedFiles.totalPages ?? 1}
        loading={loading}
        query={receivedQuery}
        onQueryChange={(patch) => setReceivedQuery((prev) => ({ ...prev, ...patch }))}
      />
    </div>
  );
}
