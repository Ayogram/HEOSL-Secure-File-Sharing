import { NextRequest, NextResponse } from 'next/server';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp } from '@/lib/server/auth';
import { sha256Hex } from '@/lib/server/crypto';
import { getSupabaseAdmin, serverConfig } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  if (!token || token.length < 32) {
    return NextResponse.json({
      status: 'NOT_FOUND',
      message: 'This download link is invalid.',
    });
  }

  const tokenHash = sha256Hex(token);
  const supabase = getSupabaseAdmin();

  const { data: rec } = await supabase
    .from('recipients')
    .select(
      'id, email, failed_otp_attempts, locked_until, last_otp_sent_at, file:files(id, sanitized_name, size_bytes, expires_at, notify_recipients, sender_id, sender:users(email))',
    )
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!rec || !rec.file) {
    const { data: auditRows } = await supabase
      .from('audit_logs')
      .select('event_type')
      .contains('recipient_token_hashes', [tokenHash])
      .in('event_type', ['FILE_DELETED', 'FILE_EXPIRED_PURGED'])
      .order('created_at', { ascending: false })
      .limit(1);

    const latest = auditRows?.[0];
    if (latest?.event_type === 'FILE_DELETED') {
      return NextResponse.json({ status: 'DELETED', message: 'Deleted by owner' });
    }
    if (latest?.event_type === 'FILE_EXPIRED_PURGED') {
      return NextResponse.json({ status: 'EXPIRED', message: 'This file has expired' });
    }
    return NextResponse.json({
      status: 'NOT_FOUND',
      message: 'This download link is invalid or unavailable.',
    });
  }

  const file = Array.isArray(rec.file) ? rec.file[0] : rec.file;
  const sender = Array.isArray(file.sender) ? file.sender[0] : file.sender;
  const now = new Date();

  if (new Date(file.expires_at) <= now) {
    return NextResponse.json({ status: 'EXPIRED', message: 'This file has expired' });
  }

  if (rec.locked_until && new Date(rec.locked_until) > now) {
    const remainingSeconds = Math.ceil(
      (new Date(rec.locked_until).getTime() - now.getTime()) / 1000,
    );
    return NextResponse.json({
      status: 'LOCKED',
      message: 'Too many incorrect attempts. This link is temporarily locked.',
      lockedUntil: rec.locked_until,
      remainingSeconds,
    });
  }

  const accessedAtIso = now.toISOString();
  await Promise.all([
    supabase
      .from('recipients')
      .update({ last_accessed_at: accessedAtIso })
      .eq('id', rec.id),
    appendAuditLog({
      eventType: 'LINK_ACCESSED',
      fileId: file.id,
      fileName: file.sanitized_name,
      fileSizeBytes: Number(file.size_bytes),
      senderId: file.sender_id,
      senderEmail: sender?.email || null,
      recipientEmails: [rec.email],
      actorEmail: rec.email,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
      accessedAt: accessedAtIso,
    }),
  ]);

  const cooldownEnds = rec.last_otp_sent_at
    ? new Date(rec.last_otp_sent_at).getTime() + serverConfig.otpResendCooldownSeconds * 1000
    : 0;
  const resendCooldownRemaining =
    cooldownEnds > now.getTime() ? Math.ceil((cooldownEnds - now.getTime()) / 1000) : 0;

  return NextResponse.json({
    status: 'EMAIL_VERIFY_REQUIRED',
    notifyRecipients: Boolean(file.notify_recipients),
    expiresAt: file.expires_at,
    resendCooldownRemaining,
    attemptsRemaining: Math.max(0, serverConfig.otpMaxAttempts - (rec.failed_otp_attempts || 0)),
  });
}
