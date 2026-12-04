import { getSupabaseAdmin } from './supabase';

export type AuditEventName =
  | 'FILE_UPLOADED'
  | 'LINK_ACCESSED'
  | 'EMAIL_VERIFIED'
  | 'OTP_SENT'
  | 'OTP_VERIFIED'
  | 'OTP_FAILED'
  | 'OTP_LOCKED'
  | 'FILE_DOWNLOADED'
  | 'FILE_DELETED'
  | 'FILE_EXPIRED_PURGED'
  | 'QUOTA_WARNING'
  | 'USER_CREATED'
  | 'USER_UPDATED'
  | 'USER_DISABLED'
  | 'USER_LOGIN'
  | 'USER_LOGOUT';

export interface AuditEntry {
  eventType: AuditEventName;
  fileId?: string | null;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  senderId?: string | null;
  senderEmail?: string | null;
  recipientEmails?: string[];
  recipientTokenHashes?: string[];
  actorUserId?: string | null;
  actorEmail?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  fileUploadedAt?: string | null;
  fileExpiresAt?: string | null;
  fileDeletedAt?: string | null;
  accessedAt?: string | null;
  downloadedAt?: string | null;
  deletedByEmail?: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Append-only permanent audit log writer.
 * Protected by PostgreSQL triggers in Supabase preventing UPDATE, DELETE, or TRUNCATE.
 */
export async function appendAuditLog(entry: AuditEntry): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('audit_logs').insert({
    event_type: entry.eventType,
    file_id: entry.fileId ?? null,
    file_name: entry.fileName ?? null,
    file_size_bytes: entry.fileSizeBytes ?? null,
    sender_id: entry.senderId ?? null,
    sender_email: entry.senderEmail?.toLowerCase() ?? null,
    recipient_emails: (entry.recipientEmails ?? []).map((e) => e.trim().toLowerCase()),
    recipient_token_hashes: entry.recipientTokenHashes ?? [],
    actor_user_id: entry.actorUserId ?? null,
    actor_email: entry.actorEmail?.toLowerCase() ?? null,
    ip_address: entry.ipAddress ?? null,
    user_agent: entry.userAgent?.slice(0, 512) ?? null,
    file_uploaded_at: entry.fileUploadedAt ?? null,
    file_expires_at: entry.fileExpiresAt ?? null,
    file_deleted_at: entry.fileDeletedAt ?? null,
    accessed_at: entry.accessedAt ?? null,
    downloaded_at: entry.downloadedAt ?? null,
    deleted_by_email: entry.deletedByEmail?.toLowerCase() ?? null,
    metadata: entry.metadata ?? null,
  });

  if (error) {
    console.error('Failed to append audit_logs entry:', error.message);
  }
}
