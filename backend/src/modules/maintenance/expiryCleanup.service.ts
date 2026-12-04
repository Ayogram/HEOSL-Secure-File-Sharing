import fsp from 'fs/promises';
import path from 'path';
import { AuditEventType, UploadSessionStatus } from '@prisma/client';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { getStorageProvider, getTusStagingDir } from '../../storage';
import { auditService } from '../audit/audit.service';

export const expiryCleanupService = {
  /**
   * Permanently removes all expired files from disk/MinIO and the `files` table,
   * while recording permanent `FILE_EXPIRED_PURGED` audit ledger entries.
   */
  async purgeExpiredFiles(now = new Date()): Promise<{
    purgedCount: number;
    freedBytes: number;
    errors: number;
  }> {
    const expiredFiles = await prisma.file.findMany({
      where: { expiresAt: { lte: now } },
      include: {
        sender: { select: { email: true } },
        recipients: { select: { email: true, tokenHash: true } },
      },
      take: 500,
    });

    const storage = getStorageProvider();
    let purgedCount = 0;
    let freedBytes = 0;
    let errors = 0;

    for (const file of expiredFiles) {
      try {
        await storage.deleteObject(file.storageKey);
        await prisma.file.delete({ where: { id: file.id } });

        await auditService.append({
          eventType: AuditEventType.FILE_EXPIRED_PURGED,
          fileId: file.id,
          fileName: file.sanitizedName,
          fileSizeBytes: file.sizeBytes,
          senderId: file.senderId,
          senderEmail: file.sender.email,
          recipientEmails: file.recipients.map((r) => r.email),
          recipientTokenHashes: file.recipients.map((r) => r.tokenHash),
          actorEmail: 'system-expiry-cleanup@heosl.local',
          fileUploadedAt: file.createdAt,
          fileExpiresAt: file.expiresAt,
          fileDeletedAt: now,
          deletedByEmail: 'system-expiry-cleanup@heosl.local',
          metadata: { reason: 'auto_expiry_purge' },
        });

        purgedCount += 1;
        freedBytes += Number(file.sizeBytes);
      } catch (err) {
        errors += 1;
        logger.error('Failed purging expired file', {
          fileId: file.id,
          storageKey: file.storageKey,
          error: err instanceof Error ? err.message : err,
        });
      }
    }

    return { purgedCount, freedBytes, errors };
  },

  /**
   * Cleans abandoned chunked tus staging files older than 24 hours and marks stale sessions ABORTED.
   */
  async cleanupStaleUploadSessions(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const staleSessions = await prisma.uploadSession.findMany({
      where: {
        status: UploadSessionStatus.UPLOADING,
        createdAt: { lt: cutoff },
      },
    });

    const stagingDir = getTusStagingDir();
    for (const s of staleSessions) {
      if (s.tusId) {
        const tusPath = path.join(stagingDir, s.tusId);
        await fsp.unlink(tusPath).catch(() => undefined);
        await fsp.unlink(`${tusPath}.json`).catch(() => undefined);
      }
    }

    if (staleSessions.length > 0) {
      await prisma.uploadSession.updateMany({
        where: { id: { in: staleSessions.map((s) => s.id) } },
        data: { status: UploadSessionStatus.ABORTED },
      });
    }

    return staleSessions.length;
  },
};
