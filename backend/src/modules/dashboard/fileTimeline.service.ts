import { AuditEventType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { BadRequestError } from '../../utils/errors';

export type UnifiedFileStatus = 'ACTIVE' | 'EXPIRED' | 'DELETED';

export interface UnifiedFileRecord {
  fileId: string;
  fileName: string;
  sizeBytes: number;
  senderId: string | null;
  senderEmail: string;
  recipients: string[];
  uploadedAt: string;
  expiresAt: string | null;
  deletedAt: string | null;
  status: UnifiedFileStatus;
  downloadCount: number;
  canDelete: boolean;
}

export interface ListFilterParams {
  search?: string;
  status?: 'ALL' | UnifiedFileStatus;
  sortBy?: 'date' | 'name' | 'size' | 'expiry' | 'downloads' | 'status';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export function parseMonthBounds(monthParam?: string): {
  month: string;
  year: number;
  monthIndex: number;
  start: Date;
  end: Date;
  daysInMonth: number;
} {
  const now = new Date();
  let year = now.getUTCFullYear();
  let monthIndex = now.getUTCMonth(); // 0..11

  if (monthParam) {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthParam.trim());
    if (!match) {
      throw new BadRequestError('Invalid month format. Expected YYYY-MM (e.g., 2026-12).');
    }
    year = Number.parseInt(match[1], 10);
    monthIndex = Number.parseInt(match[2], 10) - 1;
  }

  const start = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const month = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

  return { month, year, monthIndex, start, end, daysInMonth };
}

export function deriveFileStatus(params: {
  isDeleted: boolean;
  isExpiredPurged: boolean;
  existsInFilesTable: boolean;
  expiresAt: Date | null;
  now?: Date;
}): UnifiedFileStatus {
  const now = params.now ?? new Date();
  if (params.isDeleted) return 'DELETED';
  if (params.isExpiredPurged) return 'EXPIRED';
  if (!params.existsInFilesTable) return 'EXPIRED';
  if (params.expiresAt && params.expiresAt <= now) return 'EXPIRED';
  return 'ACTIVE';
}

export function buildDailySeries(
  year: number,
  monthIndex: number,
  daysInMonth: number,
  sentRecords: Array<{ uploadedAt: string }>,
  receivedRecords: Array<{ uploadedAt: string }>,
) {
  const sentByDay = new Map<number, number>();
  const receivedByDay = new Map<number, number>();

  for (const r of sentRecords) {
    const d = new Date(r.uploadedAt);
    if (d.getUTCFullYear() === year && d.getUTCMonth() === monthIndex) {
      const day = d.getUTCDate();
      sentByDay.set(day, (sentByDay.get(day) ?? 0) + 1);
    }
  }

  for (const r of receivedRecords) {
    const d = new Date(r.uploadedAt);
    if (d.getUTCFullYear() === year && d.getUTCMonth() === monthIndex) {
      const day = d.getUTCDate();
      receivedByDay.set(day, (receivedByDay.get(day) ?? 0) + 1);
    }
  }

  const monthStr = String(monthIndex + 1).padStart(2, '0');
  return Array.from({ length: daysInMonth }, (_, i) => {
    const dayNum = i + 1;
    const dayStr = String(dayNum).padStart(2, '0');
    return {
      day: dayStr,
      date: `${year}-${monthStr}-${dayStr}`,
      sent: sentByDay.get(dayNum) ?? 0,
      received: receivedByDay.get(dayNum) ?? 0,
    };
  });
}

export function filterSortPaginate(
  records: UnifiedFileRecord[],
  params: ListFilterParams,
) {
  const search = params.search?.trim().toLowerCase() || '';
  const status = params.status || 'ALL';
  const sortBy = params.sortBy || 'date';
  const sortDir = params.sortDir === 'asc' ? 1 : -1;
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize || 10));

  let filtered = records;

  if (status !== 'ALL') {
    filtered = filtered.filter((item) => item.status === status);
  }

  if (search) {
    filtered = filtered.filter(
      (item) =>
        item.fileName.toLowerCase().includes(search) ||
        item.senderEmail.toLowerCase().includes(search) ||
        item.recipients.some((r) => r.toLowerCase().includes(search)),
    );
  }

  const sorted = [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'name':
        return a.fileName.localeCompare(b.fileName) * sortDir;
      case 'size':
        return (a.sizeBytes - b.sizeBytes) * sortDir;
      case 'expiry': {
        const ta = a.expiresAt ? new Date(a.expiresAt).getTime() : 0;
        const tb = b.expiresAt ? new Date(b.expiresAt).getTime() : 0;
        return (ta - tb) * sortDir;
      }
      case 'downloads':
        return (a.downloadCount - b.downloadCount) * sortDir;
      case 'status':
        return a.status.localeCompare(b.status) * sortDir;
      case 'date':
      default:
        return (new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime()) * sortDir;
    }
  });

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;

  return {
    items: sorted.slice(startIdx, startIdx + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}

/**
 * Queries the append-only audit_logs ledger (enriched with live `files` rows)
 * so Active, Expired, AND Deleted files are unified seamlessly across months.
 */
export async function queryUnifiedFiles(options: {
  currentUserId: string;
  scope: 'sent' | 'received' | 'all';
  userEmail?: string;
  start?: Date;
  end?: Date;
}): Promise<UnifiedFileRecord[]> {
  const dateFilter =
    options.start || options.end
      ? {
          createdAt: {
            ...(options.start ? { gte: options.start } : {}),
            ...(options.end ? { lt: options.end } : {}),
          },
        }
      : {};

  const uploadWhere =
    options.scope === 'sent'
      ? { eventType: AuditEventType.FILE_UPLOADED, senderId: options.currentUserId, ...dateFilter }
      : options.scope === 'received'
        ? {
            eventType: AuditEventType.FILE_UPLOADED,
            recipientEmails: { has: (options.userEmail || '').toLowerCase() },
            ...dateFilter,
          }
        : { eventType: AuditEventType.FILE_UPLOADED, ...dateFilter };

  const uploadEvents = await prisma.auditLog.findMany({
    where: uploadWhere,
    orderBy: { createdAt: 'desc' },
  });

  const fileIds = uploadEvents
    .map((e) => e.fileId)
    .filter((id): id is string => typeof id === 'string');

  if (fileIds.length === 0) return [];

  const [liveFiles, lifecycleEvents] = await Promise.all([
    prisma.file.findMany({
      where: { id: { in: fileIds } },
      select: { id: true, expiresAt: true },
    }),
    prisma.auditLog.findMany({
      where: {
        fileId: { in: fileIds },
        eventType: {
          in: [
            AuditEventType.FILE_DELETED,
            AuditEventType.FILE_EXPIRED_PURGED,
            AuditEventType.FILE_INFECTED_REJECTED,
            AuditEventType.FILE_DOWNLOADED,
          ],
        },
      },
      select: {
        fileId: true,
        eventType: true,
        fileDeletedAt: true,
        createdAt: true,
      },
    }),
  ]);

  const liveMap = new Map(liveFiles.map((f) => [f.id, f]));
  const deletedMap = new Map<string, Date>();
  const purgedSet = new Set<string>();
  const downloadCounts = new Map<string, number>();

  for (const ev of lifecycleEvents) {
    if (!ev.fileId) continue;
    if (ev.eventType === AuditEventType.FILE_DELETED || ev.eventType === AuditEventType.FILE_INFECTED_REJECTED) {
      deletedMap.set(ev.fileId, ev.fileDeletedAt ?? ev.createdAt);
    } else if (ev.eventType === AuditEventType.FILE_EXPIRED_PURGED) {
      purgedSet.add(ev.fileId);
    } else if (ev.eventType === AuditEventType.FILE_DOWNLOADED) {
      downloadCounts.set(ev.fileId, (downloadCounts.get(ev.fileId) ?? 0) + 1);
    }
  }

  const now = new Date();
  return uploadEvents
    .filter((u): u is typeof u & { fileId: string } => Boolean(u.fileId))
    .map((u) => {
      const live = liveMap.get(u.fileId);
      const deletedAt = deletedMap.get(u.fileId) ?? null;
      const expiresAt = live?.expiresAt ?? u.fileExpiresAt ?? null;

      const status = deriveFileStatus({
        isDeleted: deletedAt !== null,
        isExpiredPurged: purgedSet.has(u.fileId),
        existsInFilesTable: Boolean(live),
        expiresAt,
        now,
      });

      const canDelete =
        u.senderId === options.currentUserId && Boolean(live) && status !== 'DELETED';

      return {
        fileId: u.fileId,
        fileName: u.fileName || 'Unnamed file',
        sizeBytes: Number(u.fileSizeBytes ?? 0n),
        senderId: u.senderId,
        senderEmail: u.senderEmail || 'unknown',
        recipients: u.recipientEmails,
        uploadedAt: (u.fileUploadedAt ?? u.createdAt).toISOString(),
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        deletedAt: deletedAt ? deletedAt.toISOString() : null,
        status,
        downloadCount: downloadCounts.get(u.fileId) ?? 0,
        canDelete,
      };
    });
}
