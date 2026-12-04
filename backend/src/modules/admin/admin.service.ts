import bcrypt from 'bcryptjs';
import { AuditEventType, Prisma, UserRole } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors';
import { auditService } from '../audit/audit.service';
import { expiryCleanupService } from '../maintenance/expiryCleanup.service';
import { quotaService } from '../storage/quota.service';

export const createUserSchema = z.object({
  email: z.string().trim().email('Valid email address required').max(255),
  fullName: z.string().trim().min(2, 'Full name is required').max(160),
  password: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
  role: z.enum(['ADMIN', 'USER']).default('USER'),
});

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(160).optional(),
  role: z.enum(['ADMIN', 'USER']).optional(),
  isActive: z.boolean().optional(),
});

export const resetPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
});

export interface AuditQueryParams {
  search?: string;
  eventType?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

function buildAuditWhere(params: AuditQueryParams): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};

  if (params.eventType && params.eventType !== 'ALL') {
    const validEvents = Object.values(AuditEventType) as string[];
    if (validEvents.includes(params.eventType)) {
      where.eventType = params.eventType as AuditEventType;
    }
  }

  if (params.from || params.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (params.from) {
      const d = new Date(params.from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (params.to) {
      const d = new Date(params.to);
      if (!Number.isNaN(d.getTime())) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(params.to.trim())) {
          d.setUTCHours(23, 59, 59, 999);
        }
        createdAt.lte = d;
      }
    }
    where.createdAt = createdAt;
  }

  if (params.search && params.search.trim()) {
    const q = params.search.trim();
    where.OR = [
      { fileName: { contains: q, mode: 'insensitive' } },
      { senderEmail: { contains: q, mode: 'insensitive' } },
      { actorEmail: { contains: q, mode: 'insensitive' } },
      { deletedByEmail: { contains: q, mode: 'insensitive' } },
      { ipAddress: { contains: q, mode: 'insensitive' } },
      { recipientEmails: { has: q.toLowerCase() } },
    ];
  }

  return where;
}

export const adminService = {
  async listUsers() {
    const users = await prisma.user.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        _count: { select: { files: true } },
      },
    });

    return users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role,
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
      activeFileCount: u._count.files,
    }));
  },

  async createUser(
    input: z.infer<typeof createUserSchema>,
    actor: { id: string; email: string; ipAddress?: string; userAgent?: string },
  ) {
    const email = input.email.trim().toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictError(`A user with email ${email} already exists.`, 'USER_EXISTS');
    }

    const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
    const created = await prisma.user.create({
      data: {
        email,
        fullName: input.fullName.trim(),
        passwordHash,
        role: input.role as UserRole,
        isActive: true,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    await auditService.append({
      eventType: AuditEventType.USER_CREATED,
      actorUserId: actor.id,
      actorEmail: actor.email,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        targetUserId: created.id,
        targetEmail: created.email,
        role: created.role,
      },
    });

    return { ...created, createdAt: created.createdAt.toISOString() };
  },

  async updateUser(
    targetUserId: string,
    input: z.infer<typeof updateUserSchema>,
    actor: { id: string; email: string; ipAddress?: string; userAgent?: string },
  ) {
    const existing = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    if (targetUserId === actor.id && input.isActive === false) {
      throw new BadRequestError('You cannot disable your own administrator account.');
    }
    if (targetUserId === actor.id && input.role && input.role !== 'ADMIN') {
      throw new BadRequestError('You cannot remove your own administrator role.');
    }

    const updated = await prisma.user.update({
      where: { id: targetUserId },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.role !== undefined ? { role: input.role as UserRole } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    // If disabled, revoke all active refresh tokens immediately
    if (input.isActive === false) {
      await prisma.refreshToken.updateMany({
        where: { userId: targetUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await auditService.append({
      eventType:
        input.isActive === false ? AuditEventType.USER_DISABLED : AuditEventType.USER_UPDATED,
      actorUserId: actor.id,
      actorEmail: actor.email,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        targetUserId: updated.id,
        targetEmail: updated.email,
        changes: input,
      },
    });

    return {
      ...updated,
      lastLoginAt: updated.lastLoginAt?.toISOString() ?? null,
      createdAt: updated.createdAt.toISOString(),
    };
  },

  async resetUserPassword(
    targetUserId: string,
    newPassword: string,
    actor: { id: string; email: string; ipAddress?: string; userAgent?: string },
  ) {
    const existing = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: targetUserId },
        data: { passwordHash },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: targetUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await auditService.append({
      eventType: AuditEventType.USER_UPDATED,
      actorUserId: actor.id,
      actorEmail: actor.email,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        targetUserId: existing.id,
        targetEmail: existing.email,
        action: 'admin_password_reset',
      },
    });

    return { success: true };
  },

  /**
   * Read-only paginated audit log viewer.
   * Admins can search and export, NEVER edit or delete.
   */
  async listAuditLogs(params: AuditQueryParams) {
    const page = Math.max(1, params.page || 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize || 25));
    const where = buildAuditWhere(params);

    const [total, rows] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id.toString(),
        eventType: r.eventType,
        fileId: r.fileId,
        fileName: r.fileName,
        fileSizeBytes: r.fileSizeBytes !== null ? Number(r.fileSizeBytes) : null,
        senderEmail: r.senderEmail,
        recipientEmails: r.recipientEmails,
        actorEmail: r.actorEmail,
        deletedByEmail: r.deletedByEmail,
        ipAddress: r.ipAddress,
        userAgent: r.userAgent,
        fileUploadedAt: r.fileUploadedAt?.toISOString() ?? null,
        fileExpiresAt: r.fileExpiresAt?.toISOString() ?? null,
        fileDeletedAt: r.fileDeletedAt?.toISOString() ?? null,
        accessedAt: r.accessedAt?.toISOString() ?? null,
        downloadedAt: r.downloadedAt?.toISOString() ?? null,
        metadata: r.metadata,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  },

  async exportAuditLogsCsv(params: AuditQueryParams) {
    const where = buildAuditWhere(params);
    const rows = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50_000,
    });

    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

    const header = [
      'Audit ID',
      'Timestamp (UTC)',
      'Event Type',
      'File ID',
      'File Name',
      'Size (Bytes)',
      'Owner',
      'Recipients',
      'Actor',
      'Accessed At (UTC)',
      'Downloaded At (UTC)',
      'Deleted By',
      'Uploaded At',
      'Expires At',
      'Deleted At',
      'IP Address',
      'User Agent',
    ].join(',');

    const lines = rows.map((r) =>
      [
        r.id.toString(),
        r.createdAt.toISOString(),
        r.eventType,
        r.fileId ?? '',
        r.fileName ?? '',
        r.fileSizeBytes !== null ? r.fileSizeBytes.toString() : '',
        r.senderEmail ?? '',
        r.recipientEmails.join('; '),
        r.actorEmail ?? '',
        r.accessedAt?.toISOString() ?? '',
        r.downloadedAt?.toISOString() ?? '',
        r.deletedByEmail ?? '',
        r.fileUploadedAt?.toISOString() ?? '',
        r.fileExpiresAt?.toISOString() ?? '',
        r.fileDeletedAt?.toISOString() ?? '',
        r.ipAddress ?? '',
        r.userAgent ?? '',
      ]
        .map(esc)
        .join(','),
    );

    const stamp = new Date().toISOString().slice(0, 10);
    return {
      filename: `heosl-audit-logs-${stamp}.csv`,
      csv: [header, ...lines].join('\r\n'),
    };
  },

  async getStorageDetails() {
    const [snapshot, expiredUnpurged] = await Promise.all([
      quotaService.getSnapshot(),
      prisma.file.aggregate({
        where: { expiresAt: { lte: new Date() } },
        _count: { id: true },
        _sum: { sizeBytes: true },
      }),
    ]);

    return {
      ...snapshot,
      storageDriver: env.STORAGE_DRIVER,
      maxFileSizeBytes: env.MAX_FILE_SIZE_BYTES,
      expiredAwaitingPurgeCount: expiredUnpurged._count.id,
      expiredAwaitingPurgeBytes: Number(expiredUnpurged._sum.sizeBytes ?? 0n),
    };
  },

  async runManualExpiryPurge() {
    const purgeResult = await expiryCleanupService.purgeExpiredFiles();
    const staleSessionsCleaned = await expiryCleanupService.cleanupStaleUploadSessions();
    return { ...purgeResult, staleSessionsCleaned };
  },
};
