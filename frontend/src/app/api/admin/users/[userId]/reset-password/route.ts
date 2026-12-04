import bcrypt from 'bcryptjs';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, getSessionUser, jsonError, verifyCsrf } from '@/lib/server/auth';
import { getSupabaseAdmin, serverConfig } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const resetSchema = z.object({
  newPassword: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(128)
    .regex(/[A-Z]/, 'Must include uppercase letter')
    .regex(/[a-z]/, 'Must include lowercase letter')
    .regex(/[0-9]/, 'Must include a number'),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ userId: string }> },
) {
  if (!verifyCsrf(req)) return jsonError('Invalid CSRF token', 403, 'CSRF_INVALID');
  const actor = await getSessionUser(req);
  if (!actor) return jsonError('Authentication required', 401, 'UNAUTHORIZED');
  if (actor.role !== 'ADMIN') return jsonError('Admin access required', 403, 'FORBIDDEN');

  const { userId } = await context.params;
  const raw = await req.json().catch(() => ({}));
  const parsed = resetSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message || 'Invalid password', 400, 'VALIDATION_ERROR');
  }

  const supabase = getSupabaseAdmin();
  const hash = await bcrypt.hash(parsed.data.newPassword, serverConfig.bcryptRounds);
  const { data: updated } = await supabase
    .from('users')
    .update({ password_hash: hash, updated_at: new Date().toISOString() })
    .eq('id', userId)
    .select('id, email')
    .maybeSingle();

  if (!updated) return jsonError('User not found', 404, 'NOT_FOUND');

  await appendAuditLog({
    eventType: 'USER_UPDATED',
    actorUserId: actor.id,
    actorEmail: actor.email,
    fileName: updated.email,
    ipAddress: getClientIp(req),
    userAgent: req.headers.get('user-agent'),
    metadata: { action: 'admin_password_reset', targetUserId: updated.id },
  });

  return NextResponse.json({ success: true });
}
