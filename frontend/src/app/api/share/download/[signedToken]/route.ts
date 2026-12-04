import { NextRequest, NextResponse } from 'next/server';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, jsonError } from '@/lib/server/auth';
import { verifySignedDownloadToken } from '@/lib/server/crypto';
import { getSupabaseAdmin, STORAGE_BUCKET } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ signedToken: string }> },
) {
  const { signedToken } = await context.params;
  const payload = verifySignedDownloadToken(signedToken);
  if (!payload) {
    return jsonError(
      'Download session expired or invalid. Please verify with a fresh OTP.',
      401,
      'SIGNED_URL_EXPIRED',
    );
  }

  const supabase = getSupabaseAdmin();
  const { data: file } = await supabase
    .from('files')
    .select('id, sanitized_name, size_bytes, storage_key, created_at, expires_at, sender_id, sender:users(email)')
    .eq('id', payload.fileId)
    .maybeSingle();

  if (!file) {
    return jsonError('Deleted by owner', 404, 'FILE_DELETED');
  }
  if (new Date(file.expires_at) <= new Date()) {
    return jsonError('This file has expired', 403, 'FILE_EXPIRED');
  }

  const { data: rec } = await supabase
    .from('recipients')
    .select('id, email, last_accessed_at, email_verified_at')
    .eq('id', payload.recipientId)
    .eq('file_id', file.id)
    .maybeSingle();

  if (!rec) {
    return jsonError('Download link is no longer active.', 404, 'NOT_FOUND');
  }

  const sender = Array.isArray(file.sender) ? file.sender[0] : file.sender;
  const downloadedAt = new Date().toISOString();
  const ipAddress = getClientIp(req);
  const userAgent = req.headers.get('user-agent')?.slice(0, 512) || null;

  const { data: signed, error: signErr } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(file.storage_key, 120, {
      download: file.sanitized_name,
    });

  if (signErr || !signed?.signedUrl) {
    return jsonError('Unable to generate download stream from storage.', 500, 'STORAGE_ERROR');
  }

  await Promise.all([
    supabase.from('download_logs').insert({
      file_id: file.id,
      recipient_id: rec.id,
      recipient_email: rec.email,
      ip_address: ipAddress,
      user_agent: userAgent,
      bytes_served: Number(file.size_bytes),
      downloaded_at: downloadedAt,
    }),
    appendAuditLog({
      eventType: 'FILE_DOWNLOADED',
      fileId: file.id,
      fileName: file.sanitized_name,
      fileSizeBytes: Number(file.size_bytes),
      senderId: file.sender_id,
      senderEmail: sender?.email || null,
      recipientEmails: [rec.email],
      actorEmail: rec.email,
      ipAddress,
      userAgent,
      fileUploadedAt: file.created_at,
      fileExpiresAt: file.expires_at,
      accessedAt: rec.last_accessed_at || rec.email_verified_at || downloadedAt,
      downloadedAt,
    }),
  ]);

  return NextResponse.redirect(signed.signedUrl, { status: 302 });
}
