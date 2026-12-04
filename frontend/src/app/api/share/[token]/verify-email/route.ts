import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, jsonError } from '@/lib/server/auth';
import { generateSixDigitOtp, hashOtp, maskEmail, sha256Hex } from '@/lib/server/crypto';
import { sendOtpAndSenderCopyEmails } from '@/lib/server/mailer';
import { getSupabaseAdmin, serverConfig } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const bodySchema = z.object({
  email: z.string().trim().email(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError('Please enter a valid email address.', 400, 'VALIDATION_ERROR');
  }

  const tokenHash = sha256Hex(token);
  const supabase = getSupabaseAdmin();

  const { data: rec } = await supabase
    .from('recipients')
    .select(
      'id, email, failed_otp_attempts, locked_until, file:files(id, sanitized_name, size_bytes, expires_at, notify_recipients, sender_id, sender:users(full_name, email))',
    )
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!rec || !rec.file) {
    return jsonError('This download link is no longer available.', 404, 'NOT_FOUND');
  }

  const file = Array.isArray(rec.file) ? rec.file[0] : rec.file;
  const sender = Array.isArray(file.sender) ? file.sender[0] : file.sender;
  const now = new Date();
  const nowIso = now.toISOString();

  if (new Date(file.expires_at) <= now) {
    return jsonError('This file has expired', 403, 'FILE_EXPIRED');
  }

  if (rec.locked_until && new Date(rec.locked_until) > now) {
    return jsonError('This link is temporarily locked due to failed attempts.', 423, 'LOCKED');
  }

  const submitted = parsed.data.email.toLowerCase();
  if (submitted !== String(rec.email).toLowerCase()) {
    const nextAttempts = (rec.failed_otp_attempts || 0) + 1;
    if (nextAttempts >= serverConfig.otpMaxAttempts) {
      const lockedUntil = new Date(
        now.getTime() + serverConfig.otpLockoutMinutes * 60 * 1000,
      ).toISOString();
      await supabase
        .from('recipients')
        .update({ failed_otp_attempts: 0, locked_until: lockedUntil })
        .eq('id', rec.id);
      await appendAuditLog({
        eventType: 'OTP_LOCKED',
        fileId: file.id,
        fileName: file.sanitized_name,
        senderId: file.sender_id,
        senderEmail: sender?.email || null,
        recipientEmails: [rec.email],
        actorEmail: submitted,
        ipAddress: getClientIp(req),
        userAgent: req.headers.get('user-agent'),
        accessedAt: nowIso,
      });
      return jsonError(
        `Maximum ${serverConfig.otpMaxAttempts} failed attempts reached. Link locked for ${serverConfig.otpLockoutMinutes} minutes.`,
        423,
        'LOCKED',
      );
    }

    await supabase
      .from('recipients')
      .update({ failed_otp_attempts: nextAttempts })
      .eq('id', rec.id);
    return jsonError(
      `This email address is not authorized for this file. ${
        serverConfig.otpMaxAttempts - nextAttempts
      } attempt(s) remaining.`,
      401,
      'EMAIL_MISMATCH',
    );
  }

  // Email verified! Check if an active OTP already exists
  const { data: activeOtps } = await supabase
    .from('otp_tokens')
    .select('id, expires_at')
    .eq('recipient_id', rec.id)
    .is('used_at', null)
    .is('invalidated_at', null)
    .order('created_at', { ascending: false })
    .limit(1);

  const hasValidOtp =
    activeOtps && activeOtps.length > 0 && new Date(activeOtps[0].expires_at) > now;
  let otpDispatched = false;

  if (file.notify_recipients && !hasValidOtp) {
    const otpCode = generateSixDigitOtp();
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashOtp(otpCode, salt);
    const otpExpiresAt = new Date(now.getTime() + serverConfig.otpTtlMinutes * 60 * 1000).toISOString();

    await supabase.from('otp_tokens').insert({
      recipient_id: rec.id,
      otp_hash: otpHash,
      salt,
      expires_at: otpExpiresAt,
    });

    await supabase
      .from('recipients')
      .update({
        email_verified_at: nowIso,
        last_accessed_at: nowIso,
        failed_otp_attempts: 0,
        last_otp_sent_at: nowIso,
      })
      .eq('id', rec.id);

    await sendOtpAndSenderCopyEmails({
      recipientEmail: rec.email,
      senderName: sender?.full_name || 'HEOSL User',
      senderEmail: sender?.email || '',
      fileName: file.sanitized_name,
      otpCode,
      otpTtlMinutes: serverConfig.otpTtlMinutes,
    });

    await appendAuditLog({
      eventType: 'OTP_SENT',
      fileId: file.id,
      fileName: file.sanitized_name,
      fileSizeBytes: Number(file.size_bytes),
      senderId: file.sender_id,
      senderEmail: sender?.email || null,
      recipientEmails: [rec.email],
      actorEmail: rec.email,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
      accessedAt: nowIso,
    });

    otpDispatched = true;
  } else {
    await supabase
      .from('recipients')
      .update({
        email_verified_at: nowIso,
        last_accessed_at: nowIso,
        failed_otp_attempts: 0,
      })
      .eq('id', rec.id);
  }

  await appendAuditLog({
    eventType: 'EMAIL_VERIFIED',
    fileId: file.id,
    fileName: file.sanitized_name,
    fileSizeBytes: Number(file.size_bytes),
    senderId: file.sender_id,
    senderEmail: sender?.email || null,
    recipientEmails: [rec.email],
    actorEmail: rec.email,
    ipAddress: getClientIp(req),
    userAgent: req.headers.get('user-agent'),
    accessedAt: nowIso,
  });

  return NextResponse.json({
    verified: true,
    maskedEmail: maskEmail(rec.email),
    otpDispatched,
    cooldownSeconds: otpDispatched ? serverConfig.otpResendCooldownSeconds : 0,
    message: otpDispatched
      ? 'Email verified! Your 6-digit OTP has been sent to your email.'
      : 'Email verified! Enter your 6-digit OTP to unlock the file.',
  });
}
