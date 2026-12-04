import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError } from '@/lib/server/auth';
import { getStorageSnapshot } from '@/lib/server/timeline';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  const snapshot = await getStorageSnapshot();
  return NextResponse.json(snapshot);
}
