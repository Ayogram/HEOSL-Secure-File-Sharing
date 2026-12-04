import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, jsonError, verifyCsrf } from '@/lib/server/auth';
import {
  decodePasswordResetPayload,
  verifyPasswordResetToken,
} from '@/lib/server/crypto';
import { getSupabaseAdmin, serverConfig } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const resetBodySchema = z.object({
  token: z.string().min(20),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must include at least one uppercase letter')
    .regex(/[a-z]/, 'Password must include at least one lowercase letter')
    .regex(/[0-9]/, 'Password must include at least one number'),
});

async function loadAndVerifyResetToken(token: string) {
  const decoded = decodePasswordResetPayload(token);
  if (!decoded) {
    return { ok: false as const, status: 400, message: 'This password reset link is invalid.' };
  }

  const supabase = getSupabaseAdmin();
  const { data: user } = await supabase
    .from('users')
    .select('id, email, full_name, password_hash, is_active')
    .eq('id', decoded.sub)
    .maybeSingle();

  if (!user || !user.is_active) {
    return {
      ok: false as const,
      status: 404,
      message: 'This account is no longer active or does not exist.',
    };
  }

  const check = verifyPasswordResetToken(token, user.password_hash as string);
  if (!check.valid) {
    return {
      ok: false as const,
      status: 400,
      message:
        check.reason === 'EXPIRED'
          ? 'This password reset link has expired. Please request a new one from the Login page.'
          : 'This password reset link has already been used or is invalid.',
    };
  }

  return {
    ok: true as const,
    user: {
      id: user.id as string,
      email: user.email as string,
      fullName: user.full_name as string,
    },
    purpose: check.payload.purpose,
  };
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token') || '';
  const result = await loadAndVerifyResetToken(token);
  if (!result.ok) {
    return jsonError(result.message, result.status, 'INVALID_RESET_TOKEN');
  }
  return NextResponse.json({
    valid: true,
    email: result.user.email,
    fullName: result.user.fullName,
    purpose: result.purpose,
  });
}

export async function POST(req: NextRequest) {
  if (!verifyCsrf(req)) {
    return jsonError('Invalid or missing CSRF token', 403, 'CSRF_INVALID');
  }

  const raw = await req.json().catch(() => ({}));
  const parsed = resetBodySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message || 'Password does not meet security requirements.',
      400,
      'VALIDATION_ERROR',
    );
  }

  const verified = await loadAndVerifyResetToken(parsed.data.token);
  if (!verified.ok) {
    return jsonError(verified.message, verified.status, 'INVALID_RESET_TOKEN');
  }

  const newHash = await bcrypt.hash(parsed.data.newPassword, serverConfig.bcryptRounds);
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('users')
    .update({ password_hash: newHash, updated_at: new Date().toISOString() })
    .eq('id', verified.user.id);

  if (error) {
    return jsonError('Failed to update password. Please try again.', 500, 'DB_ERROR');
  }

  await appendAuditLog({
    eventType: 'USER_UPDATED',
    actorUserId: verified.user.id,
    actorEmail: verified.user.email,
    fileName: verified.user.email,
    ipAddress: getClientIp(req),
    userAgent: req.headers.get('user-agent'),
    metadata: {
      action:
        verified.purpose === 'welcome'
          ? 'initial_password_set_via_welcome_link'
          : 'password_reset_via_forgot_link',
    },
  });

  return NextResponse.json({
    success: true,
    email: verified.user.email,
    redirectSeconds: 10,
    message: 'Your password has been updated successfully.',
  });
}
