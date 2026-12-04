import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError } from '@/lib/server/auth';
import { getSupabaseAdmin } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const supabase = getSupabaseAdmin();
  const { data } = await supabase
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20000);

  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header =
    'Audit ID,Timestamp (UTC),Event Type,File ID,File Name,Size (Bytes),Owner,Recipients,Actor,Accessed At (UTC),Downloaded At (UTC),Deleted By,Uploaded At,Expires At,Deleted At,IP Address';
  const lines = (data || []).map((r) =>
    [
      r.id,
      r.created_at,
      r.event_type,
      r.file_id ?? '',
      r.file_name ?? '',
      r.file_size_bytes ?? '',
      r.sender_email ?? '',
      ((r.recipient_emails as string[]) || []).join('; '),
      r.actor_email ?? '',
      r.accessed_at ?? '',
      r.downloaded_at ?? '',
      r.deleted_by_email ?? '',
      r.file_uploaded_at ?? '',
      r.file_expires_at ?? '',
      r.file_deleted_at ?? '',
      r.ip_address ?? '',
    ]
      .map(esc)
      .join(','),
  );

  return new NextResponse([header, ...lines].join('\r\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="heosl-audit-logs-${new Date()
        .toISOString()
        .slice(0, 10)}.csv"`,
    },
  });
}
