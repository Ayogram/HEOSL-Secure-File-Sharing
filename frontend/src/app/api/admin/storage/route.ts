import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError } from '@/lib/server/auth';
import { getStorageSnapshot } from '@/lib/server/timeline';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');
  const snapshot = await getStorageSnapshot();
  return NextResponse.json(snapshot);
}
