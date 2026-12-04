import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import { AuditEventType, ScanStatus, StorageDriver, UploadSessionStatus } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import {
  enqueueClamAvScan,
  enqueueTwoEmailDelivery,
  type TwoEmailBundleJob,
} from '../../queues/queues';
import { getStorageProvider } from '../../storage';
import {
  generateSecureToken,
  generateSixDigitOtp,
  hashOtp,
  isAllowedArchiveFile,
  sanitizeFileName,
  sha256Hex,
} from '../../utils/crypto';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import { auditService } from '../audit/audit.service';
import { quotaService } from '../storage/quota.service';

export const initUploadSchema = z.object({
  fileName: z.string().trim().min(1, 'File name is required').max(255),
  sizeBytes: z.coerce.number().int().positive('File must not be empty'),
  mimeType: z.string().trim().max(160).optional().default('application/octet-stream'),
  recipientEmails: z
    .array(z.string().trim().email('Invalid recipient email format').max(255))
    .min(1, 'At least one recipient email is required')
    .max(50, 'Maximum 50 recipients per transfer'),
  expiresAt: z.string().datetime('Valid expiry date/time (ISO-8601) is required'),
  note: z.string().trim().max(2000).optional().nullable(),
  notifyRecipients: z.boolean().optional().default(true),
});

function normalizeMimeType(fileName: string, rawMime?: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.rar')) return 'application/vnd.rar';
  if (rawMime && rawMime.trim()) return rawMime.trim().slice(0, 160);
  return 'application/octet-stream';
}

export type InitUploadInput = z.infer<typeof initUploadSchema>;

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export const uploadsService = {
  async initSession(senderId: string, input: InitUploadInput) {
    if (!isAllowedArchiveFile(input.fileName)) {
      throw new BadRequestError(
        'Only .zip and .rar archive files are allowed. Other file types (PNG, PDF, Word, etc.) are not permitted.',
        'INVALID_FILE_TYPE',
      );
    }

    const expiresAt = new Date(input.expiresAt);
    const now = new Date();
    const minExpiry = new Date(now.getTime() + 5 * 60 * 1000);
    const maxExpiry = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= minExpiry) {
      throw new BadRequestError('Expiry date/time must be at least 5 minutes in the future.');
    }
    if (expiresAt > maxExpiry) {
      throw new BadRequestError('Expiry date/time cannot exceed 365 days from now.');
    }

    // Enforce 1.5 GiB file limit and 300 GiB storage quota upfront
    await quotaService.assertCanUpload(input.sizeBytes);

    // Deduplicate and normalize recipient emails
    const uniqueRecipients = Array.from(
      new Set(input.recipientEmails.map((e) => e.trim().toLowerCase())),
    );
    const sanitizedName = sanitizeFileName(input.fileName);

    const session = await prisma.uploadSession.create({
      data: {
        senderId,
        originalName: input.fileName.slice(0, 255),
        sanitizedName,
        mimeType: normalizeMimeType(input.fileName, input.mimeType),
        expectedSizeBytes: BigInt(input.sizeBytes),
        recipientEmails: uniqueRecipients,
        note: input.note?.trim() || null,
        notifyRecipients: input.notifyRecipients ?? true,
        expiresAt,
        status: UploadSessionStatus.UPLOADING,
      },
    });

    return {
      sessionId: session.id,
      sanitizedName: session.sanitizedName,
      tusEndpoint: '/api/uploads/tus',
      maxFileSizeBytes: env.MAX_FILE_SIZE_BYTES,
      chunkSizeBytes: env.TUS_CHUNK_SIZE_BYTES,
    };
  },

  async finalizeTusUpload(
    sessionId: string,
    tusFilePath: string,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const session = await prisma.uploadSession.findUnique({
      where: { id: sessionId },
      include: { sender: true },
    });

    if (!session) {
      await fsp.unlink(tusFilePath).catch(() => undefined);
      throw new NotFoundError('Upload session not found');
    }

    if (session.status === UploadSessionStatus.COMPLETED) {
      return null;
    }

    if (!isAllowedArchiveFile(session.originalName)) {
      await fsp.unlink(tusFilePath).catch(() => undefined);
      await prisma.uploadSession.update({
        where: { id: session.id },
        data: { status: UploadSessionStatus.ABORTED },
      });
      throw new BadRequestError(
        'Only .zip and .rar archive files are allowed. Other file types (PNG, PDF, Word, etc.) are not permitted.',
        'INVALID_FILE_TYPE',
      );
    }

    const stat = await fsp.stat(tusFilePath);
    if (stat.size > env.MAX_FILE_SIZE_BYTES) {
      await fsp.unlink(tusFilePath).catch(() => undefined);
      await prisma.uploadSession.update({
        where: { id: session.id },
        data: { status: UploadSessionStatus.ABORTED },
      });
      throw new BadRequestError('Uploaded file exceeds maximum allowed size of 1.5 GB');
    }

    // Stream-hash file on disk without buffering into RAM
    const sha256Checksum = await computeFileSha256(tusFilePath);

    // Store under random unguessable object ID — NEVER original filename
    const storageKey = `obj_${crypto.randomUUID().replace(/-/g, '')}`;
    const storage = getStorageProvider();
    const { sizeBytes } = await storage.putFromFilePath(
      tusFilePath,
      storageKey,
      session.mimeType,
    );

    // Clean up tus metadata sidecar if present
    await fsp.unlink(`${tusFilePath}.json`).catch(() => undefined);

    const now = new Date();
    const otpExpiresAt = new Date(now.getTime() + env.OTP_TTL_MINUTES * 60 * 1000);
    const scanStatus = env.CLAMAV_ENABLED ? ScanStatus.PENDING : ScanStatus.SKIPPED;

    // In notifyRecipients=true mode, Email 1 (Link) goes out now and OTP drops ONLY after recipient verifies email.
    // In manual mode (notifyRecipients=false), generate a manual OTP for the owner's screen only (no recipient email).
    const preparedRecipients = session.recipientEmails.map((email) => {
      const rawToken = generateSecureToken(48); // 64 URL-safe chars
      const tokenHash = sha256Hex(rawToken);
      const otpCode = session.notifyRecipients ? '' : generateSixDigitOtp();
      const salt = otpCode ? crypto.randomBytes(16).toString('hex') : '';
      const otpHash = otpCode ? hashOtp(otpCode, salt, env.OTP_HMAC_SECRET) : '';
      return { email, rawToken, tokenHash, otpCode, salt, otpHash };
    });

    const createdFile = await prisma.$transaction(async (tx) => {
      const file = await tx.file.create({
        data: {
          senderId: session.senderId,
          originalName: session.originalName,
          sanitizedName: session.sanitizedName,
          mimeType: session.mimeType,
          sizeBytes: BigInt(sizeBytes),
          storageKey,
          storageDriver:
            storage.driverName === 'MINIO' ? StorageDriver.MINIO : StorageDriver.LOCAL,
          sha256Checksum,
          note: session.note,
          notifyRecipients: session.notifyRecipients,
          scanStatus,
          expiresAt: session.expiresAt,
        },
      });

      const recipientRecords: Array<{ id: string; email: string; rawToken: string; otpCode: string }> = [];

      for (const r of preparedRecipients) {
        const recipient = await tx.recipient.create({
          data: {
            fileId: file.id,
            email: r.email,
            tokenHash: r.tokenHash,
            lastOtpSentAt: null,
          },
        });

        if (r.otpCode) {
          await tx.otpToken.create({
            data: {
              recipientId: recipient.id,
              otpHash: r.otpHash,
              salt: r.salt,
              expiresAt: otpExpiresAt,
            },
          });
        }

        recipientRecords.push({
          id: recipient.id,
          email: r.email,
          rawToken: r.rawToken,
          otpCode: r.otpCode,
        });
      }

      await tx.uploadSession.update({
        where: { id: session.id },
        data: { status: UploadSessionStatus.COMPLETED },
      });

      return { file, recipientRecords };
    });

    // Record permanent immutable audit entry
    await auditService.append({
      eventType: AuditEventType.FILE_UPLOADED,
      fileId: createdFile.file.id,
      fileName: createdFile.file.sanitizedName,
      fileSizeBytes: createdFile.file.sizeBytes,
      senderId: session.senderId,
      senderEmail: session.sender.email,
      recipientEmails: preparedRecipients.map((r) => r.email),
      recipientTokenHashes: preparedRecipients.map((r) => r.tokenHash),
      actorUserId: session.senderId,
      actorEmail: session.sender.email,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
      fileUploadedAt: createdFile.file.createdAt,
      fileExpiresAt: createdFile.file.expiresAt,
      metadata: {
        mimeType: createdFile.file.mimeType,
        sha256Checksum,
        storageDriver: createdFile.file.storageDriver,
        scanStatus: createdFile.file.scanStatus,
      },
    });

    const basePublicUrl = env.APP_PUBLIC_URL.replace(/\/$/, '');
    const emailBundle: TwoEmailBundleJob = {
      fileId: createdFile.file.id,
      fileName: createdFile.file.sanitizedName,
      fileSizeBytes: Number(createdFile.file.sizeBytes),
      senderName: session.sender.fullName,
      senderEmail: session.sender.email,
      expiresAtIso: createdFile.file.expiresAt.toISOString(),
      note: createdFile.file.note,
      otpTtlMinutes: env.OTP_TTL_MINUTES,
      recipients: createdFile.recipientRecords.map((r) => ({
        recipientId: r.id,
        email: r.email,
        downloadPageUrl: `${basePublicUrl}/d/${r.rawToken}`,
        otpCode: r.otpCode,
      })),
    };

    if (env.CLAMAV_ENABLED) {
      await enqueueClamAvScan({ fileId: createdFile.file.id, emailBundle });
    } else if (session.notifyRecipients) {
      await enqueueTwoEmailDelivery(emailBundle);
    }

    // Check 80% / 95% quota alerts asynchronously
    quotaService.checkAndNotifyThresholds().catch((err) => {
      logger.error('Failed checking quota thresholds after upload', {
        error: err instanceof Error ? err.message : err,
      });
    });

    return {
      fileId: createdFile.file.id,
      fileName: createdFile.file.sanitizedName,
      sizeBytes: Number(createdFile.file.sizeBytes),
      expiresAt: createdFile.file.expiresAt.toISOString(),
      recipientCount: createdFile.recipientRecords.length,
      scanStatus: createdFile.file.scanStatus,
    };
  },

  async abortSession(senderId: string, sessionId: string) {
    await prisma.uploadSession.updateMany({
      where: {
        id: sessionId,
        senderId,
        status: UploadSessionStatus.UPLOADING,
      },
      data: { status: UploadSessionStatus.ABORTED },
    });
  },
};
