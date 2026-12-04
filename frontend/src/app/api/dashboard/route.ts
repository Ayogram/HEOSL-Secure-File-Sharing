import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError } from '@/lib/server/auth';
import {
  filterSortPaginate,
  getStorageSnapshot,
  parseMonthBounds,
  queryUnifiedFiles,
} from '@/lib/server/timeline';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return jsonError('Authentication required', 401, 'UNAUTHORIZED');

  const sp = req.nextUrl.searchParams;
  const bounds = parseMonthBounds(sp.get('month'));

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

  const uniqueMap = new Map([...sentAll, ...receivedAll].map((f) => [f.fileId, f]));
  const combined = Array.from(uniqueMap.values());

  const summary = {
    totalFilesSent: sentAll.length,
    totalFilesReceived: receivedAll.length,
    totalDataSentBytes: sentAll.reduce((s, f) => s + f.sizeBytes, 0),
    totalDataReceivedBytes: receivedAll.reduce((s, f) => s + f.sizeBytes, 0),
    activeFiles: combined.filter((f) => f.status === 'ACTIVE').length,
    expiredFiles: combined.filter((f) => f.status === 'EXPIRED').length,
    deletedFiles: combined.filter((f) => f.status === 'DELETED').length,
    totalDownloads: combined.reduce((s, f) => s + f.downloadCount, 0),
  };

  const sentByDay = new Map<number, number>();
  const recvByDay = new Map<number, number>();
  for (const f of sentAll) {
    const d = new Date(f.uploadedAt).getUTCDate();
    sentByDay.set(d, (sentByDay.get(d) || 0) + 1);
  }
  for (const f of receivedAll) {
    const d = new Date(f.uploadedAt).getUTCDate();
    recvByDay.set(d, (recvByDay.get(d) || 0) + 1);
  }

  const mStr = String(bounds.monthIndex + 1).padStart(2, '0');
  const dailyActivity = Array.from({ length: bounds.daysInMonth }, (_, i) => {
    const dayNum = i + 1;
    const dayStr = String(dayNum).padStart(2, '0');
    return {
      day: dayStr,
      date: `${bounds.year}-${mStr}-${dayStr}`,
      sent: sentByDay.get(dayNum) || 0,
      received: recvByDay.get(dayNum) || 0,
    };
  });

  const statusBreakdown = [
    { status: 'ACTIVE', label: 'Active', count: summary.activeFiles },
    { status: 'EXPIRED', label: 'Expired', count: summary.expiredFiles },
    { status: 'DELETED', label: 'Deleted', count: summary.deletedFiles },
  ];

  const sentFiles = filterSortPaginate(sentAll, {
    search: sp.get('sentSearch'),
    status: sp.get('sentStatus'),
    sortBy: sp.get('sentSortBy'),
    sortDir: sp.get('sentSortDir'),
    page: Number(sp.get('sentPage') || 1),
    pageSize: Number(sp.get('sentPageSize') || 10),
  });

  const receivedFiles = filterSortPaginate(receivedAll, {
    search: sp.get('receivedSearch'),
    status: sp.get('receivedStatus'),
    sortBy: sp.get('receivedSortBy'),
    sortDir: sp.get('receivedSortDir'),
    page: Number(sp.get('receivedPage') || 1),
    pageSize: Number(sp.get('receivedPageSize') || 10),
  });

  let admin: Record<string, unknown> | undefined;
  if (user.role === 'ADMIN') {
    const [orgFiles, storage] = await Promise.all([
      queryUnifiedFiles({
        currentUserId: user.id,
        scope: 'all',
        start: bounds.start,
        end: bounds.end,
      }),
      getStorageSnapshot(),
    ]);

    const senderStats = new Map<
      string,
      { senderEmail: string; fileCount: number; totalBytes: number; totalDownloads: number }
    >();
    for (const f of orgFiles) {
      const cur = senderStats.get(f.senderEmail) || {
        senderEmail: f.senderEmail,
        fileCount: 0,
        totalBytes: 0,
        totalDownloads: 0,
      };
      cur.fileCount += 1;
      cur.totalBytes += f.sizeBytes;
      cur.totalDownloads += f.downloadCount;
      senderStats.set(f.senderEmail, cur);
    }

    admin = {
      orgSummary: {
        totalFiles: orgFiles.length,
        totalDataBytes: orgFiles.reduce((s, f) => s + f.sizeBytes, 0),
        activeFiles: orgFiles.filter((f) => f.status === 'ACTIVE').length,
        expiredFiles: orgFiles.filter((f) => f.status === 'EXPIRED').length,
        deletedFiles: orgFiles.filter((f) => f.status === 'DELETED').length,
        totalDownloads: orgFiles.reduce((s, f) => s + f.downloadCount, 0),
      },
      topSenders: Array.from(senderStats.values())
        .sort((a, b) => b.totalBytes - a.totalBytes)
        .slice(0, 10),
      storage,
    };
  }

  return NextResponse.json({
    month: bounds.month,
    periodStart: bounds.start.toISOString(),
    periodEnd: bounds.end.toISOString(),
    summary,
    charts: { dailyActivity, statusBreakdown },
    sentFiles,
    receivedFiles,
    ...(admin ? { admin } : {}),
  });
}
