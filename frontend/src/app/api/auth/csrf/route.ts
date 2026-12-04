import { NextResponse } from 'next/server';
import { issueCsrfCookie } from '@/lib/server/auth';

export const runtime = 'nodejs';

export async function GET() {
  const res = NextResponse.json({ ok: true });
  const csrfToken = issueCsrfCookie(res);
  return NextResponse.json({ csrfToken }, { headers: res.headers });
}
