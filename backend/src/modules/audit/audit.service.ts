import { AuditEventType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma';

export interface AuditLogInput {
  eventType: AuditEventType;
  fileId?: string | null;
  fileName?: string | null;
  fileSizeBytes?: bigint | number | null;
  senderId?: string | null;
  senderEmail?: string | null;
  recipientEmails?: string[];
  recipientTokenHashes?: string[];
  actorUserId?: string | null;
  actorEmail?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  fileUploadedAt?: Date | null;
  fileExpiresAt?: Date | null;
  fileDeletedAt?: Date | null;
  accessedAt?: Date | null;
  downloadedAt?: Date | null;
  deletedByEmail?: string | null;
  metadata?: Prisma.InputJsonValue;
}

/**
 * Append-only audit log service.
 * Intentionally exposes ONLY insert/read helpers — never update or delete.
 * Immutability is also strictly enforced at the PostgreSQL trigger and role level.
 */
export const auditService = {
  async append(entry: AuditLogInput): Promise<void> {
    await prisma.auditLog.create({
      data: {
        eventType: entry.eventType,
        fileId: entry.fileId ?? null,
        fileName: entry.fileName ?? null,
        fileSizeBytes:
          entry.fileSizeBytes !== undefined && entry.fileSizeBytes !== null
            ? BigInt(entry.fileSizeBytes)
            : null,
        senderId: entry.senderId ?? null,
        senderEmail: entry.senderEmail?.toLowerCase() ?? null,
        recipientEmails: (entry.recipientEmails ?? []).map((e) => e.trim().toLowerCase()),
        recipientTokenHashes: entry.recipientTokenHashes ?? [],
        actorUserId: entry.actorUserId ?? null,
        actorEmail: entry.actorEmail?.toLowerCase() ?? null,
        ipAddress: entry.ipAddress ?? null,
        userAgent: entry.userAgent?.slice(0, 512) ?? null,
        fileUploadedAt: entry.fileUploadedAt ?? null,
        fileExpiresAt: entry.fileExpiresAt ?? null,
        fileDeletedAt: entry.fileDeletedAt ?? null,
        accessedAt: entry.accessedAt ?? null,
        downloadedAt: entry.downloadedAt ?? null,
        deletedByEmail: entry.deletedByEmail?.toLowerCase() ?? null,
        metadata: entry.metadata ?? Prisma.JsonNull,
      },
    });
  },
};
