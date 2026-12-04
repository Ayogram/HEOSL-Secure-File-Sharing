import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin, serverConfig } from './supabase';
import { timingSafeEqualStr } from './crypto';

export const ACCESS_COOKIE = 'heosl_access';
export const CSRF_COOKIE = 'heosl_csrf';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: 'ADMIN' | 'USER';
}

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

export function issueCsrfCookie(res: NextResponse): string {
  const token = crypto.randomBytes(32).toString('hex');
  res.cookies.set(CSRF_COOKIE, token, {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  });
  return token;
}

export function verifyCsrf(req: NextRequest): boolean {
  const cookieToken = req.cookies.get(CSRF_COOKIE)?.value;
  const headerToken = req.headers.get('x-csrf-token');
  if (!cookieToken || !headerToken || cookieToken.length < 32) return false;
  return timingSafeEqualStr(cookieToken, headerToken);
}

export function setAuthCookies(res: NextResponse, user: SessionUser): string {
  const accessToken = jwt.sign(
    { sub: user.id, email: user.email, role: user.role, type: 'access' },
    serverConfig.jwtSecret,
    { expiresIn: '7d' },
  );

  res.cookies.set(ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  });

  return issueCsrfCookie(res);
}

export function clearAuthCookies(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export async function getSessionUser(req: NextRequest): Promise<SessionUser | null> {
  const token = req.cookies.get(ACCESS_COOKIE)?.value;
  if (!token) return null;

  let decoded: { sub?: string; type?: string };
  try {
    decoded = jwt.verify(token, serverConfig.jwtSecret) as { sub?: string; type?: string };
  } catch {
    return null;
  }

  if (decoded.type !== 'access' || !decoded.sub) return null;

  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from('users')
    .select('id, email, full_name, role, is_active')
    .eq('id', decoded.sub)
    .maybeSingle();

  if (!data || !data.is_active) return null;

  return {
    id: data.id,
    email: data.email,
    fullName: data.full_name,
    role: data.role === 'ADMIN' ? 'ADMIN' : 'USER',
  };
}

export function jsonError(message: string, status = 400, code = 'ERROR', details?: unknown) {
  return NextResponse.json(
    { error: { code, message, ...(details ? { details } : {}) } },
    { status },
  );
}
