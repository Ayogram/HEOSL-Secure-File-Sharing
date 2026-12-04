import { UserRole } from '@prisma/client';
import { quotaService } from '../storage/quota.service';
import {
  buildDailySeries,
  filterSortPaginate,
  parseMonthBounds,
  queryUnifiedFiles,
  type ListFilterParams,
  type UnifiedFileRecord,
} from './fileTimeline.service';

export interface DashboardQueryOptions {
  month?: string;
  sent: ListFilterParams;
  received: ListFilterParams;
}

function summarizeUserFiles(
  sentRecords: UnifiedFileRecord[],
  receivedRecords: UnifiedFileRecord[],
) {
  // Deduplicate by fileId if a user ever sent a file to themselves
  const uniqueMap = new Map<string, UnifiedFileRecord>();
  for (const r of [...sentRecords, ...receivedRecords]) {
    uniqueMap.set(r.fileId, r);
  }
  const combined = Array.from(uniqueMap.values());

  return {
    totalFilesSent: sentRecords.length,
    totalFilesReceived: receivedRecords.length,
    totalDataSentBytes: sentRecords.reduce((acc, f) => acc + f.sizeBytes, 0),
    totalDataReceivedBytes: receivedRecords.reduce((acc, f) => acc + f.sizeBytes, 0),
    activeFiles: combined.filter((f) => f.status === 'ACTIVE').length,
    expiredFiles: combined.filter((f) => f.status === 'EXPIRED').length,
    deletedFiles: combined.filter((f) => f.status === 'DELETED').length,
    totalDownloads: combined.reduce((acc, f) => acc + f.downloadCount, 0),
  };
}

export const dashboardService = {
  async getMonthlyDashboard(
    user: { id: string; email: string; role: UserRole },
    query: DashboardQueryOptions,
  ) {
    const bounds = parseMonthBounds(query.month);

    const [sentAll, receivedAll] = await Promise.all([
      queryUnifiedFiles({
        currentUserId: user.id,
        scope: 'sent',
        start: bounds.start,
        end: bounds.end,
      }),
      queryUnifiedFiles({
        currentUserId: user.id,
        scope: 'received',
        userEmail: user.email,
        start: bounds.start,
        end: bounds.end,
      }),
    ]);

    const summary = summarizeUserFiles(sentAll, receivedAll);
    const dailyActivity = buildDailySeries(
      bounds.year,
      bounds.monthIndex,
      bounds.daysInMonth,
      sentAll,
      receivedAll,
    );

    const statusBreakdown = [
      { status: 'ACTIVE', label: 'Active', count: summary.activeFiles },
      { status: 'EXPIRED', label: 'Expired', count: summary.expiredFiles },
      { status: 'DELETED', label: 'Deleted', count: summary.deletedFiles },
    ];

    const sentFiles = filterSortPaginate(sentAll, query.sent);
    const receivedFiles = filterSortPaginate(receivedAll, query.received);

    let admin:
      | {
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
          storage: Awaited<ReturnType<typeof quotaService.getSnapshot>>;
        }
      | undefined;

    if (user.role === UserRole.ADMIN) {
      const [orgFiles, storage] = await Promise.all([
        queryUnifiedFiles({
          currentUserId: user.id,
          scope: 'all',
          start: bounds.start,
          end: bounds.end,
        }),
        quotaService.getSnapshot(),
      ]);

      const senderStats = new Map<
        string,
        { senderEmail: string; fileCount: number; totalBytes: number; totalDownloads: number }
      >();

      for (const f of orgFiles) {
        const entry = senderStats.get(f.senderEmail) ?? {
          senderEmail: f.senderEmail,
          fileCount: 0,
          totalBytes: 0,
          totalDownloads: 0,
        };
        entry.fileCount += 1;
        entry.totalBytes += f.sizeBytes;
        entry.totalDownloads += f.downloadCount;
        senderStats.set(f.senderEmail, entry);
      }

      const topSenders = Array.from(senderStats.values())
        .sort((a, b) => b.totalBytes - a.totalBytes || b.fileCount - a.fileCount)
        .slice(0, 10);

      admin = {
        orgSummary: {
          totalFiles: orgFiles.length,
          totalDataBytes: orgFiles.reduce((acc, f) => acc + f.sizeBytes, 0),
          activeFiles: orgFiles.filter((f) => f.status === 'ACTIVE').length,
          expiredFiles: orgFiles.filter((f) => f.status === 'EXPIRED').length,
          deletedFiles: orgFiles.filter((f) => f.status === 'DELETED').length,
          totalDownloads: orgFiles.reduce((acc, f) => acc + f.downloadCount, 0),
        },
        topSenders,
        storage,
      };
    }

    return {
      month: bounds.month,
      periodStart: bounds.start.toISOString(),
      periodEnd: bounds.end.toISOString(),
      summary,
      charts: {
        dailyActivity,
        statusBreakdown,
      },
      sentFiles,
      receivedFiles,
      ...(admin ? { admin } : {}),
    };
  },

  async exportMonthlyCsv(adminUserId: string, monthParam?: string): Promise<{
    filename: string;
    csv: string;
  }> {
    const bounds = parseMonthBounds(monthParam);
    const orgFiles = await queryUnifiedFiles({
      currentUserId: adminUserId,
      scope: 'all',
      start: bounds.start,
      end: bounds.end,
    });

    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '');
      return `"${s.replace(/"/g, '""')}"`;
    };

    const header = [
      'File ID',
      'File Name',
      'Size (Bytes)',
      'Sender',
      'Recipients',
      'Uploaded At (UTC)',
      'Expires At (UTC)',
      'Deleted At (UTC)',
      'Status',
      'Downloads',
    ].join(',');

    const rows = orgFiles.map((f) =>
      [
        f.fileId,
        f.fileName,
        f.sizeBytes,
        f.senderEmail,
        f.recipients.join('; '),
        f.uploadedAt,
        f.expiresAt ?? '',
        f.deletedAt ?? '',
        f.status,
        f.downloadCount,
      ]
        .map(escapeCsv)
        .join(','),
    );

    return {
      filename: `heosl-monthly-report-${bounds.month}.csv`,
      csv: [header, ...rows].join('\r\n'),
    };
  },
};
