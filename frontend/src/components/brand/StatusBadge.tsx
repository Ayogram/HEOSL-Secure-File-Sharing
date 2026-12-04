import React from 'react';

export type FileStatus = 'ACTIVE' | 'EXPIRED' | 'DELETED' | 'SCANNING';

interface StatusBadgeProps {
  status: FileStatus;
  className?: string;
}

const styles: Record<FileStatus, string> = {
  ACTIVE: 'bg-heosl-navy text-white border border-heosl-navy',
  EXPIRED: 'bg-slate-200 text-slate-700 border border-slate-300',
  DELETED: 'bg-neutral-700 text-neutral-100 border border-neutral-800',
  SCANNING: 'bg-heosl-tint text-heosl-navy border border-heosl-soft/40',
};

const labels: Record<FileStatus, string> = {
  ACTIVE: 'Active',
  EXPIRED: 'Expired',
  DELETED: 'Deleted',
  SCANNING: 'Scanning',
};

export function StatusBadge({ status, className = '' }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-[4px] px-2.5 py-0.5 text-xs font-semibold tracking-wide ${styles[status]} ${className}`}
    >
      {labels[status]}
    </span>
  );
}

export function FileNameCell({
  name,
  status,
  className = '',
}: {
  name: string;
  status: FileStatus;
  className?: string;
}) {
  if (status === 'DELETED') {
    return (
      <span
        className={`text-neutral-500 line-through decoration-neutral-500 ${className}`}
        title={`${name} (Deleted by owner)`}
      >
        {name}
      </span>
    );
  }
  return (
    <span className={`font-medium text-slate-900 ${className}`} title={name}>
      {name}
    </span>
  );
}
