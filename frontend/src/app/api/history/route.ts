import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError } from '@/lib/server/auth';
import { filterSortPaginate, queryUnifiedFiles } from '@/lib/server/timeline';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return jsonError('Authentication required', 401, 'UNAUTHORIZED');

  const sp = req.nextUrl.searchParams;
  const tab = sp.get('tab') === 'received' ? 'received' : 'sent';

  let start: Date | undefined;
  let end: Date | undefined;
  const fromStr = sp.get('from');
  const toStr = sp.get('to');
  if (fromStr) {
    const d = new Date(fromStr);
    if (!Number.isNaN(d.getTime())) start = d;
  }
  if (toStr) {
    const d = new Date(toStr);
    if (!Number.isNaN(d.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(toStr.trim())) d.setUTCHours(23, 59, 59, 999);
      end = new Date(d.getTime() + 1);
    }
  }

  const records = await queryUnifiedFiles({
    currentUserId: user.id,
    scope: tab,
    userEmail: user.email,
    start,
    end,
  });

  const paginated = filterSortPaginate(records, {
    search: sp.get('search'),
    status: sp.get('status'),
    sortBy: sp.get('sortBy'),
    sortDir: sp.get('sortDir'),
    page: Number(sp.get('page') || 1),
    pageSize: Number(sp.get('pageSize') || 15),
  });

  return NextResponse.json({ tab, ...paginated });
}
