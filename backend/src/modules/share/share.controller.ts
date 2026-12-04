import { Request, Response, NextFunction } from 'express';
import { AuditEventType } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { getStorageProvider } from '../../storage';
import { ForbiddenError, NotFoundError } from '../../utils/errors';
import { auditService } from '../audit/audit.service';
import { shareService, verifySignedDownloadToken } from './share.service';

const verifyEmailSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
});

const verifyOtpSchema = z.object({
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit number'),
});

export const shareController = {
  async status(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await shareService.getLinkStatus(req.params.token, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async verifyEmail(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email } = verifyEmailSchema.parse(req.body);
      const result = await shareService.verifyEmail(req.params.token, email, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async verifyOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { otp } = verifyOtpSchema.parse(req.body);
      const result = await shareService.verifyOtp(req.params.token, otp, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async resendOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await shareService.resendOtp(req.params.token, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  /**
   * Streamed, resumable HTTP Range download served via short-lived signed URL.
   * Never buffers the file into memory.
   */
  async download(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const payload = verifySignedDownloadToken(req.params.signedToken);

      const file = await prisma.file.findUnique({
        where: { id: payload.fileId },
        include: { sender: true },
      });

      if (!file) {
        throw new NotFoundError('Deleted by owner', 'FILE_DELETED');
      }

      if (file.expiresAt <= new Date()) {
        throw new ForbiddenError('This file has expired', 'FILE_EXPIRED');
      }

      const recipient = await prisma.recipient.findFirst({
        where: { id: payload.recipientId, fileId: file.id },
      });

      if (!recipient) {
        throw new NotFoundError('Download link is no longer active');
      }

      const totalSize = Number(file.sizeBytes);
      const rangeHeader = req.headers.range;
      let range: { start: number; end: number } | undefined;

      if (rangeHeader && totalSize > 0) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }
        const start = match[1] ? Number.parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1;

        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
          res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
          return;
        }
        range = { start, end };
      }

      const storage = getStorageProvider();
      const obj = await storage.getReadStream(file.storageKey, range);

      // Record download event (log initial byte-0 fetch so resumable range retries don't inflate counts)
      const isInitialFetch = !range || range.start === 0;
      if (isInitialFetch) {
        const ipAddress = req.ip ?? null;
        const userAgent = req.get('user-agent')?.slice(0, 512) ?? null;
        const downloadedAt = new Date();

        await Promise.all([
          prisma.downloadLog.create({
            data: {
              fileId: file.id,
              recipientId: recipient.id,
              recipientEmail: recipient.email,
              ipAddress,
              userAgent,
              bytesServed: BigInt(obj.contentLength),
            },
          }),
          auditService.append({
            eventType: AuditEventType.FILE_DOWNLOADED,
            fileId: file.id,
            fileName: file.sanitizedName,
            fileSizeBytes: file.sizeBytes,
            senderId: file.senderId,
            senderEmail: file.sender.email,
            recipientEmails: [recipient.email],
            actorEmail: recipient.email,
            ipAddress,
            userAgent,
            fileUploadedAt: file.createdAt,
            fileExpiresAt: file.expiresAt,
            accessedAt: recipient.lastAccessedAt ?? recipient.emailVerifiedAt ?? downloadedAt,
            downloadedAt,
            metadata: {
              rangeRequested: rangeHeader ?? 'full',
              bytesServed: obj.contentLength,
            },
          }),
        ]);
      }

      const safeFilename = encodeURIComponent(file.sanitizedName);
      res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${file.sanitizedName.replace(/"/g, '')}"; filename*=UTF-8''${safeFilename}`,
      );
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(obj.contentLength));

      if (range) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${obj.start}-${obj.end}/${obj.totalSize}`);
      } else {
        res.status(200);
      }

      obj.stream.on('error', (err) => {
        if (!res.headersSent) {
          next(err);
        } else {
          res.destroy(err);
        }
      });

      req.on('close', () => {
        if (!obj.stream.destroyed) {
          obj.stream.destroy();
        }
      });

      obj.stream.pipe(res);
    } catch (err) {
      next(err);
    }
  },
};
