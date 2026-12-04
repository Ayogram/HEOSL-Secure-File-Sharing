import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError } from '@/lib/server/auth';
import { parseMonthBounds, queryUnifiedFiles } from '@/lib/server/timeline';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (user.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const bounds = parseMonthBounds(req.nextUrl.searchParams.get('month'));
  const files = await queryUnifiedFiles({
    currentUserId: user.id,
    scope: 'all',
    start: bounds.start,
    end: bounds.end,
  });

  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header =
    'File ID,File Name,Size (Bytes),Owner,Recipients,Uploaded At (UTC),Expires At (UTC),Deleted At (UTC),Status,Downloads';
  const rows = files.map((f) =>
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
      .map(esc)
      .join(','),
  );

  return new NextResponse([header, ...rows].join('\r\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="heosl-monthly-${bounds.month}.csv"`,
    },
  });
}
