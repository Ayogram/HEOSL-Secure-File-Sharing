import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, jsonError, setAuthCookies, verifyCsrf } from '@/lib/server/auth';
import { getSupabaseAdmin } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

const DUMMY_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7H5S6d4F9yW1v7B5mT2o5x9V4s1K8yG';

export async function POST(req: NextRequest) {
  if (!verifyCsrf(req)) {
    return jsonError('Invalid or missing CSRF token', 403, 'CSRF_INVALID');
  }

  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError('Please enter a valid work email and password.', 400, 'VALIDATION_ERROR');
    }

    const email = parsed.data.email.toLowerCase();
    const supabase = getSupabaseAdmin();
    const { data: user } = await supabase
      .from('users')
      .select('id, email, full_name, password_hash, role, is_active')
      .ilike('email', email)
      .maybeSingle();

    const hash = user?.password_hash || DUMMY_HASH;
    const valid = await bcrypt.compare(parsed.data.password, hash);
    if (!user || !valid) {
      return jsonError('Invalid work email or password.', 401, 'INVALID_CREDENTIALS');
    }
    if (!user.is_active) {
      return jsonError(
        'Your account has been disabled. Please contact HEOSL IT.',
        401,
        'ACCOUNT_DISABLED',
      );
    }

    await supabase
      .from('users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', user.id);

    await appendAuditLog({
      eventType: 'USER_LOGIN',
      actorUserId: user.id,
      actorEmail: user.email,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
    });

    const sessionUser = {
      id: user.id as string,
      email: user.email as string,
      fullName: user.full_name as string,
      role: (user.role === 'ADMIN' ? 'ADMIN' : 'USER') as 'ADMIN' | 'USER',
    };

    const res = NextResponse.json({ user: sessionUser });
    setAuthCookies(res, sessionUser);
    return res;
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : 'Login failed',
      500,
      'INTERNAL_ERROR',
    );
  }
}
