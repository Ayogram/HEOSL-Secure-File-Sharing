import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, getSessionUser, jsonError, verifyCsrf } from '@/lib/server/auth';
import { getSupabaseAdmin } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const updateSchema = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  role: z.enum(['ADMIN', 'USER']).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ userId: string }> },
) {
  if (!verifyCsrf(req)) return jsonError('Invalid CSRF token', 403, 'CSRF_INVALID');
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const { userId } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = updateSchema.safeParse(raw);
  if (!parsed.success) return jsonError('Invalid update payload', 400, 'VALIDATION_ERROR');

  if (userId === actor.id && parsed.data.isActive === false) {
    return jsonError('You cannot disable your own administrator account.', 400, 'BAD_REQUEST');
  }

  const supabase = getSupabaseAdmin();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.fullName !== undefined) patch.full_name = parsed.data.fullName;
  if (parsed.data.role !== undefined) patch.role = parsed.data.role;
  if (parsed.data.isActive !== undefined) patch.is_active = parsed.data.isActive;

  const { data: updated, error } = await supabase
    .from('users')
    .update(patch)
    .eq('id', userId)
    .select('id, email, full_name, role, is_active, last_login_at, created_at')
    .maybeSingle();

  if (error || !updated) return jsonError('User not found', 404, 'NOT_FOUND');

  await appendAuditLog({
    eventType: parsed.data.isActive === false ? 'USER_DISABLED' : 'USER_UPDATED',
    actorUserId: actor.id,
    actorEmail: actor.email,
    fileName: updated.email,
    ipAddress: getClientIp(req),
    userAgent: req.headers.get('user-agent'),
    metadata: { targetUserId: updated.id, changes: parsed.data },
  });

  return NextResponse.json({
    user: {
      id: updated.id,
      email: updated.email,
      fullName: updated.full_name,
      role: updated.role,
      isActive: updated.is_active,
      lastLoginAt: updated.last_login_at,
      createdAt: updated.created_at,
    },
  });
}
