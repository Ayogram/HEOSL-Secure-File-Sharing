import crypto from 'crypto';
import { AuditEventType, ScanStatus } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { enqueueResendOtpEmail } from '../../queues/queues';
import {
  generateSixDigitOtp,
  hashOtp,
  sha256Hex,
  timingSafeEqualHex,
} from '../../utils/crypto';
import {
  BadRequestError,
  ForbiddenError,
  LockedError,
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
} from '../../utils/errors';
import { auditService } from '../audit/audit.service';

export interface SignedDownloadPayload {
  fileId: string;
  recipientId: string;
  recipientEmail: string;
  exp: number;
}

export function createSignedDownloadToken(payload: Omit<SignedDownloadPayload, 'exp'>): {
  token: string;
  expiresInSeconds: number;
} {
  const expiresInSeconds = env.SIGNED_DOWNLOAD_TTL_MINUTES * 60;
  const fullPayload: SignedDownloadPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', env.DOWNLOAD_URL_SECRET)
    .update(encoded)
    .digest('base64url');
  return { token: `${encoded}.${sig}`, expiresInSeconds };
}

export function verifySignedDownloadToken(token: string): SignedDownloadPayload {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new UnauthorizedError('Invalid download signature', 'INVALID_SIGNED_URL');
  }
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', env.DOWNLOAD_URL_SECRET)
    .update(encoded)
    .digest('base64url');

  if (!timingSafeEqualHex(sig, expectedSig)) {
    throw new UnauthorizedError('Invalid download signature', 'INVALID_SIGNED_URL');
  }

  let parsed: SignedDownloadPayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedDownloadPayload;
  } catch {
    throw new UnauthorizedError('Malformed download token', 'INVALID_SIGNED_URL');
  }

  if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
    throw new UnauthorizedError(
      'This download session has expired. Please re-verify with a new OTP.',
      'SIGNED_URL_EXPIRED',
    );
  }

  return parsed;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/**
 * Pure helper exported for unit testing OTP attempt/lockout/expiry state transitions.
 */
export function evaluateOtpVerification(params: {
  submittedCode: string;
  storedHash: string;
  salt: string;
  secret: string;
  otpExpiresAt: Date;
  otpUsedAt: Date | null;
  otpInvalidatedAt: Date | null;
  failedAttempts: number;
  lockedUntil: Date | null;
  now?: Date;
  maxAttempts?: number;
  lockoutMinutes?: number;
}) {
  const now = params.now ?? new Date();
  const maxAttempts = params.maxAttempts ?? env.OTP_MAX_ATTEMPTS;
  const lockoutMinutes = params.lockoutMinutes ?? env.OTP_LOCKOUT_MINUTES;

  if (params.lockedUntil && params.lockedUntil > now) {
    const remainingSeconds = Math.ceil((params.lockedUntil.getTime() - now.getTime()) / 1000);
    return { ok: false as const, reason: 'LOCKED' as const, remainingSeconds };
  }

  if (params.otpUsedAt || params.otpInvalidatedAt) {
    return { ok: false as const, reason: 'ALREADY_USED' as const };
  }

  if (params.otpExpiresAt <= now) {
    return { ok: false as const, reason: 'EXPIRED' as const };
  }

  const candidateHash = hashOtp(params.submittedCode, params.salt, params.secret);
  const matched = timingSafeEqualHex(candidateHash, params.storedHash);

  if (matched) {
    return { ok: true as const };
  }

  const nextAttempts = params.failedAttempts + 1;
  if (nextAttempts >= maxAttempts) {
    const lockUntil = new Date(now.getTime() + lockoutMinutes * 60 * 1000);
    return {
      ok: false as const,
      reason: 'NOW_LOCKED' as const,
      lockedUntil: lockUntil,
      remainingSeconds: lockoutMinutes * 60,
    };
  }

  return {
    ok: false as const,
    reason: 'INVALID_CODE' as const,
    nextAttempts,
    attemptsRemaining: maxAttempts - nextAttempts,
  };
}

export const shareService = {
  async getLinkStatus(rawToken: string, meta?: { ipAddress?: string; userAgent?: string }) {
    if (!rawToken || rawToken.length < 32) {
      return { status: 'NOT_FOUND' as const, message: 'This download link is invalid.' };
    }

    const tokenHash = sha256Hex(rawToken);
    const recipient = await prisma.recipient.findUnique({
      where: { tokenHash },
      include: { file: { include: { sender: true } } },
    });

    if (!recipient) {
      // Check append-only audit ledger so deleted/purged links show the exact required message
      const auditEvents = await prisma.auditLog.findMany({
        where: {
          recipientTokenHashes: { has: tokenHash },
          eventType: {
            in: [
              AuditEventType.FILE_DELETED,
              AuditEventType.FILE_EXPIRED_PURGED,
              AuditEventType.FILE_INFECTED_REJECTED,
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 1,
      });

      const latest = auditEvents[0];
      if (latest?.eventType === AuditEventType.FILE_DELETED) {
        return {
          status: 'DELETED' as const,
          message: 'Deleted by owner',
        };
      }
      if (latest?.eventType === AuditEventType.FILE_EXPIRED_PURGED) {
        return {
          status: 'EXPIRED' as const,
          message: 'This file has expired',
        };
      }
      if (latest?.eventType === AuditEventType.FILE_INFECTED_REJECTED) {
        return {
          status: 'BLOCKED' as const,
          message: 'This file was removed after failing antivirus screening.',
        };
      }

      return {
        status: 'NOT_FOUND' as const,
        message: 'This download link is invalid or unavailable.',
      };
    }

    const now = new Date();
    if (recipient.file.expiresAt <= now) {
      return {
        status: 'EXPIRED' as const,
        message: 'This file has expired',
      };
    }

    if (recipient.file.scanStatus === ScanStatus.PENDING) {
      return {
        status: 'SCANNING' as const,
        message: 'This file is currently being scanned for malware. Please refresh in a moment.',
      };
    }

    if (recipient.lockedUntil && recipient.lockedUntil > now) {
      const remainingSeconds = Math.ceil((recipient.lockedUntil.getTime() - now.getTime()) / 1000);
      return {
        status: 'LOCKED' as const,
        message: 'Too many incorrect verification attempts. This link is temporarily locked.',
        lockedUntil: recipient.lockedUntil.toISOString(),
        remainingSeconds,
      };
    }

    // Record exact access time in audit ledger
    await Promise.all([
      prisma.recipient.update({
        where: { id: recipient.id },
        data: { lastAccessedAt: now },
      }),
      auditService.append({
        eventType: AuditEventType.LINK_ACCESSED,
        fileId: recipient.file.id,
        fileName: recipient.file.sanitizedName,
        fileSizeBytes: recipient.file.sizeBytes,
        senderId: recipient.file.senderId,
        senderEmail: recipient.file.sender.email,
        recipientEmails: [recipient.email],
        actorEmail: recipient.email,
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
        accessedAt: now,
      }),
    ]);

    const cooldownEndsAt = recipient.lastOtpSentAt
      ? new Date(recipient.lastOtpSentAt.getTime() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000)
      : null;
    const resendCooldownRemaining =
      cooldownEndsAt && cooldownEndsAt > now
        ? Math.ceil((cooldownEndsAt.getTime() - now.getTime()) / 1000)
        : 0;

    return {
      status: 'EMAIL_VERIFY_REQUIRED' as const,
      notifyRecipients: recipient.file.notifyRecipients,
      expiresAt: recipient.file.expiresAt.toISOString(),
      resendCooldownRemaining,
      attemptsRemaining: Math.max(0, env.OTP_MAX_ATTEMPTS - recipient.failedOtpAttempts),
    };
  },

  /**
   * Step 1 (mandatory for both emailed and manually shared links):
   * Verifies the recipient's email matches the authorized recipient for this token.
   * When notifyRecipients=true and OTP hasn't been dropped yet, immediately dispatches Email 2 (OTP) + Sender Copy.
   */
  async verifyEmail(
    rawToken: string,
    submittedEmail: string,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    const tokenHash = sha256Hex(rawToken);
    const recipient = await prisma.recipient.findUnique({
      where: { tokenHash },
      include: {
        file: { include: { sender: true } },
        otpTokens: {
          where: { usedAt: null, invalidatedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!recipient) {
      const statusInfo = await this.getLinkStatus(rawToken);
      if (statusInfo.status === 'DELETED') {
        throw new ForbiddenError('Deleted by owner', 'FILE_DELETED');
      }
      if (statusInfo.status === 'EXPIRED') {
        throw new ForbiddenError('This file has expired', 'FILE_EXPIRED');
      }
      throw new NotFoundError('Download link not found');
    }

    const now = new Date();
    if (recipient.file.expiresAt <= now) {
      throw new ForbiddenError('This file has expired', 'FILE_EXPIRED');
    }
    if (recipient.lockedUntil && recipient.lockedUntil > now) {
      const remainingSeconds = Math.ceil((recipient.lockedUntil.getTime() - now.getTime()) / 1000);
      throw new LockedError('Link is temporarily locked due to too many failed attempts.', {
        remainingSeconds,
      });
    }

    const normalized = submittedEmail.trim().toLowerCase();
    if (normalized !== recipient.email.toLowerCase()) {
      const nextAttempts = recipient.failedOtpAttempts + 1;
      if (nextAttempts >= env.OTP_MAX_ATTEMPTS) {
        const lockedUntil = new Date(now.getTime() + env.OTP_LOCKOUT_MINUTES * 60 * 1000);
        await prisma.recipient.update({
          where: { id: recipient.id },
          data: { failedOtpAttempts: 0, lockedUntil },
        });
        await auditService.append({
          eventType: AuditEventType.OTP_LOCKED,
          fileId: recipient.file.id,
          fileName: recipient.file.sanitizedName,
          senderId: recipient.file.senderId,
          senderEmail: recipient.file.sender.email,
          recipientEmails: [recipient.email],
          actorEmail: normalized,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
          accessedAt: now,
        });
        throw new LockedError(
          `Maximum ${env.OTP_MAX_ATTEMPTS} failed attempts reached. Link locked for ${env.OTP_LOCKOUT_MINUTES} minutes.`,
          { remainingSeconds: env.OTP_LOCKOUT_MINUTES * 60 },
        );
      }

      await prisma.recipient.update({
        where: { id: recipient.id },
        data: { failedOtpAttempts: nextAttempts },
      });
      throw new UnauthorizedError(
        `This email address is not authorized for this file. ${env.OTP_MAX_ATTEMPTS - nextAttempts} attempt(s) remaining.`,
        'EMAIL_MISMATCH',
      );
    }

    // Email matched!
    let otpDispatched = false;
    const hasActiveOtp = recipient.otpTokens.length > 0 && recipient.otpTokens[0].expiresAt > now;

    if (recipient.file.notifyRecipients && !hasActiveOtp) {
      const newOtp = generateSixDigitOtp();
      const salt = crypto.randomBytes(16).toString('hex');
      const otpHash = hashOtp(newOtp, salt, env.OTP_HMAC_SECRET);
      const otpExpiresAt = new Date(now.getTime() + env.OTP_TTL_MINUTES * 60 * 1000);

      await prisma.$transaction([
        prisma.recipient.update({
          where: { id: recipient.id },
          data: {
            emailVerifiedAt: now,
            lastAccessedAt: now,
            failedOtpAttempts: 0,
            lastOtpSentAt: now,
          },
        }),
        prisma.otpToken.create({
          data: {
            recipientId: recipient.id,
            otpHash,
            salt,
            expiresAt: otpExpiresAt,
          },
        }),
      ]);

      await enqueueResendOtpEmail({
        recipientEmail: recipient.email,
        senderName: recipient.file.sender.fullName,
        senderEmail: recipient.file.sender.email,
        fileName: recipient.file.sanitizedName,
        expiresAtIso: recipient.file.expiresAt.toISOString(),
        otpCode: newOtp,
        otpTtlMinutes: env.OTP_TTL_MINUTES,
      });

      await auditService.append({
        eventType: AuditEventType.OTP_SENT,
        fileId: recipient.file.id,
        fileName: recipient.file.sanitizedName,
        senderId: recipient.file.senderId,
        senderEmail: recipient.file.sender.email,
        recipientEmails: [recipient.email],
        actorEmail: recipient.email,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        accessedAt: now,
      });

      otpDispatched = true;
    } else {
      await prisma.recipient.update({
        where: { id: recipient.id },
        data: {
          emailVerifiedAt: now,
          lastAccessedAt: now,
          failedOtpAttempts: 0,
        },
      });
    }

    await auditService.append({
      eventType: AuditEventType.EMAIL_VERIFIED,
      fileId: recipient.file.id,
      fileName: recipient.file.sanitizedName,
      fileSizeBytes: recipient.file.sizeBytes,
      senderId: recipient.file.senderId,
      senderEmail: recipient.file.sender.email,
      recipientEmails: [recipient.email],
      actorEmail: recipient.email,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
      accessedAt: now,
    });

    return {
      verified: true,
      maskedEmail: maskEmail(recipient.email),
      otpDispatched,
      cooldownSeconds: otpDispatched ? env.OTP_RESEND_COOLDOWN_SECONDS : 0,
      message: otpDispatched
        ? 'Email verified! Your 6-digit OTP has been sent to your inbox.'
        : 'Email verified! Enter your 6-digit OTP to unlock the file.',
    };
  },

  async verifyOtp(
    rawToken: string,
    otpCode: string,
    meta: { ipAddress?: string; userAgent?: string },
  ) {
    if (!/^\d{6}$/.test(otpCode)) {
      throw new BadRequestError('Please enter a valid 6-digit numeric OTP code.', 'INVALID_OTP_FORMAT');
    }

    const tokenHash = sha256Hex(rawToken);
    const recipient = await prisma.recipient.findUnique({
      where: { tokenHash },
      include: {
        file: { include: { sender: true } },
        otpTokens: {
          where: { invalidatedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (!recipient) {
      const statusInfo = await this.getLinkStatus(rawToken);
      if (statusInfo.status === 'DELETED') {
        throw new ForbiddenError('Deleted by owner', 'FILE_DELETED');
      }
      if (statusInfo.status === 'EXPIRED') {
        throw new ForbiddenError('This file has expired', 'FILE_EXPIRED');
      }
      throw new NotFoundError('Download link not found');
    }

    if (!recipient.emailVerifiedAt) {
      throw new ForbiddenError(
        'Please verify your email address before submitting an OTP.',
        'EMAIL_NOT_VERIFIED',
      );
    }

    const now = new Date();
    if (recipient.file.expiresAt <= now) {
      throw new ForbiddenError('This file has expired', 'FILE_EXPIRED');
    }

    if (recipient.file.scanStatus === ScanStatus.PENDING) {
      throw new ForbiddenError('File is still being scanned for security.', 'SCAN_PENDING');
    }

    const latestOtp = recipient.otpTokens[0];
    if (!latestOtp) {
      throw new UnauthorizedError(
        'No active OTP found. Please request a new code.',
        'OTP_MISSING',
      );
    }

    const verdict = evaluateOtpVerification({
      submittedCode: otpCode,
      storedHash: latestOtp.otpHash,
      salt: latestOtp.salt,
      secret: env.OTP_HMAC_SECRET,
      otpExpiresAt: latestOtp.expiresAt,
      otpUsedAt: latestOtp.usedAt,
      otpInvalidatedAt: latestOtp.invalidatedAt,
      failedAttempts: recipient.failedOtpAttempts,
      lockedUntil: recipient.lockedUntil,
      now,
    });

    if (!verdict.ok) {
      if (verdict.reason === 'LOCKED') {
        throw new LockedError(
          'This download link is temporarily locked due to too many failed OTP attempts.',
          { remainingSeconds: verdict.remainingSeconds },
        );
      }

      if (verdict.reason === 'ALREADY_USED') {
        throw new UnauthorizedError(
          'This OTP code has already been used. Click "Resend OTP" to receive a new code.',
          'OTP_ALREADY_USED',
        );
      }

      if (verdict.reason === 'EXPIRED') {
        throw new UnauthorizedError(
          'This OTP code has expired (codes are valid for 10 minutes). Click "Resend OTP" for a new code.',
          'OTP_EXPIRED',
        );
      }

      if (verdict.reason === 'NOW_LOCKED') {
        await prisma.recipient.update({
          where: { id: recipient.id },
          data: {
            failedOtpAttempts: 0,
            lockedUntil: verdict.lockedUntil,
          },
        });
        await auditService.append({
          eventType: AuditEventType.OTP_LOCKED,
          fileId: recipient.file.id,
          fileName: recipient.file.sanitizedName,
          senderId: recipient.file.senderId,
          senderEmail: recipient.file.sender.email,
          recipientEmails: [recipient.email],
          actorEmail: recipient.email,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
          metadata: { lockedUntil: verdict.lockedUntil.toISOString() },
        });
        throw new LockedError(
          `Maximum ${env.OTP_MAX_ATTEMPTS} failed attempts reached. Link locked for ${env.OTP_LOCKOUT_MINUTES} minutes.`,
          {
            lockedUntil: verdict.lockedUntil.toISOString(),
            remainingSeconds: verdict.remainingSeconds,
          },
        );
      }

      // INVALID_CODE
      await prisma.recipient.update({
        where: { id: recipient.id },
        data: { failedOtpAttempts: verdict.nextAttempts },
      });
      await auditService.append({
        eventType: AuditEventType.OTP_FAILED,
        fileId: recipient.file.id,
        fileName: recipient.file.sanitizedName,
        senderId: recipient.file.senderId,
        senderEmail: recipient.file.sender.email,
        recipientEmails: [recipient.email],
        actorEmail: recipient.email,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        metadata: { attemptsRemaining: verdict.attemptsRemaining },
      });
      throw new UnauthorizedError(
        `Incorrect OTP code. ${verdict.attemptsRemaining} attempt${verdict.attemptsRemaining === 1 ? '' : 's'} remaining.`,
        'OTP_INVALID',
      );
    }

    // Success: mark OTP single-use consumed and reset failure counter
    await prisma.$transaction([
      prisma.otpToken.update({
        where: { id: latestOtp.id },
        data: { usedAt: now },
      }),
      prisma.recipient.update({
        where: { id: recipient.id },
        data: { failedOtpAttempts: 0, lockedUntil: null },
      }),
    ]);

    await auditService.append({
      eventType: AuditEventType.OTP_VERIFIED,
      fileId: recipient.file.id,
      fileName: recipient.file.sanitizedName,
      fileSizeBytes: recipient.file.sizeBytes,
      senderId: recipient.file.senderId,
      senderEmail: recipient.file.sender.email,
      recipientEmails: [recipient.email],
      actorEmail: recipient.email,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });

    const signed = createSignedDownloadToken({
      fileId: recipient.file.id,
      recipientId: recipient.id,
      recipientEmail: recipient.email,
    });

    return {
      unlocked: true,
      file: {
        id: recipient.file.id,
        name: recipient.file.sanitizedName,
        sizeBytes: Number(recipient.file.sizeBytes),
        mimeType: recipient.file.mimeType,
        senderName: recipient.file.sender.fullName,
        senderEmail: recipient.file.sender.email,
        note: recipient.file.note,
        uploadedAt: recipient.file.createdAt.toISOString(),
        expiresAt: recipient.file.expiresAt.toISOString(),
      },
      downloadUrl: `/api/share/download/${signed.token}`,
      signedUrlExpiresInSeconds: signed.expiresInSeconds,
    };
  },

  async resendOtp(rawToken: string, meta: { ipAddress?: string; userAgent?: string }) {
    const tokenHash = sha256Hex(rawToken);
    const recipient = await prisma.recipient.findUnique({
      where: { tokenHash },
      include: { file: { include: { sender: true } } },
    });

    if (!recipient) {
      throw new NotFoundError('Download link is no longer available.');
    }

    const now = new Date();
    if (recipient.file.expiresAt <= now) {
      throw new ForbiddenError('This file has expired', 'FILE_EXPIRED');
    }

    if (recipient.lockedUntil && recipient.lockedUntil > now) {
      const remainingSeconds = Math.ceil((recipient.lockedUntil.getTime() - now.getTime()) / 1000);
      throw new LockedError('Link is currently locked due to failed OTP attempts.', {
        remainingSeconds,
      });
    }

    if (recipient.lastOtpSentAt) {
      const elapsedSec = (now.getTime() - recipient.lastOtpSentAt.getTime()) / 1000;
      if (elapsedSec < env.OTP_RESEND_COOLDOWN_SECONDS) {
        const retryAfterSeconds = Math.ceil(env.OTP_RESEND_COOLDOWN_SECONDS - elapsedSec);
        throw new TooManyRequestsError(
          `Please wait ${retryAfterSeconds} seconds before requesting a new OTP.`,
          { retryAfterSeconds },
        );
      }
    }

    const newOtp = generateSixDigitOtp();
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashOtp(newOtp, salt, env.OTP_HMAC_SECRET);
    const otpExpiresAt = new Date(now.getTime() + env.OTP_TTL_MINUTES * 60 * 1000);

    await prisma.$transaction([
      prisma.otpToken.updateMany({
        where: { recipientId: recipient.id, usedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      }),
      prisma.otpToken.create({
        data: {
          recipientId: recipient.id,
          otpHash,
          salt,
          expiresAt: otpExpiresAt,
        },
      }),
      prisma.recipient.update({
        where: { id: recipient.id },
        data: { lastOtpSentAt: now },
      }),
    ]);

    await enqueueResendOtpEmail({
      recipientEmail: recipient.email,
      senderName: recipient.file.sender.fullName,
      senderEmail: recipient.file.sender.email,
      fileName: recipient.file.sanitizedName,
      expiresAtIso: recipient.file.expiresAt.toISOString(),
      otpCode: newOtp,
      otpTtlMinutes: env.OTP_TTL_MINUTES,
    });

    await auditService.append({
      eventType: AuditEventType.OTP_SENT,
      fileId: recipient.file.id,
      fileName: recipient.file.sanitizedName,
      senderId: recipient.file.senderId,
      senderEmail: recipient.file.sender.email,
      recipientEmails: [recipient.email],
      actorEmail: recipient.email,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
      metadata: { channel: 'resend_otp' },
    });

    return {
      sent: true,
      cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
      message: 'A fresh 6-digit OTP has been sent to your email.',
    };
  },
};
