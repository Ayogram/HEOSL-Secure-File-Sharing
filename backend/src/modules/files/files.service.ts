import { AuditEventType } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { getStorageProvider } from '../../storage';
import { ForbiddenError, NotFoundError } from '../../utils/errors';
import { auditService } from '../audit/audit.service';

/**
 * Pure policy check exported for unit tests.
 * ONLY the original sender can delete a file — never another staff member or even an Admin.
 */
export function assertSenderCanDelete(fileSenderId: string, actorUserId: string): void {
  if (fileSenderId !== actorUserId) {
    throw new ForbiddenError(
      'Only the file owner is permitted to delete this file.',
      'SENDER_ONLY_DELETE',
    );
  }
}

export const filesService = {
  async deleteFileBySender(
    fileId: string,
    actor: { id: string; email: string; ipAddress?: string; userAgent?: string },
  ) {
    const file = await prisma.file.findUnique({
      where: { id: fileId },
      include: {
        sender: { select: { id: true, email: true } },
        recipients: { select: { email: true, tokenHash: true } },
      },
    });

    if (!file) {
      throw new NotFoundError('File not found or has already been deleted.', 'FILE_NOT_FOUND');
    }

    // Critical rule: ONLY the original sender can delete a file they sent
    assertSenderCanDelete(file.senderId, actor.id);

    const deletedAt = new Date();
    const storage = getStorageProvider();

    // 1. Remove physical binary from disk/MinIO immediately
    await storage.deleteObject(file.storageKey);

    // 2. Hard-delete DB record immediately (cascades to recipients, otp_tokens, download_logs)
    await prisma.file.delete({ where: { id: file.id } });

    // 3. Append immutable FILE_DELETED event to audit_logs (keeps filename & token hashes forever)
    await auditService.append({
      eventType: AuditEventType.FILE_DELETED,
      fileId: file.id,
      fileName: file.sanitizedName,
      fileSizeBytes: file.sizeBytes,
      senderId: file.senderId,
      senderEmail: file.sender.email,
      recipientEmails: file.recipients.map((r) => r.email),
      recipientTokenHashes: file.recipients.map((r) => r.tokenHash),
      actorUserId: actor.id,
      actorEmail: actor.email,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      fileUploadedAt: file.createdAt,
      fileExpiresAt: file.expiresAt,
      fileDeletedAt: deletedAt,
      deletedByEmail: actor.email,
      metadata: {
        reason: 'deleted_by_owner',
        storageDriver: file.storageDriver,
      },
    });

    return {
      deleted: true,
      fileId: file.id,
      fileName: file.sanitizedName,
      deletedAt: deletedAt.toISOString(),
    };
  },
};
