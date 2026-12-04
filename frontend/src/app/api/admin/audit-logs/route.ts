import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser, jsonError } from '@/lib/server/auth';
import { getSupabaseAdmin } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const sp = req.nextUrl.searchParams;
  const search = (sp.get('search') || '').trim().toLowerCase();
  const eventType = sp.get('eventType') || 'ALL';
  const from = sp.get('from');
  const to = sp.get('to');
  const page = Math.max(1, Number(sp.get('page') || 1));
  const pageSize = Math.min(100, Math.max(1, Number(sp.get('pageSize') || 25)));

  const supabase = getSupabaseAdmin();
  let query = supabase
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(2000);

  if (eventType && eventType !== 'ALL') {
    query = query.eq('event_type', eventType);
  }
  if (from) {
    const d = new Date(from);
    if (!Number.isNaN(d.getTime())) query = query.gte('created_at', d.toISOString());
  }
  if (to) {
    const d = new Date(to);
    if (!Number.isNaN(d.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(to.trim())) d.setUTCHours(23, 59, 59, 999);
      query = query.lte('created_at', d.toISOString());
    }
  }

  const { data } = await query;
  let rows = data || [];
  if (search) {
    rows = rows.filter(
      (r) =>
        String(r.file_name || '').toLowerCase().includes(search) ||
        String(r.sender_email || '').toLowerCase().includes(search) ||
        String(r.actor_email || '').toLowerCase().includes(search) ||
        String(r.ip_address || '').toLowerCase().includes(search) ||
        ((r.recipient_emails as string[]) || []).some((e) => e.toLowerCase().includes(search)),
    );
  }

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const slice = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

  return NextResponse.json({
    items: slice.map((r) => ({
      id: String(r.id),
      eventType: r.event_type,
      fileId: r.file_id,
      fileName: r.file_name,
      fileSizeBytes: r.file_size_bytes !== null ? Number(r.file_size_bytes) : null,
      senderEmail: r.sender_email,
      recipientEmails: r.recipient_emails || [],
      actorEmail: r.actor_email,
      deletedByEmail: r.deleted_by_email,
      ipAddress: r.ip_address,
      fileUploadedAt: r.file_uploaded_at,
      fileExpiresAt: r.file_expires_at,
      fileDeletedAt: r.file_deleted_at,
      accessedAt: r.accessed_at,
      downloadedAt: r.downloaded_at,
      createdAt: r.created_at,
    })),
    total,
    page: safePage,
    pageSize,
    totalPages,
  });
}
