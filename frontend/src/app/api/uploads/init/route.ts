import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser, jsonError, verifyCsrf } from '@/lib/server/auth';
import { isAllowedArchiveFile, normalizeMimeType, sanitizeFileName } from '@/lib/server/crypto';
import { getSupabaseAdmin, serverConfig, STORAGE_BUCKET } from '@/lib/server/supabase';
import { getStorageSnapshot } from '@/lib/server/timeline';

export const runtime = 'nodejs';

const initSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  sizeBytes: z.coerce.number().int().positive(),
  mimeType: z.string().trim().max(160).optional().default(''),
  recipientEmails: z.array(z.string().trim().email().max(255)).min(1).max(50),
  expiresAt: z.string().datetime(),
  note: z.string().trim().max(2000).optional().nullable(),
  notifyRecipients: z.boolean().optional().default(true),
});

export async function POST(req: NextRequest) {
  if (!verifyCsrf(req)) return jsonError('Invalid CSRF token', 403, 'CSRF_INVALID');
  const user = await getSessionUser(req);
  if (!user) return jsonError('Authentication required', 401, 'UNAUTHORIZED');

  try {
    const body = await req.json();
    const parsed = initSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError('Invalid upload parameters.', 400, 'VALIDATION_ERROR');
    }

    const input = parsed.data;
    if (!isAllowedArchiveFile(input.fileName)) {
      return jsonError(
        'Only .zip and .rar archive files are allowed. Other file types (PNG, PDF, Word, etc.) are not permitted.',
        400,
        'INVALID_FILE_TYPE',
      );
    }

    const expiresAt = new Date(input.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now() + 60_000) {
      return jsonError('Expiry date/time must be in the future.', 400, 'INVALID_EXPIRY');
    }

    if (input.sizeBytes > serverConfig.maxFileSizeBytes) {
      return jsonError(
        `File exceeds the configured single-file limit (${Math.round(
          serverConfig.maxFileSizeBytes / (1024 * 1024),
        )} MB).`,
        400,
        'MAX_FILE_SIZE_EXCEEDED',
      );
    }

    const quota = await getStorageSnapshot();
    if (quota.usedBytes + input.sizeBytes > quota.quotaBytes) {
      return jsonError(
        'Organization storage quota is full. New uploads are blocked until space is freed.',
        507,
        'STORAGE_QUOTA_EXCEEDED',
      );
    }

    const sanitizedName = sanitizeFileName(input.fileName);
    const mimeType = normalizeMimeType(input.fileName, input.mimeType);
    // Random UUID object key — never original filename
    const storageKey = `obj_${crypto.randomUUID().replace(/-/g, '')}`;

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUploadUrl(storageKey);

    if (error || !data) {
      return jsonError(
        `Failed to prepare storage upload: ${error?.message || 'Unknown error'}`,
        500,
        'STORAGE_INIT_ERROR',
      );
    }

    return NextResponse.json(
      {
        mode: 'supabase_signed',
        storageKey,
        sanitizedName,
        mimeType,
        signedUploadUrl: data.signedUrl,
        uploadToken: data.token,
        maxFileSizeBytes: serverConfig.maxFileSizeBytes,
      },
      { status: 201 },
    );
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Init failed', 500, 'INTERNAL_ERROR');
  }
}
