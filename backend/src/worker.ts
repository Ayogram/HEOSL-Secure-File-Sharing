import { AuditEventType, ScanStatus } from '@prisma/client';
import { Worker } from 'bullmq';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { sendBrandedEmail } from './mail/mailer';
import {
  buildDownloadLinkEmail,
  buildQuotaWarningEmail,
  buildRecipientOtpEmail,
  buildSenderOtpCopyEmail,
} from './mail/templates';
import { auditService } from './modules/audit/audit.service';
import { expiryCleanupService } from './modules/maintenance/expiryCleanup.service';
import { scanStreamWithClamAv } from './modules/scan/clamav.service';
import {
  bullConnection,
  enqueueTwoEmailDelivery,
  maintenanceQueue,
  type QuotaAlertJob,
  type ResendOtpEmailJob,
  type TwoEmailBundleJob,
} from './queues/queues';
import { getStorageProvider } from './storage';

async function startWorker() {
  logger.info('Starting HEOSL BullMQ Background Worker...', {
    clamavEnabled: env.CLAMAV_ENABLED,
    expiryCleanupCron: env.EXPIRY_CLEANUP_CRON,
  });

  // 1. Email Delivery Worker (Two-email delivery + Sender OTP Copy + Resend OTP + Quota Alerts)
  const emailWorker = new Worker(
    'heosl-emails',
    async (job) => {
      if (job.name === 'send-two-email-bundle') {
        const data = job.data as TwoEmailBundleJob;

        for (const r of data.recipients) {
          // EMAIL 1: Secure download link (OTP drops only after recipient verifies their email!)
          const email1 = buildDownloadLinkEmail({
            senderName: data.senderName,
            senderEmail: data.senderEmail,
            fileName: data.fileName,
            fileSizeBytes: data.fileSizeBytes,
            expiresAtIso: data.expiresAtIso,
            downloadPageUrl: r.downloadPageUrl,
            note: data.note,
          });
          await sendBrandedEmail({
            to: r.email,
            subject: email1.subject,
            html: email1.html,
            text: email1.text,
          });

          // If an OTP was pre-attached, also send Email 2 right away; otherwise OTP is sent on email verification
          if (r.otpCode) {
            const email2 = buildRecipientOtpEmail({
              senderName: data.senderName,
              fileName: data.fileName,
              otpCode: r.otpCode,
              otpTtlMinutes: data.otpTtlMinutes,
            });
            await sendBrandedEmail({
              to: r.email,
              subject: email2.subject,
              html: email2.html,
              text: email2.text,
            });

            await auditService.append({
              eventType: AuditEventType.OTP_SENT,
              fileId: data.fileId,
              fileName: data.fileName,
              senderEmail: data.senderEmail,
              recipientEmails: [r.email],
              metadata: { channel: 'initial_two_email_delivery' },
            });
          }
        }

        const withOtps = data.recipients.filter((r) => Boolean(r.otpCode));
        if (withOtps.length > 0) {
          const senderCopy = buildSenderOtpCopyEmail({
            fileName: data.fileName,
            expiresAtIso: data.expiresAtIso,
            otpTtlMinutes: data.otpTtlMinutes,
            entries: withOtps.map((r) => ({
              recipientEmail: r.email,
              otpCode: r.otpCode,
            })),
          });
          await sendBrandedEmail({
            to: data.senderEmail,
            subject: senderCopy.subject,
            html: senderCopy.html,
            text: senderCopy.text,
          });
        }
        return;
      }

      if (job.name === 'send-resend-otp') {
        const data = job.data as ResendOtpEmailJob;

        const recipEmail = buildRecipientOtpEmail({
          senderName: data.senderName,
          fileName: data.fileName,
          otpCode: data.otpCode,
          otpTtlMinutes: data.otpTtlMinutes,
          isResend: true,
        });
        await sendBrandedEmail({
          to: data.recipientEmail,
          subject: recipEmail.subject,
          html: recipEmail.html,
          text: recipEmail.text,
        });

        const senderCopy = buildSenderOtpCopyEmail({
          fileName: data.fileName,
          expiresAtIso: data.expiresAtIso,
          otpTtlMinutes: data.otpTtlMinutes,
          entries: [{ recipientEmail: data.recipientEmail, otpCode: data.otpCode }],
          isResend: true,
        });
        await sendBrandedEmail({
          to: data.senderEmail,
          subject: senderCopy.subject,
          html: senderCopy.html,
          text: senderCopy.text,
        });
        return;
      }

      if (job.name === 'send-quota-alert') {
        const data = job.data as QuotaAlertJob;
        const alertMail = buildQuotaWarningEmail(data);
        await sendBrandedEmail({
          to: data.adminEmails,
          subject: alertMail.subject,
          html: alertMail.html,
          text: alertMail.text,
        });
      }
    },
    { connection: bullConnection, concurrency: 4 },
  );

  // 2. Optional ClamAV Antivirus Scan Worker
  const scanWorker = new Worker(
    'heosl-scan',
    async (job) => {
      const { fileId, emailBundle } = job.data as {
        fileId: string;
        emailBundle: TwoEmailBundleJob;
      };

      const file = await prisma.file.findUnique({
        where: { id: fileId },
        include: { sender: true, recipients: true },
      });
      if (!file) return;

      const storage = getStorageProvider();
      const { stream } = await storage.getReadStream(file.storageKey);
      const result = await scanStreamWithClamAv(stream);

      if (result.clean) {
        await prisma.file.update({
          where: { id: file.id },
          data: { scanStatus: ScanStatus.CLEAN },
        });
        await enqueueTwoEmailDelivery(emailBundle);
        logger.info('File passed ClamAV scan; emails enqueued', { fileId: file.id });
      } else {
        // Infected: immediately delete physical file & DB record, record permanent audit event
        await storage.deleteObject(file.storageKey);
        await prisma.file.delete({ where: { id: file.id } });
        await auditService.append({
          eventType: AuditEventType.FILE_INFECTED_REJECTED,
          fileId: file.id,
          fileName: file.sanitizedName,
          fileSizeBytes: file.sizeBytes,
          senderId: file.senderId,
          senderEmail: file.sender.email,
          recipientEmails: file.recipients.map((r) => r.email),
          recipientTokenHashes: file.recipients.map((r) => r.tokenHash),
          fileUploadedAt: file.createdAt,
          fileExpiresAt: file.expiresAt,
          fileDeletedAt: new Date(),
          deletedByEmail: 'system-clamav@heosl.local',
          metadata: { signature: result.signature, rawResponse: result.rawResponse },
        });
        logger.warn('Infected file purged by ClamAV hook', {
          fileId: file.id,
          signature: result.signature,
        });
      }
    },
    { connection: bullConnection, concurrency: 2 },
  );

  // 3. Daily Auto-Expiry Purge & Stale Upload Cleanup Worker
  const maintenanceWorker = new Worker(
    'heosl-maintenance',
    async (job) => {
      if (job.name === 'purge-expired-files') {
        const result = await expiryCleanupService.purgeExpiredFiles();
        const staleCount = await expiryCleanupService.cleanupStaleUploadSessions();
        logger.info('Scheduled maintenance sweep completed', { ...result, staleCount });
      }
    },
    { connection: bullConnection, concurrency: 1 },
  );

  // Schedule repeatable daily expiry cleanup job
  await maintenanceQueue.add(
    'purge-expired-files',
    {},
    {
      repeat: { pattern: env.EXPIRY_CLEANUP_CRON },
      jobId: 'daily-expiry-cleanup',
    },
  );

  for (const w of [emailWorker, scanWorker, maintenanceWorker]) {
    w.on('failed', (job, err) => {
      logger.error(`Worker job failed (${w.name}/${job?.name})`, {
        jobId: job?.id,
        error: err.message,
      });
    });
  }

  const shutdown = async (signal: string) => {
    logger.info(`Worker received ${signal}, closing gracefully...`);
    await Promise.all([emailWorker.close(), scanWorker.close(), maintenanceWorker.close()]);
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startWorker().catch((err) => {
  logger.error('Worker bootstrap failed', { error: err instanceof Error ? err.message : err });
  process.exit(1);
});
