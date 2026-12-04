import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, issueCsrfCookie, jsonError } from '@/lib/server/auth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) {
    return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  }
  const res = NextResponse.json({ user });
  issueCsrfCookie(res);
  return res;
}
