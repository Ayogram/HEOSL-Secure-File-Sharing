'use client';

import React, { useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Search,
  Trash2,
} from 'lucide-react';
import {
  Button,
  Card,
  FileNameCell,
  StatusBadge,
  StrataBackground,
  type FileStatus,
} from '@/components/brand';
import { formatBytes, formatDateTime } from '@/lib/format';

export interface FileRowItem {
  fileId: string;
  fileName: string;
  sizeBytes: number;
  senderEmail: string;
  recipients: string[];
  uploadedAt: string;
  expiresAt: string | null;
  deletedAt: string | null;
  status: 'ACTIVE' | 'EXPIRED' | 'DELETED';
  downloadCount: number;
  canDelete: boolean;
}

export interface TableQueryState {
  search: string;
  status: 'ALL' | 'ACTIVE' | 'EXPIRED' | 'DELETED';
  sortBy: 'date' | 'name' | 'size' | 'expiry' | 'downloads' | 'status';
  sortDir: 'asc' | 'desc';
  page: number;
}

interface FileTableProps {
  title: string;
  mode: 'sent' | 'received';
  items: FileRowItem[];
  total: number;
  page: number;
  totalPages: number;
  loading?: boolean;
  query: TableQueryState;
  onQueryChange: (patch: Partial<TableQueryState>) => void;
  onDeleteFile?: (fileId: string, fileName: string) => Promise<void>;
}

export function FileTable({
  title,
  mode,
  items,
  total,
  page,
  totalPages,
  loading = false,
  query,
  onQueryChange,
  onDeleteFile,
}: FileTableProps) {
  const [confirmTarget, setConfirmTarget] = useState<FileRowItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const toggleSort = (col: TableQueryState['sortBy']) => {
    if (query.sortBy === col) {
      onQueryChange({ sortDir: query.sortDir === 'asc' ? 'desc' : 'asc', page: 1 });
    } else {
      onQueryChange({ sortBy: col, sortDir: 'desc', page: 1 });
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmTarget || !onDeleteFile) return;
    setDeleting(true);
    try {
      await onDeleteFile(confirmTarget.fileId, confirmTarget.fileName);
      setConfirmTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 border-b border-heosl-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-serif text-lg font-bold text-heosl-charcoal">{title}</h3>
          <p className="text-xs text-heosl-slate tabular-nums">
            {total} record{total === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-heosl-slate" />
            <input
              type="search"
              value={query.search}
              onChange={(e) => onQueryChange({ search: e.target.value, page: 1 })}
              placeholder="Search file or email..."
              className="w-48 rounded-[5px] border border-heosl-border bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-heosl-navy focus:outline-none sm:w-56"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={query.status}
            onChange={(e) =>
              onQueryChange({
                status: e.target.value as TableQueryState['status'],
                page: 1,
              })
            }
            className="rounded-[5px] border border-heosl-border bg-white px-2.5 py-1.5 text-xs font-medium text-heosl-charcoal focus:border-heosl-navy focus:outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="EXPIRED">Expired</option>
            <option value="DELETED">Deleted</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-heosl-border bg-heosl-bg text-[11px] font-bold uppercase tracking-wider text-heosl-charcoal">
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort('name')}
                  className="inline-flex items-center gap-1 hover:text-heosl-navy"
                >
                  File Name
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort('size')}
                  className="inline-flex items-center gap-1 hover:text-heosl-navy"
                >
                  Size
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3">{mode === 'sent' ? 'Recipients' : 'Sender'}</th>
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort('date')}
                  className="inline-flex items-center gap-1 hover:text-heosl-navy"
                >
                  Date
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort('expiry')}
                  className="inline-flex items-center gap-1 hover:text-heosl-navy"
                >
                  Expiry
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort('status')}
                  className="inline-flex items-center gap-1 hover:text-heosl-navy"
                >
                  Status
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('downloads')}
                  className="inline-flex items-center gap-1 hover:text-heosl-navy"
                >
                  Downloads
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              {mode === 'sent' && <th className="px-4 py-3 text-right">Actions</th>}
            </tr>
          </thead>

          <tbody className="divide-y divide-heosl-border/70">
            {loading ? (
              <tr>
                <td colSpan={mode === 'sent' ? 8 : 7} className="px-4 py-10 text-center text-heosl-slate">
                  Loading records...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={mode === 'sent' ? 8 : 7} className="relative overflow-hidden px-4 py-10 text-center">
                  <div className="absolute inset-x-0 bottom-0 h-20">
                    <StrataBackground variant="empty" animated={false} className="h-full w-full" />
                  </div>
                  <p className="relative z-10 text-sm font-medium text-heosl-charcoal">
                    No files match the selected filters.
                  </p>
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.fileId} className="align-top hover:bg-heosl-bg/60">
                  <td className="min-w-[180px] max-w-[260px] break-words whitespace-normal px-4 py-3 leading-relaxed">
                    <FileNameCell name={item.fileName} status={item.status as FileStatus} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-heosl-slate">
                    {formatBytes(item.sizeBytes)}
                  </td>
                  <td className="min-w-[180px] max-w-[240px] break-all whitespace-normal px-4 py-3 leading-relaxed text-slate-700">
                    {mode === 'sent' ? (
                      <div className="flex flex-col gap-0.5">
                        {item.recipients.map((r) => (
                          <span key={r}>{r}</span>
                        ))}
                      </div>
                    ) : (
                      <span>{item.senderEmail}</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-heosl-slate">
                    {formatDateTime(item.uploadedAt)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-heosl-slate">
                    {formatDateTime(item.expiresAt)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <StatusBadge status={item.status as FileStatus} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-heosl-navy">
                    {item.downloadCount}
                  </td>
                  {mode === 'sent' && (
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {item.canDelete && onDeleteFile ? (
                        <button
                          type="button"
                          onClick={() => setConfirmTarget(item)}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-100"
                          title="Permanently delete file"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-heosl-border px-5 py-3 text-xs text-heosl-slate">
          <span className="tabular-nums">
            Page <strong>{page}</strong> of <strong>{totalPages}</strong>
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => onQueryChange({ page: page - 1 })}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => onQueryChange({ page: page + 1 })}
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Sender-Only Delete Confirmation Modal */}
      {confirmTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-heosl-deep/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <Card className="w-full max-w-md overflow-hidden shadow-elevated">
            <div className="bg-heosl-navy px-5 py-4 text-white">
              <h4 className="font-serif text-lg font-bold">Permanently Delete File?</h4>
            </div>
            <div className="p-5 text-sm text-heosl-charcoal">
              <p>
                You are about to permanently remove{' '}
                <strong className="break-all text-slate-900">{confirmTarget.fileName}</strong> from
                disk storage and invalidate all recipient links immediately.
              </p>
              <p className="mt-2.5 text-xs text-heosl-slate">
                Recipients visiting the link will see &ldquo;Deleted by owner&rdquo;. The file
                name and transfer record will remain permanently in the audit ledger.
              </p>
              <div className="mt-5 flex justify-end gap-2.5">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={deleting}
                  onClick={() => setConfirmTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  loading={deleting}
                  onClick={handleConfirmDelete}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Permanently
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </Card>
  );
}
