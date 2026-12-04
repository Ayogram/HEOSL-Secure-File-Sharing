import { NextRequest, NextResponse } from 'next/server';
import { appendAuditLog } from '@/lib/server/audit';
import { clearAuthCookies, getClientIp, getSessionUser } from '@/lib/server/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (user) {
    await appendAuditLog({
      eventType: 'USER_LOGOUT',
      actorUserId: user.id,
      actorEmail: user.email,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
    });
  }
  const res = NextResponse.json({ success: true });
  clearAuthCookies(res);
  return res;
}
