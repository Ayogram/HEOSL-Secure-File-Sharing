import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, jsonError } from '@/lib/server/auth';
import {
  createSignedDownloadToken,
  hashOtp,
  sha256Hex,
  timingSafeEqualStr,
} from '@/lib/server/crypto';
import { getSupabaseAdmin, serverConfig } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const otpSchema = z.object({
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit number'),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = otpSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError('Please enter a valid 6-digit numeric OTP.', 400, 'INVALID_OTP_FORMAT');
  }

  const tokenHash = sha256Hex(token);
  const supabase = getSupabaseAdmin();

  const { data: rec } = await supabase
    .from('recipients')
    .select(
      'id, email, email_verified_at, last_accessed_at, failed_otp_attempts, locked_until, file:files(id, sanitized_name, size_bytes, mime_type, note, created_at, expires_at, sender_id, sender:users(full_name, email))',
    )
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!rec || !rec.file) {
    return jsonError('Deleted by owner', 403, 'FILE_DELETED');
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
    return jsonError('Link is temporarily locked due to failed attempts.', 423, 'LOCKED');
  }

  const { data: otps } = await supabase
    .from('otp_tokens')
    .select('id, otp_hash, salt, expires_at, used_at')
    .eq('recipient_id', rec.id)
    .is('invalidated_at', null)
    .order('created_at', { ascending: false })
    .limit(1);

  const latestOtp = otps?.[0];
  if (!latestOtp) {
    return jsonError('No active OTP found. Click "Resend OTP" for a new code.', 401, 'OTP_MISSING');
  }
  if (latestOtp.used_at) {
    return jsonError('This OTP has already been used. Click "Resend OTP".', 401, 'OTP_ALREADY_USED');
  }
  if (new Date(latestOtp.expires_at) <= now) {
    return jsonError('This OTP has expired (10-minute window). Click "Resend OTP".', 401, 'OTP_EXPIRED');
  }

  const candidateHash = hashOtp(parsed.data.otp, latestOtp.salt);
  if (!timingSafeEqualStr(candidateHash, latestOtp.otp_hash)) {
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
        actorEmail: rec.email,
        ipAddress: getClientIp(req),
        userAgent: req.headers.get('user-agent'),
        accessedAt: rec.last_accessed_at || nowIso,
      });
      return jsonError(
        `Maximum ${serverConfig.otpMaxAttempts} incorrect attempts reached. Link locked for ${serverConfig.otpLockoutMinutes} minutes.`,
        423,
        'LOCKED',
      );
    }

    await supabase
      .from('recipients')
      .update({ failed_otp_attempts: nextAttempts })
      .eq('id', rec.id);
    await appendAuditLog({
      eventType: 'OTP_FAILED',
      fileId: file.id,
      fileName: file.sanitized_name,
      senderId: file.sender_id,
      senderEmail: sender?.email || null,
      recipientEmails: [rec.email],
      actorEmail: rec.email,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
      accessedAt: rec.last_accessed_at || nowIso,
    });
    const rem = serverConfig.otpMaxAttempts - nextAttempts;
    return jsonError(`Incorrect OTP code. ${rem} attempt${rem === 1 ? '' : 's'} remaining.`, 401, 'OTP_INVALID');
  }

  await Promise.all([
    supabase.from('otp_tokens').update({ used_at: nowIso }).eq('id', latestOtp.id),
    supabase
      .from('recipients')
      .update({ failed_otp_attempts: 0, locked_until: null })
      .eq('id', rec.id),
    appendAuditLog({
      eventType: 'OTP_VERIFIED',
      fileId: file.id,
      fileName: file.sanitized_name,
      fileSizeBytes: Number(file.size_bytes),
      senderId: file.sender_id,
      senderEmail: sender?.email || null,
      recipientEmails: [rec.email],
      actorEmail: rec.email,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
      accessedAt: rec.last_accessed_at || nowIso,
    }),
  ]);

  const signed = createSignedDownloadToken({
    fileId: file.id,
    recipientId: rec.id,
    recipientEmail: rec.email,
  });

  return NextResponse.json({
    unlocked: true,
    file: {
      id: file.id,
      name: file.sanitized_name,
      sizeBytes: Number(file.size_bytes),
      mimeType: file.mime_type,
      senderName: sender?.full_name || 'HEOSL User',
      senderEmail: sender?.email || '',
      note: file.note,
      uploadedAt: file.created_at,
      expiresAt: file.expires_at,
    },
    downloadUrl: `/api/share/download/${signed.token}`,
    signedUrlExpiresInSeconds: signed.expiresInSeconds,
  });
}
