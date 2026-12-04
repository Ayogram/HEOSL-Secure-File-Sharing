import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, getSessionUser, jsonError, verifyCsrf } from '@/lib/server/auth';
import { createPasswordResetToken } from '@/lib/server/crypto';
import { sendWelcomeUserEmail } from '@/lib/server/mailer';
import { getPublicAppUrl, getSupabaseAdmin, serverConfig } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const createUserSchema = z.object({
  email: z.string().trim().email('Valid email address required').max(255),
  fullName: z.string().trim().min(2, 'Full name is required').max(160),
  password: z
    .string()
    .min(8, 'Temporary password must be at least 8 characters')
    .max(128),
  role: z.enum(['ADMIN', 'USER']).default('USER'),
});

export async function GET(req: NextRequest) {
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const supabase = getSupabaseAdmin();
  const [{ data: users }, { data: files }] = await Promise.all([
    supabase
      .from('users')
      .select('id, email, full_name, role, is_active, last_login_at, created_at')
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase.from('files').select('sender_id'),
  ]);

  const counts = new Map<string, number>();
  for (const f of files || []) {
    const sid = f.sender_id as string;
    counts.set(sid, (counts.get(sid) || 0) + 1);
  }

  return NextResponse.json({
    users: (users || []).map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.full_name,
      role: u.role === 'ADMIN' ? 'ADMIN' : 'USER',
      isActive: Boolean(u.is_active),
      lastLoginAt: u.last_login_at || null,
      createdAt: u.created_at,
      activeFileCount: counts.get(u.id as string) || 0,
    })),
  });
}

export async function POST(req: NextRequest) {
  if (!verifyCsrf(req)) return jsonError('Invalid CSRF token', 403, 'CSRF_INVALID');
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const raw = await req.json().catch(() => ({}));
  const parsed = createUserSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message || 'Invalid user details',
      400,
      'VALIDATION_ERROR',
    );
  }

  const email = parsed.data.email.toLowerCase();
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from('users')
    .select('id')
    .ilike('email', email)
    .maybeSingle();

  if (existing) {
    return jsonError(`A user with email ${email} already exists.`, 409, 'USER_EXISTS');
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, serverConfig.bcryptRounds);
  const { data: created, error } = await supabase
    .from('users')
    .insert({
      email,
      full_name: parsed.data.fullName,
      password_hash: passwordHash,
      role: parsed.data.role,
      is_active: true,
    })
    .select('id, email, full_name, role, is_active, created_at')
    .single();

  if (error || !created) {
    return jsonError(error?.message || 'Failed to create user', 500, 'DB_ERROR');
  }

  // Generate 24-hour single-use password setup link and email the new user
  const appUrl = getPublicAppUrl(req);
  const resetToken = createPasswordResetToken({
    userId: created.id as string,
    email: created.email as string,
    currentPasswordHash: passwordHash,
    purpose: 'welcome',
    ttlMinutes: 24 * 60,
  });
  const resetUrl = `${appUrl}/reset-password/${resetToken}`;
  const portalUrl = `${appUrl}/login`;

  let welcomeEmailSent = false;
  let welcomeEmailError: string | undefined;

  try {
    await sendWelcomeUserEmail({
      to: created.email as string,
      fullName: created.full_name as string,
      role: (created.role === 'ADMIN' ? 'ADMIN' : 'USER') as 'ADMIN' | 'USER',
      portalUrl,
      resetUrl,
    });
    welcomeEmailSent = true;
  } catch (mailErr) {
    welcomeEmailError =
      mailErr instanceof Error ? mailErr.message : 'Unable to send welcome email';
  }

  await appendAuditLog({
    eventType: 'USER_CREATED',
    actorUserId: actor.id,
    actorEmail: actor.email,
    fileName: `${created.email} (${created.role})`,
    ipAddress: getClientIp(req),
    userAgent: req.headers.get('user-agent'),
    metadata: {
      targetUserId: created.id,
      targetEmail: created.email,
      role: created.role,
      welcomeEmailSent,
    },
  });

  return NextResponse.json(
    {
      user: {
        id: created.id,
        email: created.email,
        fullName: created.full_name,
        role: created.role,
        isActive: created.is_active,
        createdAt: created.created_at,
      },
      welcomeEmailSent,
      ...(welcomeEmailError ? { welcomeEmailError } : {}),
    },
    { status: 201 },
  );
}
