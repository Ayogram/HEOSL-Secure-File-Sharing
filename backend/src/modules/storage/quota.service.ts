import { AuditEventType, UploadSessionStatus, UserRole } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { redis } from '../../config/redis';
import { logger } from '../../config/logger';
import { BadRequestError, InsufficientStorageError } from '../../utils/errors';
import { auditService } from '../audit/audit.service';
import { enqueueQuotaAlertEmail } from '../../queues/queues';

export interface StorageQuotaSnapshot {
  usedBytes: number;
  inFlightBytes: number;
  committedBytes: number;
  quotaBytes: number;
  freeBytes: number;
  usedPercent: number;
  activeFileCount: number;
  status: 'OK' | 'WARNING_80' | 'CRITICAL_95' | 'FULL';
}

export function evaluateQuotaStatus(
  committedBytes: number,
  quotaBytes: number,
  warnPct = env.QUOTA_WARN_THRESHOLD_PCT,
  criticalPct = env.QUOTA_CRITICAL_THRESHOLD_PCT,
): StorageQuotaSnapshot['status'] {
  if (quotaBytes <= 0 || committedBytes >= quotaBytes) return 'FULL';
  const pct = (committedBytes / quotaBytes) * 100;
  if (pct >= criticalPct) return 'CRITICAL_95';
  if (pct >= warnPct) return 'WARNING_80';
  return 'OK';
}

export const quotaService = {
  async getSnapshot(): Promise<StorageQuotaSnapshot> {
    // Only count in-flight upload sessions created within the last 12 hours
    const staleCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000);

    const [filesAgg, sessionsAgg] = await Promise.all([
      prisma.file.aggregate({
        _sum: { sizeBytes: true },
        _count: { id: true },
      }),
      prisma.uploadSession.aggregate({
        where: {
          status: UploadSessionStatus.UPLOADING,
          createdAt: { gte: staleCutoff },
        },
        _sum: { expectedSizeBytes: true },
      }),
    ]);

    const usedBytes = Number(filesAgg._sum.sizeBytes ?? 0n);
    const inFlightBytes = Number(sessionsAgg._sum.expectedSizeBytes ?? 0n);
    const committedBytes = usedBytes + inFlightBytes;
    const quotaBytes = env.STORAGE_QUOTA_BYTES;
    const freeBytes = Math.max(0, quotaBytes - committedBytes);
    const usedPercent = quotaBytes > 0 ? Math.min(100, Number(((committedBytes / quotaBytes) * 100).toFixed(2))) : 100;

    return {
      usedBytes,
      inFlightBytes,
      committedBytes,
      quotaBytes,
      freeBytes,
      usedPercent,
      activeFileCount: filesAgg._count.id,
      status: evaluateQuotaStatus(committedBytes, quotaBytes),
    };
  },

  /**
   * Validates single-file limit (1.5 GiB) AND organization storage quota (300 GiB).
   * Throws BadRequestError or InsufficientStorageError if violated.
   */
  async assertCanUpload(fileSizeBytes: number): Promise<StorageQuotaSnapshot> {
    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
      throw new BadRequestError('File size must be greater than 0 bytes', 'INVALID_FILE_SIZE');
    }

    if (fileSizeBytes > env.MAX_FILE_SIZE_BYTES) {
      const maxGb = (env.MAX_FILE_SIZE_BYTES / (1024 ** 3)).toFixed(2);
      throw new BadRequestError(
        `File exceeds the maximum allowed size of ${maxGb} GB (${env.MAX_FILE_SIZE_BYTES.toLocaleString()} bytes).`,
        'MAX_FILE_SIZE_EXCEEDED',
        { maxBytes: env.MAX_FILE_SIZE_BYTES, fileSizeBytes },
      );
    }

    const snapshot = await this.getSnapshot();
    if (snapshot.committedBytes + fileSizeBytes > snapshot.quotaBytes) {
      throw new InsufficientStorageError(
        'Organization storage quota is full. New uploads are temporarily blocked until expired files are purged or an administrator increases storage capacity.',
        {
          usedBytes: snapshot.usedBytes,
          quotaBytes: snapshot.quotaBytes,
          freeBytes: snapshot.freeBytes,
          requestedBytes: fileSizeBytes,
        },
      );
    }

    return snapshot;
  },

  /**
   * Checks thresholds after an upload finishes and alerts all active admins at 80% and 95%
   * (debounced for 24 hours per threshold in Redis so IT isn't flooded).
   */
  async checkAndNotifyThresholds(): Promise<void> {
    const snapshot = await this.getSnapshot();
    if (snapshot.status === 'OK') return;

    const thresholdKey =
      snapshot.status === 'FULL'
        ? '100'
        : snapshot.status === 'CRITICAL_95'
          ? String(env.QUOTA_CRITICAL_THRESHOLD_PCT)
          : String(env.QUOTA_WARN_THRESHOLD_PCT);

    const redisKey = `quota:alert:${thresholdKey}`;
    try {
      const acquired = await redis.set(redisKey, '1', 'EX', 24 * 60 * 60, 'NX');
      if (!acquired) return;
    } catch {
      // Proceed even if Redis is briefly unavailable
    }

    const admins = await prisma.user.findMany({
      where: { role: UserRole.ADMIN, isActive: true },
      select: { email: true },
    });

    const adminEmails = admins.map((a) => a.email);
    await auditService.append({
      eventType: AuditEventType.QUOTA_WARNING,
      metadata: {
        threshold: thresholdKey,
        status: snapshot.status,
        usedBytes: snapshot.usedBytes,
        quotaBytes: snapshot.quotaBytes,
        usedPercent: snapshot.usedPercent,
        notifiedAdmins: adminEmails,
      },
    });

    if (adminEmails.length > 0) {
      await enqueueQuotaAlertEmail({
        adminEmails,
        usedBytes: snapshot.usedBytes,
        quotaBytes: snapshot.quotaBytes,
        freeBytes: snapshot.freeBytes,
        usedPercent: snapshot.usedPercent,
        level: snapshot.status === 'WARNING_80' ? 'WARNING' : 'CRITICAL',
      });
      logger.warn('Storage quota threshold alert enqueued for admins', {
        status: snapshot.status,
        usedPercent: snapshot.usedPercent,
      });
    }
  },
};
