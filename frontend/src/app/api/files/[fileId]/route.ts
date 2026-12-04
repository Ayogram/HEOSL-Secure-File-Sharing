import { NextRequest, NextResponse } from 'next/server';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, getSessionUser, jsonError, verifyCsrf } from '@/lib/server/auth';
import { getSupabaseAdmin, STORAGE_BUCKET } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ fileId: string }> },
) {
  if (!verifyCsrf(req)) return jsonError('Invalid CSRF token', 403, 'CSRF_INVALID');
  const user = await getSessionUser(req);
  if (!user) return jsonError('Authentication required', 401, 'UNAUTHORIZED');

  const { fileId } = await context.params;
  const supabase = getSupabaseAdmin();

  const { data: file } = await supabase
    .from('files')
    .select(
      'id, sender_id, sanitized_name, size_bytes, storage_key, created_at, expires_at, recipients(email, token_hash)',
    )
    .eq('id', fileId)
    .maybeSingle();

  if (!file) {
    return jsonError('File not found or already deleted.', 404, 'FILE_NOT_FOUND');
  }

  // Strictly ONLY the original file owner can delete their file
  if (file.sender_id !== user.id) {
    return jsonError(
      'Only the file owner is permitted to delete this file.',
      403,
      'SENDER_ONLY_DELETE',
    );
  }

  const recipients = (file.recipients || []) as Array<{ email: string; token_hash: string }>;
  const deletedAt = new Date().toISOString();

  // 1. Delete binary from Supabase Storage
  const { error: storageErr } = await supabase.storage
    .from(STORAGE_BUCKET)
    .remove([file.storage_key]);
  if (storageErr) {
    console.warn('[HEOSL Delete] Storage remove warning:', storageErr.message);
  }

  // 2. Hard-delete from public.files table (cascades to recipients, otp_tokens & download_logs)
  const { error: deleteErr } = await supabase.from('files').delete().eq('id', file.id);
  if (deleteErr) {
    return jsonError(
      `Failed to delete file record from database: ${deleteErr.message}`,
      500,
      'DB_DELETE_ERROR',
    );
  }

  // 3. Permanently record FILE_DELETED in append-only audit_logs (retains filename & text metadata forever)
  await appendAuditLog({
    eventType: 'FILE_DELETED',
    fileId: file.id,
    fileName: file.sanitized_name,
    fileSizeBytes: Number(file.size_bytes),
    senderId: file.sender_id,
    senderEmail: user.email,
    recipientEmails: recipients.map((r) => r.email),
    recipientTokenHashes: recipients.map((r) => r.token_hash),
    actorUserId: user.id,
    actorEmail: user.email,
    ipAddress: getClientIp(req),
    userAgent: req.headers.get('user-agent'),
    fileUploadedAt: file.created_at,
    fileExpiresAt: file.expires_at,
    fileDeletedAt: deletedAt,
    deletedByEmail: user.email,
    metadata: { reason: 'deleted_by_owner' },
  });

  return NextResponse.json({
    deleted: true,
    fileId: file.id,
    fileName: file.sanitized_name,
    deletedAt,
  });
}
