import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, jsonError, verifyCsrf } from '@/lib/server/auth';
import { createPasswordResetToken } from '@/lib/server/crypto';
import { sendForgotPasswordEmail } from '@/lib/server/mailer';
import { getPublicAppUrl, getSupabaseAdmin } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const forgotSchema = z.object({
  email: z.string().trim().email('Please enter a valid work email address').max(255),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrf(req)) {
    return jsonError('Invalid or missing CSRF token', 403, 'CSRF_INVALID');
  }

  try {
    const raw = await req.json().catch(() => ({}));
    const parsed = forgotSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError(
        parsed.error.issues[0]?.message || 'Please enter a valid email address.',
        400,
        'VALIDATION_ERROR',
      );
    }

    const email = parsed.data.email.toLowerCase();
    const supabase = getSupabaseAdmin();

    // Only registered, active users are allowed to receive a password reset email
    const { data: user } = await supabase
      .from('users')
      .select('id, email, full_name, password_hash, is_active')
      .ilike('email', email)
      .maybeSingle();

    if (!user) {
      return jsonError(
        'No registered account was found for that email address. Only registered users can reset their password.',
        404,
        'USER_NOT_REGISTERED',
      );
    }

    if (!user.is_active) {
      return jsonError(
        'This account is currently disabled. Please contact your HEOSL Administrator.',
        403,
        'ACCOUNT_DISABLED',
      );
    }

    const resetToken = createPasswordResetToken({
      userId: user.id as string,
      email: user.email as string,
      currentPasswordHash: user.password_hash as string,
      purpose: 'forgot',
      ttlMinutes: 30,
    });

    const appUrl = getPublicAppUrl(req);
    const resetUrl = `${appUrl}/reset-password/${resetToken}`;

    await sendForgotPasswordEmail({
      to: user.email as string,
      fullName: user.full_name as string,
      resetUrl,
    });

    await appendAuditLog({
      eventType: 'USER_UPDATED',
      actorUserId: user.id as string,
      actorEmail: user.email as string,
      fileName: user.email as string,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
      metadata: { action: 'forgot_password_email_sent' },
    });

    return NextResponse.json({
      sent: true,
      message: `A password reset link has been sent to ${user.email}. Please check your inbox.`,
    });
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : 'Unable to send password reset email.',
      500,
      'INTERNAL_ERROR',
    );
  }
}
