'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarRange } from 'lucide-react';
import { Button, Card } from '@/components/brand';
import { PageHeader } from '@/components/layout/PageHeader';
import {
  FileTable,
  type FileRowItem,
  type TableQueryState,
} from '@/components/dashboard/FileTable';
import { apiRequest } from '@/lib/api';

interface HistoryResponse {
  tab: 'sent' | 'received';
  items: FileRowItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export default function HistoryPage() {
  const [tab, setTab] = useState<'sent' | 'received'>('sent');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [query, setQuery] = useState<TableQueryState>({
    search: '',
    status: 'ALL',
    sortBy: 'date',
    sortDir: 'desc',
    page: 1,
  });

  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        tab,
        search: query.search,
        status: query.status,
        sortBy: query.sortBy,
        sortDir: query.sortDir,
        page: String(query.page),
        pageSize: '15',
      });
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);

      const res = await apiRequest<HistoryResponse>(`/api/history?${qs.toString()}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [tab, fromDate, toDate, query]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleDeleteFile = async (fileId: string) => {
    await apiRequest(`/api/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
    await loadHistory();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Transfer History"
        subtitle="Full cross-month history of every file you have sent or received, including expired and deleted records."
      />

      {/* Tabs + Date Range Controls */}
      <Card className="p-4">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="inline-flex rounded-[5px] border border-heosl-border bg-heosl-bg p-1">
            <button
              type="button"
              onClick={() => {
                setTab('sent');
                setQuery((p) => ({ ...p, page: 1 }));
              }}
              className={`rounded-[4px] px-4 py-2 text-xs font-bold transition-colors ${
                tab === 'sent'
                  ? 'bg-heosl-navy text-white'
                  : 'text-heosl-charcoal hover:text-heosl-navy'
              }`}
            >
              Sent Files
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('received');
                setQuery((p) => ({ ...p, page: 1 }));
              }}
              className={`rounded-[4px] px-4 py-2 text-xs font-bold transition-colors ${
                tab === 'received'
                  ? 'bg-heosl-navy text-white'
                  : 'text-heosl-charcoal hover:text-heosl-navy'
              }`}
            >
              Received Files
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <CalendarRange className="h-4 w-4 text-heosl-navy" />
            <label className="font-semibold text-heosl-charcoal">From:</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setQuery((p) => ({ ...p, page: 1 }));
              }}
              className="rounded-[5px] border border-heosl-border px-2.5 py-1.5 text-xs focus:border-heosl-navy focus:outline-none"
            />
            <label className="font-semibold text-heosl-charcoal">To:</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setQuery((p) => ({ ...p, page: 1 }));
              }}
              className="rounded-[5px] border border-heosl-border px-2.5 py-1.5 text-xs focus:border-heosl-navy focus:outline-none"
            />
            {(fromDate || toDate) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                  setQuery((p) => ({ ...p, page: 1 }));
                }}
              >
                Clear Dates
              </Button>
            )}
          </div>
        </div>
      </Card>

      <FileTable
        title={tab === 'sent' ? 'All Sent Files' : 'All Received Files'}
        mode={tab}
        items={data?.items ?? []}
        total={data?.total ?? 0}
        page={data?.page ?? 1}
        totalPages={data?.totalPages ?? 1}
        loading={loading}
        query={query}
        onQueryChange={(patch) => setQuery((prev) => ({ ...prev, ...patch }))}
        onDeleteFile={tab === 'sent' ? handleDeleteFile : undefined}
      />
    </div>
  );
}
