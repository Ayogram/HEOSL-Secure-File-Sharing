import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, jsonError } from '@/lib/server/auth';
import { generateSixDigitOtp, hashOtp, sha256Hex } from '@/lib/server/crypto';
import { sendOtpAndSenderCopyEmails } from '@/lib/server/mailer';
import { getSupabaseAdmin, serverConfig } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const tokenHash = sha256Hex(token);
  const supabase = getSupabaseAdmin();

  const { data: rec } = await supabase
    .from('recipients')
    .select(
      'id, email, email_verified_at, locked_until, last_otp_sent_at, file:files(id, sanitized_name, expires_at, sender_id, sender:users(full_name, email))',
    )
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!rec || !rec.file) {
    return jsonError('Download link is no longer available.', 404, 'NOT_FOUND');
  }

  const file = Array.isArray(rec.file) ? rec.file[0] : rec.file;
  const sender = Array.isArray(file.sender) ? file.sender[0] : file.sender;
  const now = new Date();
  const nowIso = now.toISOString();

  if (new Date(file.expires_at) <= now) {
    return jsonError('This file has expired', 403, 'FILE_EXPIRED');
  }
  if (!rec.email_verified_at) {
    return jsonError('Please verify your email address first.', 403, 'EMAIL_NOT_VERIFIED');
  }
  if (rec.locked_until && new Date(rec.locked_until) > now) {
    return jsonError('Link is currently locked due to failed attempts.', 423, 'LOCKED');
  }

  if (rec.last_otp_sent_at) {
    const elapsed = (now.getTime() - new Date(rec.last_otp_sent_at).getTime()) / 1000;
    if (elapsed < serverConfig.otpResendCooldownSeconds) {
      const wait = Math.ceil(serverConfig.otpResendCooldownSeconds - elapsed);
      return jsonError(`Please wait ${wait} seconds before requesting a new OTP.`, 429, 'RATE_LIMITED');
    }
  }

  const newOtp = generateSixDigitOtp();
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashOtp(newOtp, salt);
  const otpExpiresAt = new Date(now.getTime() + serverConfig.otpTtlMinutes * 60 * 1000).toISOString();

  await supabase
    .from('otp_tokens')
    .update({ invalidated_at: nowIso })
    .eq('recipient_id', rec.id)
    .is('used_at', null)
    .is('invalidated_at', null);

  await supabase.from('otp_tokens').insert({
    recipient_id: rec.id,
    otp_hash: otpHash,
    salt,
    expires_at: otpExpiresAt,
  });

  await supabase.from('recipients').update({ last_otp_sent_at: nowIso }).eq('id', rec.id);

  await sendOtpAndSenderCopyEmails({
    recipientEmail: rec.email,
    senderName: sender?.full_name || 'HEOSL User',
    senderEmail: sender?.email || '',
    fileName: file.sanitized_name,
    otpCode: newOtp,
    otpTtlMinutes: serverConfig.otpTtlMinutes,
    isResend: true,
  });

  await appendAuditLog({
    eventType: 'OTP_SENT',
    fileId: file.id,
    fileName: file.sanitized_name,
    senderId: file.sender_id,
    senderEmail: sender?.email || null,
    recipientEmails: [rec.email],
    actorEmail: rec.email,
    ipAddress: getClientIp(req),
    userAgent: req.headers.get('user-agent'),
    accessedAt: nowIso,
    metadata: { channel: 'resend_otp' },
  });

  return NextResponse.json({
    sent: true,
    cooldownSeconds: serverConfig.otpResendCooldownSeconds,
    message: 'A new 6-digit OTP has been sent to your email.',
  });
}
