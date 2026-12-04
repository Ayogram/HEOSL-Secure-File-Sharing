import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError, setAuthCookies } from '@/lib/server/auth';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) {
    return jsonError('Session expired. Please sign in again.', 401, 'UNAUTHORIZED');
  }
  const res = NextResponse.json({ user });
  setAuthCookies(res, user);
  return res;
}
