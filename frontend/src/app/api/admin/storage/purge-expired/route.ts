import { NextRequest, NextResponse } from 'next/server';
import { appendAuditLog } from '@/lib/server/audit';
import { getSessionUser, jsonError, verifyCsrf } from '@/lib/server/auth';
import { getSupabaseAdmin, STORAGE_BUCKET } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (!verifyCsrf(req)) return jsonError('Invalid CSRF token', 403, 'CSRF_INVALID');
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();

  const { data: expired } = await supabase
    .from('files')
    .select(
      'id, sender_id, sanitized_name, size_bytes, storage_key, created_at, expires_at, sender:users(email), recipients(email, token_hash)',
    )
    .lte('expires_at', nowIso)
    .limit(500);

  let purgedCount = 0;
  let freedBytes = 0;

  for (const file of expired || []) {
    const sender = Array.isArray(file.sender) ? file.sender[0] : file.sender;
    const recipients = (file.recipients || []) as Array<{ email: string; token_hash: string }>;

    const { error: storageErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove([file.storage_key]);
    if (storageErr) {
      console.warn('[HEOSL Purge] Storage remove warning:', storageErr.message);
    }

    const { error: deleteErr } = await supabase.from('files').delete().eq('id', file.id);
    if (deleteErr) {
      console.error('[HEOSL Purge] Failed deleting expired file row:', file.id, deleteErr.message);
      continue;
    }

    await appendAuditLog({
      eventType: 'FILE_EXPIRED_PURGED',
      fileId: file.id,
      fileName: file.sanitized_name,
      fileSizeBytes: Number(file.size_bytes),
      senderId: file.sender_id,
      senderEmail: sender?.email || null,
      recipientEmails: recipients.map((r) => r.email),
      recipientTokenHashes: recipients.map((r) => r.token_hash),
      actorEmail: 'system-expiry-cleanup@heosl.local',
      deletedByEmail: 'system-expiry-cleanup@heosl.local',
      fileUploadedAt: file.created_at,
      fileExpiresAt: file.expires_at,
      fileDeletedAt: nowIso,
    });

    purgedCount += 1;
    freedBytes += Number(file.size_bytes || 0);
  }

  return NextResponse.json({ purgedCount, freedBytes, staleSessionsCleaned: 0 });
}
