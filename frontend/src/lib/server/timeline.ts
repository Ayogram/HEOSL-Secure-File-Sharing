import { getSupabaseAdmin, serverConfig } from './supabase';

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

export async function getStorageSnapshot() {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from('files').select('size_bytes, expires_at');
  const rows = data || [];
  const usedBytes = rows.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);
  const quotaBytes = serverConfig.storageQuotaBytes;
  const freeBytes = Math.max(0, quotaBytes - usedBytes);
  const usedPercent =
    quotaBytes > 0 ? Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(2))) : 100;
  let status: 'OK' | 'WARNING_80' | 'CRITICAL_95' | 'FULL' = 'OK';
  if (usedBytes >= quotaBytes) status = 'FULL';
  else if (usedPercent >= serverConfig.quotaCriticalPct) status = 'CRITICAL_95';
  else if (usedPercent >= serverConfig.quotaWarnPct) status = 'WARNING_80';

  const now = Date.now();
  const expiredRows = rows.filter((r) => new Date(r.expires_at).getTime() <= now);

  return {
    usedBytes,
    inFlightBytes: 0,
    committedBytes: usedBytes,
    quotaBytes,
    freeBytes,
    usedPercent,
    activeFileCount: rows.length,
    status,
    storageDriver: 'SUPABASE',
    maxFileSizeBytes: serverConfig.maxFileSizeBytes,
    expiredAwaitingPurgeCount: expiredRows.length,
    expiredAwaitingPurgeBytes: expiredRows.reduce((s, r) => s + Number(r.size_bytes || 0), 0),
  };
}

export function parseMonthBounds(monthParam?: string | null) {
  const now = new Date();
  let year = now.getUTCFullYear();
  let monthIndex = now.getUTCMonth();

  if (monthParam) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthParam.trim());
    if (m) {
      year = Number.parseInt(m[1], 10);
      monthIndex = Number.parseInt(m[2], 10) - 1;
    }
  }

  const start = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const month = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  return { month, year, monthIndex, start, end, daysInMonth };
}

export async function queryUnifiedFiles(options: {
  currentUserId: string;
  scope: 'sent' | 'received' | 'all';
  userEmail?: string;
  start?: Date;
  end?: Date;
}): Promise<UnifiedFileRecord[]> {
  const supabase = getSupabaseAdmin();

  let query = supabase
    .from('audit_logs')
    .select(
      'file_id, file_name, file_size_bytes, sender_id, sender_email, recipient_emails, file_uploaded_at, file_expires_at, created_at',
    )
    .eq('event_type', 'FILE_UPLOADED')
    .order('created_at', { ascending: false });

  if (options.scope === 'sent') {
    query = query.eq('sender_id', options.currentUserId);
  } else if (options.scope === 'received') {
    query = query.contains('recipient_emails', [(options.userEmail || '').toLowerCase()]);
  }

  if (options.start) query = query.gte('created_at', options.start.toISOString());
  if (options.end) query = query.lt('created_at', options.end.toISOString());

  const { data: uploads } = await query;
  const uploadRows = (uploads || []).filter((u) => Boolean(u.file_id));
  if (uploadRows.length === 0) return [];

  const fileIds = uploadRows.map((u) => u.file_id as string);

  const [{ data: liveFiles }, { data: lifecycle }] = await Promise.all([
    supabase.from('files').select('id, expires_at').in('id', fileIds),
    supabase
      .from('audit_logs')
      .select('file_id, event_type, file_deleted_at, created_at')
      .in('file_id', fileIds)
      .in('event_type', ['FILE_DELETED', 'FILE_EXPIRED_PURGED', 'FILE_DOWNLOADED']),
  ]);

  const liveMap = new Map((liveFiles || []).map((f) => [f.id as string, f]));
  const deletedMap = new Map<string, string>();
  const purgedSet = new Set<string>();
  const dlCounts = new Map<string, number>();

  for (const ev of lifecycle || []) {
    const fid = ev.file_id as string;
    if (ev.event_type === 'FILE_DELETED') {
      deletedMap.set(fid, (ev.file_deleted_at || ev.created_at) as string);
    } else if (ev.event_type === 'FILE_EXPIRED_PURGED') {
      purgedSet.add(fid);
    } else if (ev.event_type === 'FILE_DOWNLOADED') {
      dlCounts.set(fid, (dlCounts.get(fid) || 0) + 1);
    }
  }

  const now = Date.now();
  return uploadRows.map((u) => {
    const fid = u.file_id as string;
    const live = liveMap.get(fid);
    const deletedAt = deletedMap.get(fid) || null;
    const expiresAt = (live?.expires_at || u.file_expires_at || null) as string | null;

    let status: UnifiedFileStatus = 'ACTIVE';
    if (deletedAt) status = 'DELETED';
    else if (purgedSet.has(fid) || !live) status = 'EXPIRED';
    else if (expiresAt && new Date(expiresAt).getTime() <= now) status = 'EXPIRED';

    return {
      fileId: fid,
      fileName: (u.file_name as string) || 'Unnamed file',
      sizeBytes: Number(u.file_size_bytes || 0),
      senderId: (u.sender_id as string) || null,
      senderEmail: (u.sender_email as string) || 'unknown',
      recipients: (u.recipient_emails as string[]) || [],
      uploadedAt: (u.file_uploaded_at || u.created_at) as string,
      expiresAt,
      deletedAt,
      status,
      downloadCount: dlCounts.get(fid) || 0,
      canDelete: u.sender_id === options.currentUserId && Boolean(live) && status !== 'DELETED',
    };
  });
}

export function filterSortPaginate(
  records: UnifiedFileRecord[],
  params: {
    search?: string | null;
    status?: string | null;
    sortBy?: string | null;
    sortDir?: string | null;
    page?: number;
    pageSize?: number;
  },
) {
  const search = (params.search || '').trim().toLowerCase();
  const status = (params.status || 'ALL').toUpperCase();
  const sortBy = params.sortBy || 'date';
  const dir = params.sortDir === 'asc' ? 1 : -1;
  const page = Math.max(1, params.page || 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize || 10));

  let list = records;
  if (status === 'ACTIVE' || status === 'EXPIRED' || status === 'DELETED') {
    list = list.filter((r) => r.status === status);
  }
  if (search) {
    list = list.filter(
      (r) =>
        r.fileName.toLowerCase().includes(search) ||
        r.senderEmail.toLowerCase().includes(search) ||
        r.recipients.some((e) => e.toLowerCase().includes(search)),
    );
  }

  const sorted = [...list].sort((a, b) => {
    switch (sortBy) {
      case 'name':
        return a.fileName.localeCompare(b.fileName) * dir;
      case 'size':
        return (a.sizeBytes - b.sizeBytes) * dir;
      case 'expiry':
        return (
          ((a.expiresAt ? new Date(a.expiresAt).getTime() : 0) -
            (b.expiresAt ? new Date(b.expiresAt).getTime() : 0)) *
          dir
        );
      case 'downloads':
        return (a.downloadCount - b.downloadCount) * dir;
      case 'status':
        return a.status.localeCompare(b.status) * dir;
      default:
        return (new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime()) * dir;
    }
  });

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}
