import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { appendAuditLog } from '@/lib/server/audit';
import { getClientIp, getSessionUser, jsonError, verifyCsrf } from '@/lib/server/auth';
import {
  generateSecureToken,
  generateSixDigitOtp,
  hashOtp,
  isAllowedArchiveFile,
  normalizeMimeType,
  sanitizeFileName,
  sha256Hex,
} from '@/lib/server/crypto';
import { sendDownloadLinkEmail } from '@/lib/server/mailer';
import { getPublicAppUrl, getSupabaseAdmin, serverConfig, STORAGE_BUCKET } from '@/lib/server/supabase';

export const runtime = 'nodejs';

const completeSchema = z.object({
  storageKey: z.string().regex(/^obj_[a-f0-9]{32}$/),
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
    const parsed = completeSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError('Invalid upload completion payload.', 400, 'VALIDATION_ERROR');
    }

    const input = parsed.data;
    const supabase = getSupabaseAdmin();

    if (!isAllowedArchiveFile(input.fileName)) {
      // Defense-in-depth: remove any unauthorized uploaded object from storage
      await supabase.storage.from(STORAGE_BUCKET).remove([input.storageKey]);
      return jsonError(
        'Only .zip and .rar archive files are allowed. Other file types (PNG, PDF, Word, etc.) are not permitted.',
        400,
        'INVALID_FILE_TYPE',
      );
    }

    const sanitizedName = sanitizeFileName(input.fileName);
    const mimeType = normalizeMimeType(input.fileName, input.mimeType);
    const uniqueRecipients = Array.from(
      new Set(input.recipientEmails.map((e) => e.trim().toLowerCase())),
    );
    const nowIso = new Date().toISOString();
    const otpExpiresAt = new Date(
      Date.now() + serverConfig.otpTtlMinutes * 60 * 1000,
    ).toISOString();

    const { data: fileRow, error: fileErr } = await supabase
      .from('files')
      .insert({
        sender_id: user.id,
        original_name: input.fileName.slice(0, 255),
        sanitized_name: sanitizedName,
        mime_type: mimeType,
        size_bytes: input.sizeBytes,
        storage_key: input.storageKey,
        note: input.note?.trim() || null,
        notify_recipients: input.notifyRecipients,
        expires_at: input.expiresAt,
      })
      .select('id, created_at')
      .single();

    if (fileErr || !fileRow) {
      return jsonError(
        `Failed to record file metadata: ${fileErr?.message || 'DB error'}`,
        500,
        'DB_ERROR',
      );
    }

    const publicUrl = getPublicAppUrl(req);
    const tokenHashes: string[] = [];
    const dispatchedLinks: Array<{ email: string; linkUrl: string; manualOtp: string | null }> = [];
    const mailWarnings: string[] = [];

    for (const email of uniqueRecipients) {
      const rawToken = generateSecureToken(48);
      const tokenHash = sha256Hex(rawToken);
      tokenHashes.push(tokenHash);
      const linkUrl = `${publicUrl}/d/${rawToken}`;

      const { data: recRow, error: recErr } = await supabase
        .from('recipients')
        .insert({
          file_id: fileRow.id,
          email,
          token_hash: tokenHash,
        })
        .select('id')
        .single();

      if (recErr || !recRow) continue;

      let manualOtp: string | null = null;
      if (!input.notifyRecipients) {
        // Manual sharing mode: generate OTP on owner's screen only (no recipient email sent)
        manualOtp = generateSixDigitOtp();
        const salt = crypto.randomBytes(16).toString('hex');
        const otpHash = hashOtp(manualOtp, salt);
        await supabase.from('otp_tokens').insert({
          recipient_id: recRow.id,
          otp_hash: otpHash,
          salt,
          expires_at: otpExpiresAt,
        });
      } else {
        // Notify mode: send Email 1 (Link ONLY — OTP drops after recipient verifies email!)
        try {
          await sendDownloadLinkEmail({
            to: email,
            senderName: user.fullName,
            senderEmail: user.email,
            fileName: sanitizedName,
            fileSizeBytes: input.sizeBytes,
            expiresAtIso: input.expiresAt,
            downloadPageUrl: linkUrl,
            note: input.note,
          });
        } catch (mailErr) {
          mailWarnings.push(
            `${email}: ${mailErr instanceof Error ? mailErr.message : 'SMTP error'}`,
          );
        }
      }

      dispatchedLinks.push({ email, linkUrl, manualOtp });
    }

    await appendAuditLog({
      eventType: 'FILE_UPLOADED',
      fileId: fileRow.id,
      fileName: sanitizedName,
      fileSizeBytes: input.sizeBytes,
      senderId: user.id,
      senderEmail: user.email,
      recipientEmails: uniqueRecipients,
      recipientTokenHashes: tokenHashes,
      actorUserId: user.id,
      actorEmail: user.email,
      ipAddress: getClientIp(req),
      userAgent: req.headers.get('user-agent'),
      fileUploadedAt: fileRow.created_at || nowIso,
      fileExpiresAt: input.expiresAt,
      metadata: {
        mimeType,
        notifyRecipients: input.notifyRecipients,
      },
    });

    return NextResponse.json({
      fileId: fileRow.id,
      fileName: sanitizedName,
      sizeBytes: input.sizeBytes,
      expiresAt: input.expiresAt,
      notifyRecipients: input.notifyRecipients,
      recipientCount: dispatchedLinks.length,
      dispatchedLinks,
      ...(mailWarnings.length > 0 ? { mailWarnings } : {}),
    });
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : 'Upload completion failed',
      500,
      'INTERNAL_ERROR',
    );
  }
}
